import { createHmac, timingSafeEqual } from 'node:crypto';

const hour = 3600000;
const maxPending = 16;
const validCard = id => Number.isInteger(id) && id > 0 && id <= 2147483647;

export function createServiceUsage({ store, getRole, key, now = Date.now }) {
  const signingKey = createHmac('sha256', key).update('portal:catalog-click:v1').digest();
  let retryAfter = 0;
  let pending = 0;
  const recent = new Set();

  function viewer(req) {
    const uid = Number(req.session?.uid);
    if (req.rolePreview || !req.sessionID || !Number.isSafeInteger(uid) || uid < 1) return null;
    const role = getRole(req.session.right ?? req.session.role ?? 0);
    if (!Number.isInteger(role) || role < 1 || role > 126) return null;
    return { uid, role, session: req.sessionID };
  }

  // Only cards that passed the home page's audience and SSO filters receive a ticket.
  function signature(user, cardId, expires) {
    return createHmac('sha256', signingKey)
      .update(JSON.stringify([user.session, user.uid, user.role, cardId, expires]))
      .digest('base64url');
  }

  async function attempt(operation, timeout) {
    let timer;
    pending++;
    // A timeout releases the HTTP response, not the slot of a still-running database query.
    const request = Promise.resolve().then(operation).finally(() => { pending--; });
    try {
      return await Promise.race([request, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Usage query timeout')), timeout);
      })]);
    } catch {
      if (now() >= retryAfter) console.warn('Service usage unavailable. Keeping the default catalog order.');
      retryAfter = now() + 30000;
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function prepare(req, catalog, alphabetical = false) {
    const user = viewer(req);
    if (!user || now() < retryAfter || pending >= maxPending) return;
    const cards = catalog.catalogServices;
    if (!cards.some(card => validCard(card.id))) return;
    const counts = await attempt(() => store.counts(user.role, now()), 200);
    if (!counts) return;

    // Stable sort preserves the existing catalog order for ties.
    cards.sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) ||
      (alphabetical ? String(a.title).localeCompare(String(b.title), 'ru', { numeric: true }) : 0));
    const expires = Math.floor(now() / hour) + 24;
    for (const card of cards) {
      if (validCard(card.id)) card.clickTicket = [card.id, expires, signature(user, card.id, expires)].join('.');
    }
    catalog.trackServiceClicks = true;
  }

  async function click(req, res) {
    const user = viewer(req);
    const site = req.get('Sec-Fetch-Site');
    if (!user || (site && site !== 'same-origin')) return res.sendStatus(403);
    const match = typeof req.body === 'string' && /^([1-9]\d{0,9})\.(\d{1,8})\.([\w-]{43})$/.exec(req.body);
    if (!match) return res.sendStatus(400);
    const [, id, expiry, tag] = match;
    const cardId = Number(id);
    const expires = Number(expiry);
    if (!validCard(cardId) || now() >= expires * hour ||
        !timingSafeEqual(Buffer.from(tag), Buffer.from(signature(user, cardId, expires)))) {
      return res.sendStatus(403);
    }
    if (recent.has(tag)) return res.status(204).end();
    if (pending >= maxPending || recent.size >= 512 || now() < retryAfter) return res.sendStatus(503);

    // Suppress double activation for a moment, with a hard cap even under a click burst.
    recent.add(tag);
    setTimeout(() => recent.delete(tag), 1500).unref();
    const result = await attempt(() => store.record(user.role, cardId, now()), 1000);
    return result === null ? res.sendStatus(503) : res.status(204).end();
  }

  return { prepare, click };
}
