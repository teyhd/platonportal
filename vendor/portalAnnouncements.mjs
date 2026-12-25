import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';

const route = '/api/portal-announcements';
const maxImageBytes = 580 * 1024;
const maxTextBytes = 48 * 1024;
const manifestVersion = 2;

function announcementError(status, code) {
  return Object.assign(new Error(code), { status, announcementCode: code });
}

function validateText(title, description) {
  if (typeof title !== 'string' || typeof description !== 'string') {
    throw announcementError(400, 'invalid_text');
  }
  title = title.trim();
  description = description.trim();
  if (!title || !description) throw announcementError(400, 'invalid_text');
  if (Buffer.byteLength(title) + Buffer.byteLength(description) > maxTextBytes) {
    throw announcementError(413, 'text_too_large');
  }
  return { title, description };
}

function decodeImage(image) {
  if (typeof image !== 'string') throw announcementError(400, 'invalid_image');
  const match = /^data:(image\/(?:webp|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/.exec(image);
  if (!match) throw announcementError(400, 'invalid_image');
  const [, type, encoded] = match;
  if (encoded.length > Math.ceil(maxImageBytes / 3) * 4) {
    throw announcementError(413, 'image_too_large');
  }
  const bytes = Buffer.from(encoded, 'base64');
  if (bytes.length > maxImageBytes) throw announcementError(413, 'image_too_large');
  const jpeg = bytes.length > 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
    && bytes.at(-2) === 255 && bytes.at(-1) === 217;
  const webp = bytes.length >= 20 && bytes.toString('ascii', 0, 4) === 'RIFF'
    && bytes.readUInt32LE(4) === bytes.length - 8 && bytes.toString('ascii', 8, 12) === 'WEBP'
    && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16));
  if (bytes.toString('base64') !== encoded || !(type === 'image/jpeg' ? jpeg : webp)) {
    throw announcementError(400, 'invalid_image');
  }
  return { type, bytes };
}

function expose({ id, title, description, image, updatedAt }) {
  const imageUrl = image ? `${route}/${id}/image?v=${image.key}` : null;
  return { id, title, description, imageUrl, updatedAt };
}

function isRoleId(id) {
  return Number.isSafeInteger(id) && id > 0;
}

function audienceOf({ roleIds = null }) {
  if (roleIds === null) return null;
  return Array.isArray(roleIds) && roleIds.every(isRoleId) ? roleIds : [];
}

function exposeForEditor(item) {
  const record = expose(item);
  const roleIds = audienceOf(item);
  if (roleIds !== null && record.imageUrl) record.imageUrl += '&editor=1';
  return { ...record, roleIds };
}

function signedIn(session) {
  const uid = session?.uid;
  const id = typeof uid === 'string' && /^[1-9]\d*$/.test(uid) ? Number(uid) : uid;
  return Number.isSafeInteger(id) && id > 0;
}

function reader(req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  res.vary('Cookie');
  if (!signedIn(req.session)) return next(announcementError(401, 'sign_in_required'));
  next();
}

function wrap(handler) {
  return (req, res, next) => Promise.resolve().then(() => handler(req, res, next)).catch(next);
}

export function createPortalAnnouncements({ directory, canManage, getViewerRoleIds, getRoleOptions }) {
  const manifest = path.join(directory, 'announcements.json');
  const imageFile = image => path.join(directory, `${image.key}.image`);
  // The portal has one process. Serialize updates so checks and writes use the same snapshot.
  let pending = Promise.resolve();

  function mutate(operation) {
    const result = pending.then(operation);
    pending = result.catch(() => {});
    return result;
  }

  async function load() {
    try {
      const stored = JSON.parse(await readFile(manifest, 'utf8'));
      if (Array.isArray(stored)) return stored;
      if (stored?.version === manifestVersion && Array.isArray(stored.items)) return stored.items;
      throw new Error('Unsupported announcements manifest');
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  async function removeFile(file) {
    try {
      await unlink(file);
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Portal announcements cleanup failed', error.code);
    }
  }

  async function save(items) {
    const temporary = `${manifest}.${randomUUID()}.tmp`;
    // Older releases may read only the plain array. Keep targeted content
    // in the versioned format so a rollback cannot reveal it.
    const stored = items.some(item => audienceOf(item) !== null) ? { version: manifestVersion, items } : items;
    try {
      await writeFile(temporary, JSON.stringify(stored), { flag: 'wx', mode: 0o600 });
      await rename(temporary, manifest);
    } catch (error) {
      await removeFile(temporary);
      throw error;
    }
  }

  async function filterVisible(items, session) {
    const hasTargetedItems = items.some(item => audienceOf(item)?.length);
    const viewerRoles = new Set(hasTargetedItems ? await getViewerRoleIds(session) : []);
    return items.filter(item => {
      const audience = audienceOf(item);
      return audience === null || audience.some(id => viewerRoles.has(id));
    });
  }

  async function list(session) {
    if (!signedIn(session)) return [];
    return (await filterVisible(await load(), session)).map(expose);
  }

  async function roleOptions() {
    return (await getRoleOptions())
      .map(({ id, name }) => ({ id: Number(id), name }))
      .filter(({ id, name }) => isRoleId(id) && typeof name === 'string' && name.trim());
  }

  async function validateAudience(roleIds, previous) {
    if (roleIds === undefined) return previous?.roleIds ?? null;
    if (roleIds === null) return null;
    if (!Array.isArray(roleIds) || !roleIds.length || !roleIds.every(isRoleId)) {
      throw announcementError(400, 'invalid_audience');
    }

    const ids = [...new Set(roleIds)].sort((a, b) => a - b);
    const existing = new Set(previous ? audienceOf(previous) : []);
    const added = ids.filter(id => !existing.has(id));
    if (added.length) {
      const available = new Set((await roleOptions()).map(role => role.id));
      if (added.some(id => !available.has(id))) throw announcementError(400, 'invalid_audience');
    }
    return ids;
  }

  function assertVersion(item, expected) {
    if (!item) throw announcementError(404, 'not_found');
    if (expected !== item.updatedAt) throw announcementError(409, 'stale_version');
  }

  function store(id, body) {
    const text = validateText(body?.title, body?.description);
    const replacement = body.image == null ? null : decodeImage(body.image);
    return mutate(async () => {
      const items = await load();
      const index = id ? items.findIndex(item => item.id === id) : -1;
      const previous = items[index];
      if (id) assertVersion(previous, body.updatedAt);
      const roleIds = await validateAudience(body.roleIds, previous);
      const updatedAt = new Date(Math.max(Date.now(), previous ? Date.parse(previous.updatedAt) + 1 : 0)).toISOString();
      const newImage = replacement ? { key: randomUUID(), type: replacement.type } : null;
      const image = body.image === undefined ? previous?.image ?? null : newImage;
      const item = { id: id ?? randomUUID(), ...text, image, updatedAt, roleIds };

      await mkdir(directory, { recursive: true, mode: 0o700 });
      try {
        if (newImage) await writeFile(imageFile(newImage), replacement.bytes, { flag: 'wx', mode: 0o600 });
        if (index < 0) items.unshift(item);
        else items[index] = item;
        await save(items);
      } catch (error) {
        if (newImage) await removeFile(imageFile(newImage));
        throw error;
      }

      if (previous?.image && previous.image !== image) await removeFile(imageFile(previous.image));
      return exposeForEditor(item);
    });
  }

  function remove(id, expected) {
    return mutate(async () => {
      const items = await load();
      const index = items.findIndex(item => item.id === id);
      const item = items[index];
      assertVersion(item, expected);
      items.splice(index, 1);
      await save(items);
      if (item.image) await removeFile(imageFile(item.image));
    });
  }

  async function sendImage(req, res) {
    const item = (await load()).find(item => item.id === req.params.id);
    const image = item?.image;
    if (!image || (req.query.v !== undefined && req.query.v !== image.key)) {
      throw announcementError(404, 'not_found');
    }
    const visible = req.query.editor === '1' ? await canManage(req.session)
      : (await filterVisible([item], req.session)).length > 0;
    if (!visible) throw announcementError(404, 'not_found');
    let bytes;
    try {
      bytes = await readFile(imageFile(image));
    } catch (error) {
      if (error.code === 'ENOENT') throw announcementError(404, 'not_found');
      throw error;
    }
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cross-Origin-Resource-Policy', 'same-origin');
    res.type(image.type).send(bytes);
  }

  function register(app) {
    const router = express.Router();
    const editor = wrap(async (req, res, next) => {
      if (!await canManage(req.session)) throw announcementError(403, 'forbidden');
      const origin = req.get('Origin');
      if (req.get('X-Portal-Announcements') !== '1' || (origin && origin !== `${req.protocol}://${req.get('Host')}`)) {
        throw announcementError(403, 'forbidden');
      }
      if (!req.is('application/json')) throw announcementError(400, 'invalid_request');
      next();
    });
    const json = express.json({ limit: '960kb', inflate: false });

    router.use(reader);
    router.get('/', wrap(async (req, res) => {
      if (req.query.editor !== '1') return res.json({ items: await list(req.session) });
      if (!await canManage(req.session)) throw announcementError(403, 'forbidden');
      const items = await load();
      const [roles, visibleItems] = await Promise.all([roleOptions(), filterVisible(items, req.session)]);
      res.json({ items: items.map(exposeForEditor), roles, visibleItems: visibleItems.map(expose) });
    }));
    router.get('/:id/image', wrap(sendImage));
    router.post('/', editor, json, wrap(async (req, res) => res.status(201).json({ item: await store(null, req.body) })));
    router.put('/:id', editor, json, wrap(async (req, res) => res.json({ item: await store(req.params.id, req.body) })));
    router.delete('/:id', editor, json, wrap(async (req, res) => {
      await remove(req.params.id, req.body?.updatedAt);
      res.sendStatus(204);
    }));
    router.use((error, req, res, next) => {
      if (res.headersSent) return next(error);
      if (error.announcementCode) return res.status(error.status).json({ error: error.announcementCode });
      if (error.type === 'entity.too.large') return res.status(413).json({ error: 'request_too_large' });
      if (error.status >= 400 && error.status < 500) return res.status(400).json({ error: 'invalid_request' });
      console.error('Portal announcements request failed', error.code || error.name);
      res.status(503).json({ error: 'announcements_unavailable' });
    });
    app.use(route, router);
  }

  return { list, register };
}
