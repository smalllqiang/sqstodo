import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { TodoStore } from '../src/backend/todo-store.js';
import { ValidationError } from '../src/domain/todo.js';

function titles(store: TodoStore, filter?: Parameters<TodoStore['list']>[0]): string[] {
  return store.list(filter).map((todo) => todo.title);
}

test('todos created in the same millisecond are listed newest id first', () => {
  const store = new TodoStore(':memory:');
  try {
    const first = store.create({ title: '第一项', description: '' });
    const second = store.create({ title: '第二项', description: '' });
    const third = store.create({ title: '第三项', description: '' });

    assert.deepEqual(titles(store), ['第三项', '第二项', '第一项']);
    assert.deepEqual(titles(store, 'active'), ['第三项', '第二项', '第一项']);
    assert.deepEqual(titles(store, 'completed'), []);
    assert.deepEqual(
      store.list().map((todo) => todo.id),
      [third.id, second.id, first.id],
    );
  } finally {
    store.close();
  }
});

test('updates preserve unspecified fields, filters follow completed state, and deletes are permanent', () => {
  const store = new TodoStore(':memory:');
  try {
    const first = store.create({ title: '第一项', description: '描述一' });
    const second = store.create({ title: '第二项', description: '描述二' });

    const completed = store.update(first.id, { completed: true });
    assert.equal(completed?.completed, true);
    assert.equal(completed?.title, '第一项');
    assert.equal(completed?.description, '描述一');
    assert.equal(completed?.createdAt, first.createdAt);

    const cleared = store.update(first.id, { description: '', completed: false });
    assert.equal(cleared?.completed, false);
    assert.equal(cleared?.description, '');
    assert.equal(cleared?.title, '第一项');

    assert.deepEqual(titles(store, 'active'), ['第二项', '第一项']);
    assert.deepEqual(titles(store, 'completed'), []);
    assert.deepEqual(titles(store, 'all'), ['第二项', '第一项']);

    assert.equal(store.update(999999, { title: '不存在' }), undefined);
    assert.equal(store.delete(999999), false);
    assert.equal(store.delete(first.id), true);
    assert.equal(store.get(first.id), undefined);
    assert.equal(store.delete(first.id), false);
    assert.deepEqual(
      store.list().map((todo) => todo.id),
      [second.id],
    );
  } finally {
    store.close();
  }
});

test('the SQLite file and parent directories persist across reopening', async () => {
  const tempDirectory = await mkdtemp(join(tmpdir(), 'sqstodo-store-'));
  try {
    const dbPath = join(tempDirectory, 'nested', 'todos.db');
    const originalStore = new TodoStore(dbPath);
    let created;
    try {
      created = originalStore.create({ title: '持久化', description: '重启后仍在' });
      originalStore.update(created.id, { completed: true });
    } finally {
      originalStore.close();
    }

    assert.equal(existsSync(dbPath), true);

    const reopenedStore = new TodoStore(dbPath);
    try {
      const loaded = reopenedStore.get(created.id);
      assert.equal(loaded?.title, '持久化');
      assert.equal(loaded?.description, '重启后仍在');
      assert.equal(loaded?.completed, true);
      assert.equal(loaded?.startTime, null);
      assert.equal(loaded?.endTime, null);
      assert.equal(loaded?.repeatInterval, null);
      assert.deepEqual(reopenedStore.list(), [loaded]);
    } finally {
      reopenedStore.close();
    }
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
});

test('tags are stored in order, can be replaced or cleared, and are removed with the todo', () => {
  const store = new TodoStore(':memory:');
  try {
    const tagged = store.create({
      title: '带标签',
      description: '',
      tags: ['工作', '紧急', '工作'],
    });
    assert.deepEqual(tagged.tags, ['工作', '紧急']);
    assert.deepEqual(store.get(tagged.id)?.tags, ['工作', '紧急']);
    assert.deepEqual(store.listTags(), [
      { tag: '工作', count: 1 },
      { tag: '紧急', count: 1 },
    ]);

    const replaced = store.update(tagged.id, { tags: ['生活'] });
    assert.deepEqual(replaced?.tags, ['生活']);
    assert.deepEqual(store.listTags(), [{ tag: '生活', count: 1 }]);

    const other = store.create({
      title: '另一个',
      description: '',
      tags: ['工作'],
    });
    assert.deepEqual(
      store.list('all', '工作').map((todo) => todo.id),
      [other.id],
    );
    assert.deepEqual(
      store.list('all', '生活').map((todo) => todo.id),
      [tagged.id],
    );
    assert.deepEqual(
      store.list('active', '生活').map((todo) => todo.id),
      [tagged.id],
    );
    assert.deepEqual(store.list('completed', '生活'), []);
    assert.deepEqual(store.listTags(), [
      { tag: '工作', count: 1 },
      { tag: '生活', count: 1 },
    ]);

    const cleared = store.update(tagged.id, { tags: [] });
    assert.deepEqual(cleared?.tags, []);
    assert.equal(cleared?.title, '带标签');
    assert.deepEqual(store.list('all', '生活'), []);

    store.update(tagged.id, { tags: ['工作'] });
    assert.equal(store.listTags().find((item) => item.tag === '工作')?.count, 2);
    assert.equal(store.delete(other.id), true);
    assert.deepEqual(store.listTags(), [{ tag: '工作', count: 1 }]);
    assert.deepEqual(store.get(tagged.id)?.tags, ['工作']);
  } finally {
    store.close();
  }
});

test('opening a database created before tags existed adds the tag table', async () => {
  const tempDirectory = await mkdtemp(join(tmpdir(), 'sqstodo-migration-'));
  try {
    const dbPath = join(tempDirectory, 'todos.db');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE todos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        description TEXT NOT NULL DEFAULT '',
        completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      INSERT INTO todos (title, description, completed, created_at, updated_at)
      VALUES ('旧待办', '旧描述', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    `);
    legacy.close();

    const store = new TodoStore(dbPath);
    try {
      const todo = store.list()[0];
      assert.equal(todo?.title, '旧待办');
      assert.equal(todo?.startTime, null);
      assert.equal(todo?.endTime, null);
      assert.equal(todo?.repeatInterval, null);
      assert.deepEqual(todo?.tags, []);
      assert.deepEqual(store.update(todo!.id, { tags: ['迁移'] })?.tags, ['迁移']);
      const scheduled = store.update(todo!.id, {
        startTime: '2026-01-01 09:00',
        endTime: '2026-01-02T21:00',
        repeatInterval: 7,
      });
      assert.equal(scheduled?.startTime, '2026-01-01T09:00');
      assert.equal(scheduled?.endTime, '2026-01-02T21:00');
      assert.equal(scheduled?.repeatInterval, 7);
      assert.deepEqual(store.listTags(), [{ tag: '迁移', count: 1 }]);
    } finally {
      store.close();
    }
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
});

test('completing a recurring todo shifts its schedule instead of completing it', () => {
  const store = new TodoStore(':memory:');
  try {
    const recurring = store.create({
      title: '循环待办',
      description: '',
      startTime: '2026-12-19 09:00',
      endTime: '2026-12-20 21:00',
      repeatInterval: 7,
    });
    assert.equal(recurring.startTime, '2026-12-19T09:00');
    assert.equal(recurring.endTime, '2026-12-20T21:00');

    const shifted = store.update(recurring.id, { completed: true });
    assert.equal(shifted?.completed, false);
    assert.equal(shifted?.startTime, '2026-12-26T09:00');
    assert.equal(shifted?.endTime, '2026-12-27T21:00');
    assert.deepEqual(
      store.list('completed').map((todo) => todo.id),
      [],
    );

    const startOnly = store.create({
      title: '只有开始时间',
      description: '',
      startTime: '2026-01-01T08:30',
      repeatInterval: 2,
    });
    const shiftedStart = store.update(startOnly.id, { completed: true });
    assert.equal(shiftedStart?.startTime, '2026-01-03T08:30');
    assert.equal(shiftedStart?.endTime, null);
    assert.equal(shiftedStart?.completed, false);

    const endOnly = store.create({
      title: '只有结束时间',
      description: '',
      endTime: '2026-01-01T18:00',
      repeatInterval: 3,
    });
    const shiftedEnd = store.update(endOnly.id, { completed: true });
    assert.equal(shiftedEnd?.startTime, null);
    assert.equal(shiftedEnd?.endTime, '2026-01-04T18:00');
    assert.equal(shiftedEnd?.completed, false);

    // Without a repeat interval the normal completion behaviour is unchanged.
    const normal = store.create({ title: '普通待办', description: '' });
    assert.equal(store.update(normal.id, { completed: true })?.completed, true);
  } finally {
    store.close();
  }
});

test('creating or updating a repeat interval requires at least one schedule time', () => {
  const store = new TodoStore(':memory:');
  try {
    const expectRecurrenceError = (operation: () => unknown): void => {
      assert.throws(operation, (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.details.repeatInterval, '没有开始时间或结束时间时不能设置循环间隔');
        return true;
      });
    };

    expectRecurrenceError(() =>
      store.create({
        title: '缺时间',
        description: '',
        repeatInterval: 7,
      }),
    );

    const recurring = store.create({
      title: '循环待办',
      description: '',
      startTime: '2026-01-01T09:00',
      repeatInterval: 7,
    });
    expectRecurrenceError(() => store.update(recurring.id, { startTime: null }));
    assert.equal(store.get(recurring.id)?.startTime, '2026-01-01T09:00');

    const cleared = store.update(recurring.id, {
      startTime: null,
      repeatInterval: null,
    });
    assert.equal(cleared?.startTime, null);
    assert.equal(cleared?.repeatInterval, null);
  } finally {
    store.close();
  }
});
