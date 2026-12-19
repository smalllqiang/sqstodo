import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addDaysToTodoTime,
  deriveSystemTags,
  normalizeTodoTime,
} from '../src/domain/todo.js';

function localTimeAsUtc(year: number, month: number, day: number, hour: number, minute: number): string {
  const date = new Date(0);
  date.setFullYear(year, month - 1, day);
  date.setHours(hour, minute, 0, 0);
  return `${date.toISOString().slice(0, 16)}Z`;
}

test('normalizeTodoTime converts explicit timezones to UTC minute strings', () => {
  assert.equal(normalizeTodoTime('2026-12-19T09:00+08:00'), '2026-12-19T01:00Z');
  assert.equal(normalizeTodoTime('2026-12-19 09:00+0800'), '2026-12-19T01:00Z');
  assert.equal(normalizeTodoTime('2026-12-18T20:00-05:00'), '2026-12-19T01:00Z');
  assert.equal(normalizeTodoTime('202612190900Z'), '2026-12-19T09:00Z');
  assert.equal(normalizeTodoTime('2026-01-01T00:00+08:00'), '2025-12-31T16:00Z');
});

test('normalizeTodoTime interprets inputs without a timezone in the process local timezone', () => {
  const expected = localTimeAsUtc(2026, 12, 19, 9, 0);
  assert.equal(normalizeTodoTime('2026-12-19 09:00'), expected);
  assert.equal(normalizeTodoTime('2026-12-19T09:00'), expected);
  assert.equal(normalizeTodoTime('202612190900'), expected);
});

test('normalizeTodoTime rejects invalid dates, times and offsets', () => {
  for (const value of [
    '2026-02-30 09:00',
    '2026-13-01 09:00',
    '2026-12-19 24:00',
    '2026-12-19 09:60',
    '2026-12-19T09:00+24:00',
    '2026-12-19T09:00+08:60',
    '2026-12-19T09:00:00',
    'not a time',
  ]) {
    assert.equal(normalizeTodoTime(value), null, value);
  }
});

test('addDaysToTodoTime adds exact days to the stored UTC instant', () => {
  assert.equal(
    addDaysToTodoTime('2026-12-19T09:00+08:00', 7),
    '2026-12-26T01:00Z',
  );
  assert.equal(addDaysToTodoTime('2026-12-31T23:30Z', 1), '2027-01-01T23:30Z');
  assert.throws(() => addDaysToTodoTime('not a time', 1), RangeError);
});

test('time-based system tags compare instants across timezones', () => {
  const now = new Date('2026-12-19T10:00:00Z');
  const base = { completed: false, repeatInterval: null };

  assert.deepEqual(
    deriveSystemTags(
      {
        ...base,
        startTime: '2026-12-19T19:00+08:00',
        endTime: '2026-12-19T18:00+08:00',
      },
      now,
    ),
    ['未完成的', '未开始的'],
  );
  assert.deepEqual(
    deriveSystemTags(
      {
        ...base,
        startTime: '2026-12-19T10:00Z',
        endTime: '2026-12-19T17:59+08:00',
      },
      now,
    ),
    ['未完成的', '过期的'],
  );
});
