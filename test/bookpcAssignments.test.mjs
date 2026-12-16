import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { createBookpcBlock } from '../vendor/bookpc.mjs';

test('assigned laptops are filtered by portal role while an owner can still return an existing rental', async () => {
  const app = express();
  app.use((req, _res, next) => {
    req.session = { uid: Number(req.get('X-Fixture-Actor')) };
    next();
  });

  const origin = 'https://portal.example';
  const actions = [];
  const availableBattery = { percent: 64, measuredAt: Date.now() };
  const assignedBattery = { percent: 0, measuredAt: Date.now() };
  const assignments = [
    { id: 19, label: 'Сотрудник', version: 'v1' },
    { id: 25, label: 'Психолог', room: '4', showInImportant: true, version: 'v2' },
  ];
  createBookpcBlock({
    secret: '0'.repeat(64),
    origin,
    issuesToken: null,
    getAssignmentAccess: async id => ({ 5: 'admin', 7: 'moderator' })[id],
    fetchImpl: async (url, options) => {
      if (options.method === 'POST') {
        const operation = url.split('/').at(-1);
        actions.push({ operation, body: JSON.parse(options.body) });
        if (operation === 'rent') return Response.json({ error: 'computer_assigned' }, { status: 409 });
        return Response.json({ ok: true });
      }
      assert.equal(options.headers['X-Portal-Assignments'], '1');
      if (options.headers['X-Portal-User-Id'] === '8') return Response.json({ devices: [{ id: 19 }] });
      const own = options.headers['X-Portal-User-Id'] === '2';
      return Response.json({ assignments, canManageAssignments: options.headers['X-Portal-User-Id'] === '5', devices: [
        { id: 12, state: 'free', battery: availableBattery },
        { id: 19, state: 'occupied', battery: assignedBattery, own, rental: own ? { id: 11, pin: '1234' } : { renter: 'Сотрудник' } },
      ] });
    },
  }).register(app);

  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const api = 'http://127.0.0.1:' + server.address().port + '/api/bookpc';
    const request = async (id, action = '', extra = {}, from = origin) => fetch(api + action, {
      headers: { 'X-Fixture-Actor': String(id), Origin: from, 'Content-Type': 'application/json' },
      ...action && {
        method: 'POST', body: JSON.stringify({
          requestId: '00000000-0000-0000-0000-000000000001', computer_id: 19, rental_id: 11, ...extra,
        }),
      },
    });

    const unavailable = await request(8);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { error: 'assignments_unavailable' });
    const owner = await (await request(2)).json();
    assert.equal(owner.canManageAssignments, false);
    assert.equal(owner.assignments, undefined);
    assert.deepEqual(owner.devices.map(device => device.id), [12]);
    assert.deepEqual(owner.devices[0].battery, availableBattery);
    assert.deepEqual(owner.ownRentals.map(device => device.rental.pin), ['1234']);
    const moderator = await (await request(7)).json();
    assert.equal(moderator.canManageAssignments, false);
    assert.equal(moderator.assignments, undefined);
    assert.deepEqual(moderator.devices[1], { id: 19, state: 'occupied', assignment: {}, battery: assignedBattery });
    assert.deepEqual(moderator.devices[2], { id: 25, state: 'unknown', assignment: {} });
    assert.deepEqual(moderator.ownRentals, []);
    const admin = await (await request(5)).json();
    assert.equal(admin.canManageAssignments, true);
    assert.deepEqual(admin.devices[1].assignment, { label: 'Сотрудник', version: 'v1' });
    assert.deepEqual(admin.devices[1].battery, assignedBattery);
    assert.deepEqual(admin.devices[2].assignment, { label: 'Психолог', room: '4', showInImportant: true, version: 'v2' });
    const change = { version: 'v1', assignment: { label: 'Новый сотрудник' } };
    assert.equal((await request(0, '/assignment', change)).status, 401);
    assert.equal((await request(2, '/assignment', change)).status, 403);
    assert.equal((await request(7, '/assignment', change)).status, 403);
    assert.equal((await request(5, '/assignment', change, 'https://other.example')).status, 403);
    assert.deepEqual(actions, []);
    assert.equal((await request(5, '/assignment', change)).status, 200);
    assert.deepEqual(actions[0], { operation: 'assignment', body: { computer_id: 19, ...change } });
    assert.equal((await request(5, '/rent')).status, 409);
    assert.equal((await request(2, '/return')).status, 200);
    assert.deepEqual(actions.map(action => action.operation), ['assignment', 'rent', 'return']);
    assignments.length = 0;
    const empty = await (await request(5)).json();
    assert.equal(empty.canManageAssignments, true);
    assert.equal(empty.devices[1].assignment, undefined);
  } finally {
    server.close();
    await once(server, 'close');
  }
});
