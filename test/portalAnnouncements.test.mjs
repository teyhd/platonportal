import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { createPortalAnnouncements } from '../vendor/portalAnnouncements.mjs';

const route = '/api/portal-announcements';
const text = { title: 'Обновление сервиса', description: 'Появилась новая функция.' };
const webp = 'UklGRh4AAABXRUJQVlA4TBEAAAAvAoAAAAfQzXo0t/+BiOh/AAA=';
const photo = `data:image/webp;base64,${webp}`;
const secondPhoto = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAoAAAAfQm3I3rf+BiOh/AAA=';
const writeHeaders = { 'X-Portal-Announcements': '1', 'Content-Type': 'application/json' };

async function fixture(t) {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'portal-announcements-'));
  const directory = path.join(tmp, 'data');
  const options = { directory, canManage: session => session.uid === 1 };
  const store = createPortalAnnouncements(options);
  const app = express();
  app.use((req, res, next) => {
    req.session = { uid: Number(req.get('X-Test-User')) };
    next();
  });
  store.register(app);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(tmp, { recursive: true, force: true });
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const get = (url = route, uid = 2) => fetch(origin + url, {
    headers: { 'X-Test-User': String(uid) },
  });
  function write(method, url, body, { uid = 1, headers = writeHeaders } = {}) {
    return fetch(origin + url, {
      method,
      headers: { 'X-Test-User': String(uid), ...headers },
      body: JSON.stringify(body),
    });
  }
  return { directory, options, store, origin, get, write };
}

async function expectError(response, status, code) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error: code });
}

async function expectItem(response, status = 200) {
  assert.equal(response.status, status);
  return (await response.json()).item;
}

test('requires a session to read or fetch an image and a same-origin editor to write', async t => {
  const { get, write, origin, store } = await fixture(t);
  assert.deepEqual(await store.list(), []);
  await expectError(await get(route, 0), 401, 'sign_in_required');
  await expectError(await get(`${route}/any/image`, 0), 401, 'sign_in_required');
  await expectError(await write('POST', route, text, { uid: 0 }), 401, 'sign_in_required');
  await expectError(await write('POST', route, text, { uid: 2 }), 403, 'forbidden');
  await expectError(await write('POST', route, text, { headers: { Origin: origin } }), 403, 'forbidden');
  await expectError(await write('POST', route, text, {
    headers: { ...writeHeaders, Origin: 'https://other.example' },
  }), 403, 'forbidden');
  await expectError(await write('POST', route, text, {
    headers: { ...writeHeaders, 'Content-Type': 'text/plain' },
  }), 400, 'invalid_request');
  const item = await expectItem(await write('POST', route, text, {
    headers: { ...writeHeaders, Origin: origin },
  }), 201);
  assert.deepEqual((await (await get()).json()).items, [item]);
  const url = `${route}/${item.id}`;
  await expectError(await write('PUT', url, { ...text, updatedAt: item.updatedAt }, { uid: 2 }), 403, 'forbidden');
  await expectError(await write('DELETE', url, { updatedAt: item.updatedAt }, { uid: 2 }), 403, 'forbidden');
});

test('saves announcement order and image changes across store instances', async t => {
  const { directory, options, get, write } = await fixture(t);
  const title = 'Длинный заголовок '.repeat(40).trim();
  const original = await expectItem(await write('POST', route, { ...text, title, image: photo }), 201);
  const second = await expectItem(await write('POST', route, text), 201);
  const third = await expectItem(await write('POST', route, text), 201);

  const response = await get(original.imageUrl);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(webp, 'base64'));

  const url = `${route}/${original.id}`;
  const edited = await expectItem(await write('PUT', url, { ...text, updatedAt: original.updatedAt }));
  assert.equal(edited.imageUrl, original.imageUrl);
  const replaced = await expectItem(await write('PUT', url, {
    ...text, image: secondPhoto, updatedAt: edited.updatedAt,
  }));
  assert.notEqual(replaced.imageUrl, original.imageUrl);
  await expectError(await get(original.imageUrl), 404, 'not_found');
  assert.equal((await get(replaced.imageUrl)).status, 200);
  const withoutImage = await expectItem(await write('PUT', url, {
    ...text, image: null, updatedAt: replaced.updatedAt,
  }));
  assert.equal(withoutImage.imageUrl, null);
  await expectError(await get(replaced.imageUrl), 404, 'not_found');
  assert.deepEqual(await createPortalAnnouncements(options).list(), [third, second, withoutImage]);
  assert.deepEqual(await readdir(directory), ['announcements.json']);

  const deleted = await write('DELETE', url, { updatedAt: withoutImage.updatedAt });
  assert.equal(deleted.status, 204);
  await expectError(await write('DELETE', url, { updatedAt: withoutImage.updatedAt }), 404, 'not_found');
  assert.deepEqual(await createPortalAnnouncements(options).list(), [third, second]);
});

test('rejects malformed or oversized submissions without publishing them', async t => {
  const { store, write } = await fixture(t);
  await expectError(await write('POST', route, { ...text, title: '   ' }), 400, 'invalid_text');
  await expectError(await write('POST', route, { ...text, description: '' }), 400, 'invalid_text');
  await expectError(await write('POST', route, { ...text, title: 'а'.repeat(25000) }), 413, 'text_too_large');
  await expectError(await write('POST', route, { ...text, image: 'data:image/svg+xml;base64,AAAA' }), 400, 'invalid_image');
  await expectError(await write('POST', route, { ...text, image: 'data:image/webp;base64,AAAA' }), 400, 'invalid_image');
  await expectError(await write('POST', route, {
    ...text, image: `data:image/webp;base64,${'A'.repeat(850000)}`,
  }), 413, 'image_too_large');
  await expectError(await write('POST', route, { ...text, description: 'a'.repeat(990000) }), 413, 'request_too_large');
  assert.deepEqual(await store.list(), []);
});

test('serializes competing writes and rejects stale versions', async t => {
  const { store, write } = await fixture(t);
  const created = await Promise.all(['Первая', 'Вторая', 'Третья'].map(async title => {
    return expectItem(await write('POST', route, { ...text, title }), 201);
  }));
  assert.equal(new Set(created.map(item => item.id)).size, 3);
  assert.equal((await store.list()).length, 3);

  const original = created[0];
  const url = `${route}/${original.id}`;
  const results = await Promise.all(['Правка 1', 'Правка 2'].map(title => {
    return write('PUT', url, { ...text, title, updatedAt: original.updatedAt });
  }));
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  const current = await expectItem(results.find(result => result.status === 200));
  await expectError(results.find(result => result.status === 409), 409, 'stale_version');
  await expectError(await write('DELETE', url, { updatedAt: original.updatedAt }), 409, 'stale_version');
  assert.deepEqual((await store.list()).find(item => item.id === original.id), current);
});
