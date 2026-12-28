import assert from 'node:assert/strict';
import test from 'node:test';

import { createServiceUsageStore } from '../vendor/serviceUsageStore.mjs';

const DAY_MS = 86_400_000;
const MOSCOW_MIDNIGHT = Date.parse('2026-12-27T21:00:00Z');
const MOSCOW_DAY_NUMBER = Date.parse('2026-12-28T00:00:00Z') / DAY_MS;

test('reads one grouped query for one role and 30 Moscow calendar days', async () => {
  const calls = [];
  const store = createServiceUsageStore({
    async query(sql, params) {
      calls.push({ sql, params });
      return [[{ card_id: '13', clicks: '42' }, { card_id: 20, clicks: 7 }]];
    },
  });

  assert.deepEqual(await store.counts(126, MOSCOW_MIDNIGHT), new Map([[13, 42], [20, 7]]));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, [126, MOSCOW_DAY_NUMBER - 29, MOSCOW_DAY_NUMBER]);
  assert.match(calls[0].sql, /SUM\(usage_by_day\.click_count\) AS clicks/);
  assert.match(calls[0].sql, /role_id = \?\s+AND usage_by_day\.day_number BETWEEN \? AND \?/);
  assert.match(calls[0].sql, /JOIN cards ON cards\.id = usage_by_day\.card_id/);
  assert.match(calls[0].sql, /cards\.type = 0 AND cards\.shows = 1/);
  assert.match(calls[0].sql, /GROUP BY usage_by_day\.card_id/);

  await store.counts(1, MOSCOW_MIDNIGHT - 1);
  assert.deepEqual(calls[1].params, [1, MOSCOW_DAY_NUMBER - 30, MOSCOW_DAY_NUMBER - 1]);
});

test('writes one conditional upsert and reuses the same slot after 30 days', async () => {
  const calls = [];
  const store = createServiceUsageStore({
    async query(sql, params) {
      calls.push({ sql, params });
      return [{ affectedRows: 1 }];
    },
  });

  const slot = MOSCOW_DAY_NUMBER % 30;
  assert.equal(await store.record(1, 13, MOSCOW_MIDNIGHT), undefined);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].params, [1, slot, MOSCOW_DAY_NUMBER, 13]);
  assert.match(calls[0].sql, /INSERT INTO portal_service_usage/);
  assert.match(calls[0].sql, /SELECT \?, cards\.id, \?, \?, 1 FROM cards\s+WHERE cards\.id = \? AND cards\.type = 0 AND cards\.shows = 1/);
  assert.match(calls[0].sql, /ON DUPLICATE KEY UPDATE\s+click_count = CASE\s+WHEN day_number = VALUES\(day_number\) THEN click_count \+ 1\s+WHEN day_number < VALUES\(day_number\) THEN 1\s+ELSE click_count\s+END,\s+day_number = GREATEST\(day_number, VALUES\(day_number\)\)/);

  await store.record(1, 13, MOSCOW_MIDNIGHT + 30 * DAY_MS);
  assert.deepEqual(calls[1].params, [1, slot, MOSCOW_DAY_NUMBER + 30, 13]);

  await store.record(1, 13, Date.parse('1969-12-31T20:59:59.999Z'));
  assert.deepEqual(calls[2].params, [1, 29, -1, 13]);
});

test('skips invalid roles, card identifiers and clocks without querying the database', async () => {
  const store = createServiceUsageStore({
    async query() {
      assert.fail('invalid input should not query the database');
    },
  });

  for (const roleId of [undefined, null, false, 0, -1, 127, 2.5, '2', NaN]) {
    assert.deepEqual(await store.counts(roleId, MOSCOW_MIDNIGHT), new Map());
    await store.record(roleId, 13, MOSCOW_MIDNIGHT);
  }
  for (const cardId of [undefined, null, true, 0, -1, 2_147_483_648, 2.5, '13', NaN]) {
    await store.record(1, cardId, MOSCOW_MIDNIGHT);
  }
  for (const timestamp of [NaN, Infinity, '0', null]) {
    assert.deepEqual(await store.counts(1, timestamp), new Map());
    await store.record(1, 13, timestamp);
  }
});
