import { normalizeTodoTime } from '../../domain/todo.js';
import type { Migration } from '../migrator.js';

interface StoredTimeRow {
  id: unknown;
  start_time: unknown;
  end_time: unknown;
}

/**
 * Rewrite legacy timezone-naive schedule times as UTC instants. Naive values
 * were written in the server local timezone, which is also how
 * `normalizeTodoTime` interprets them. Already-normalized values are left
 * untouched, so running this once per database is safe.
 */
export const normalizeStoredTimesMigration: Migration = {
  version: 2,
  name: 'normalize_stored_times',
  async up(client) {
    const result = await client.query(
      'SELECT id, start_time, end_time FROM todos WHERE start_time IS NOT NULL OR end_time IS NOT NULL',
    );
    for (const row of result.rows as StoredTimeRow[]) {
      const startRaw = row.start_time;
      const endRaw = row.end_time;
      const startTime =
        startRaw === null || startRaw === undefined ? null : normalizeTodoTime(String(startRaw));
      const endTime =
        endRaw === null || endRaw === undefined ? null : normalizeTodoTime(String(endRaw));
      const nextStart = startTime === null ? startRaw : startTime;
      const nextEnd = endTime === null ? endRaw : endTime;
      if (nextStart === startRaw && nextEnd === endRaw) {
        continue;
      }
      await client.query('UPDATE todos SET start_time = $2, end_time = $3 WHERE id = $1', [
        row.id,
        nextStart,
        nextEnd,
      ]);
    }
  },
};
