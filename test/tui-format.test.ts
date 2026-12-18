import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Todo } from '../src/domain/todo.js';
import {
  countTodos,
  formatTodoSchedule,
  filterTodos,
  truncateToWidth,
} from '../src/tui/format.js';

function todo(id: number, completed: boolean): Todo {
  return {
    id,
    title: `Todo ${id}`,
    description: '',
    completed,
    startTime: null,
    endTime: null,
    repeatInterval: null,
    tags: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

test('filterTodos and countTodos agree for all, active, and completed', () => {
  const todos = [todo(1, false), todo(2, true), todo(3, false)];

  assert.deepEqual(
    filterTodos(todos, 'all').map((item) => item.id),
    [1, 2, 3],
  );
  assert.deepEqual(
    filterTodos(todos, 'active').map((item) => item.id),
    [1, 3],
  );
  assert.deepEqual(
    filterTodos(todos, 'completed').map((item) => item.id),
    [2],
  );
  assert.deepEqual(countTodos(todos), { all: 3, active: 2, completed: 1 });
  assert.deepEqual(countTodos([]), { all: 0, active: 0, completed: 0 });
});

test('truncateToWidth accounts for wide characters and collapses whitespace', () => {
  assert.equal(truncateToWidth('  a\n\t b  ', 10), 'a b');
  assert.equal(truncateToWidth('abcdef', 4), 'abc…');
  assert.equal(truncateToWidth('你好世界', 4), '你…');
  assert.equal(truncateToWidth('你好世界', 5), '你好…');
  assert.equal(truncateToWidth('abc', 0), '');
  assert.equal(truncateToWidth('', 5), '');
  assert.equal(truncateToWidth('abc', 3), 'abc');
});

test('formatTodoSchedule shows the configured start, end and repeat interval', () => {
  assert.equal(
    formatTodoSchedule({
      startTime: '2026-12-19T09:00',
      endTime: '2026-12-20T21:00',
      repeatInterval: 7,
    }),
    '开始 2026-12-19 09:00 · 结束 2026-12-20 21:00 · 每 7 天',
  );
  assert.equal(
    formatTodoSchedule({
      startTime: null,
      endTime: '2026-12-20T21:00',
      repeatInterval: null,
    }),
    '结束 2026-12-20 21:00',
  );
  assert.equal(
    formatTodoSchedule({ startTime: null, endTime: null, repeatInterval: null }),
    '（无）',
  );
});
