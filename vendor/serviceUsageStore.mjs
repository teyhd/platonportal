const WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const MOSCOW_OFFSET_MS = 3 * 60 * 60 * 1000;
const MAX_CARD_ID = 2_147_483_647;

function isTrackedRole(roleId) {
  return Number.isInteger(roleId) && roleId >= 1 && roleId <= 126;
}

function moscowDay(nowMs) {
  return Math.floor((nowMs + MOSCOW_OFFSET_MS) / DAY_MS);
}

export function createServiceUsageStore(pool) {
  return {
    async counts(roleId, nowMs = Date.now()) {
      if (!isTrackedRole(roleId) || !Number.isSafeInteger(nowMs)) return new Map();
      const dayNumber = moscowDay(nowMs);
      const [rows] = await pool.query(
        `SELECT usage_by_day.card_id, SUM(usage_by_day.click_count) AS clicks
           FROM portal_service_usage AS usage_by_day
           JOIN cards ON cards.id = usage_by_day.card_id
          WHERE usage_by_day.role_id = ?
            AND usage_by_day.day_number BETWEEN ? AND ?
            AND cards.type = 0 AND cards.shows = 1
          GROUP BY usage_by_day.card_id`,
        [roleId, dayNumber - WINDOW_DAYS + 1, dayNumber]
      );
      return new Map(rows.map(({ card_id, clicks }) => [Number(card_id), Number(clicks)]));
    },

    async record(roleId, cardId, nowMs = Date.now()) {
      if (!isTrackedRole(roleId) || !Number.isInteger(cardId) || cardId < 1 ||
          cardId > MAX_CARD_ID || !Number.isSafeInteger(nowMs)) return;
      const dayNumber = moscowDay(nowMs);
      const daySlot = ((dayNumber % WINDOW_DAYS) + WINDOW_DAYS) % WINDOW_DAYS;
      // Apply the counter update against the stored day before advancing the slot.
      await pool.query(
        `INSERT INTO portal_service_usage (role_id, card_id, day_slot, day_number, click_count)
         SELECT ?, cards.id, ?, ?, 1 FROM cards
          WHERE cards.id = ? AND cards.type = 0 AND cards.shows = 1
         ON DUPLICATE KEY UPDATE
           click_count = CASE
             WHEN day_number = VALUES(day_number) THEN click_count + 1
             WHEN day_number < VALUES(day_number) THEN 1
             ELSE click_count
           END,
           day_number = GREATEST(day_number, VALUES(day_number))`,
        [roleId, daySlot, dayNumber, cardId]
      );
    },
  };
}
