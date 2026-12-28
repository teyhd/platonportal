import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import express from 'express';
import * as hlp from '../vendor/hlp.mjs';
import { createServiceUsage } from '../vendor/serviceUsage.mjs';

const source = await readFile(new URL('../platonportal.js', import.meta.url), 'utf8');
const getRole = runInNewContext(source.slice(source.indexOf('function normalizeRoleValue'),
  source.indexOf('function isPortalManagementRoleValue')) + '\ngetSessionPortalRole',
  { hlp, PORTAL_ADMIN_ROLE_ID: 5, PORTAL_MODERATOR_ROLE_ID: 7 });

function request(uid, ...roles) {
  const right = roles.map(role_id => ({ srv_id: 1, role_id }));
  return { sessionID: 'test-' + uid, session: { uid, right } };
}
const catalog = () => ({ catalogServices: [{ id: 8, title: 'Я' }, { id: 5, title: 'А' }, { id: 2, title: 'Ш' }] });
const ids = result => result.catalogServices.map(card => card.id);

function fixture() {
  let time = Date.now();
  const byRole = new Map();
  const store = {
    async counts(role) { return byRole.get(role) ?? new Map(); },
    async record(role, id) {
      const counts = await this.counts(role);
      counts.set(id, (counts.get(id) ?? 0) + 1);
      byRole.set(role, counts);
    },
  };
  const config = { getRole, store, key: randomBytes(32), now: () => time };
  const usage = createServiceUsage(config);
  async function prepare(req, alphabetical = false) {
    const data = catalog();
    await usage.prepare(req, data, alphabetical);
    return data;
  }
  return { prepare, usage, config, byRole, advance: ms => { time += ms; } };
}

test('one valid click changes the next catalog of that role only, with stable ties and no duplicate count', async t => {
  const { usage, prepare, byRole, advance } = fixture();
  const admin = request(100, 7, 5);
  const other = request(102, 5);
  const moderator = request(103, 2, 7);
  const app = express();
  let viewer = admin;
  app.post('/api/catalog/click', express.text({ limit: '128b' }), (req, res) =>
    usage.click(Object.assign(req, viewer), res));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port + '/api/catalog/click';
  const post = async body => (await fetch(url, { method: 'POST', body })).status;
  const ownerPage = await prepare(admin, true);
  assert.deepEqual(ids(ownerPage), [5, 2, 8]);
  const ticket = ownerPage.catalogServices[1].clickTicket;
  assert.equal(await post(ticket), 204);
  assert.equal(await post(ticket), 204);
  assert.deepEqual([...byRole.get(5)], [[2, 1]]);
  assert.deepEqual(ids(await prepare(other)), [2, 8, 5]);
  assert.deepEqual(ids(await prepare(admin, true)), [2, 5, 8]);
  assert.deepEqual(ids(await prepare(moderator)), [8, 5, 2]);
  const before = await prepare(moderator);
  viewer = moderator;
  assert.equal(await post(before.catalogServices[1].clickTicket), 204);
  assert.deepEqual(ids(await prepare(request(114, 7))), [5, 8, 2]);
  viewer = admin;
  assert.equal(await post(ticket.replace(/^2\./, '9.')), 403);
  assert.equal(await post('5'), 400);
  for (viewer of [other, request(100, 7), request(100, 0), { ...admin, rolePreview: {} },
    { ...admin, sessionID: 'different' }, request(null, 5)]) {
    assert.equal(await post(ticket), 403);
  }
  viewer = admin;
  advance(86400000);
  assert.equal(await post(ticket), 403);
  assert.deepEqual([...byRole.get(5)], [[2, 1]]);
});

test('guest and preview pages do not read counts or receive tickets, absent cards stay absent', async () => {
  const { prepare, config, byRole } = fixture();
  byRole.set(2, new Map([[99, 900], [2, 3], [5, 4]]));
  const page = await prepare(request(24, 2));
  assert.deepEqual(ids(page), [5, 2, 8]);
  assert.equal(page.trackServiceClicks, true);
  let reads = 0;
  config.store.counts = async () => { reads++; return new Map(); };
  for (const viewer of [{}, request(24, 0), request(24, -1), request(24, 127),
    { ...request(24, 2), rolePreview: true }]) {
    assert.deepEqual(await prepare(viewer), catalog());
  }
  assert.equal(reads, 0);
});

test('a stalled store keeps a bounded number of operations and falls back without blocking subsequent pages', async () => {
  const { prepare, advance, config } = fixture();
  let calls = 0;
  const wait = Promise.withResolvers();
  config.store.counts = () => { calls++; return wait.promise; };
  const viewer = request(92, 1);
  const pages = await Promise.all(Array.from({ length: 25 }, () => prepare(viewer)));
  assert.equal(calls, 16);
  assert.ok(pages.every(page => !page.trackServiceClicks));
  advance(31000);
  assert.deepEqual(await prepare(viewer), catalog());
  assert.equal(calls, 16);
  wait.resolve(new Map());
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await prepare(viewer)).trackServiceClicks, true);
});
