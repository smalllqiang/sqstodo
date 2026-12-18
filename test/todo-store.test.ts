import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { TodoStore } from '../src/backend/todo-store.js';
import {
  TODO_RESERVED_TAGS,
  ValidationError,
  isReservedTag,
} from '../src/domain/todo.js';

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
    assert.deepEqual(tagged.tags, ['工作', '紧急', '未完成的']);
    assert.deepEqual(store.get(tagged.id)?.tags, ['工作', '紧急', '未完成的']);
    assert.deepEqual(store.listTags(), [
      { tag: '工作', count: 1 },
      { tag: '未完成的', count: 1 },
      { tag: '紧急', count: 1 },
    ]);

    const replaced = store.update(tagged.id, { tags: ['生活'] });
    assert.deepEqual(replaced?.tags, ['生活', '未完成的']);
    assert.deepEqual(store.listTags(), [
      { tag: '未完成的', count: 1 },
      { tag: '生活', count: 1 },
    ]);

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
      { tag: '未完成的', count: 2 },
      { tag: '工作', count: 1 },
      { tag: '生活', count: 1 },
    ]);

    const cleared = store.update(tagged.id, { tags: [] });
    assert.deepEqual(cleared?.tags, ['未完成的']);
    assert.equal(cleared?.title, '带标签');
    assert.deepEqual(store.list('all', '生活'), []);

    store.update(tagged.id, { tags: ['工作'] });
    assert.equal(store.listTags().find((item) => item.tag === '工作')?.count, 2);
    assert.equal(store.delete(other.id), true);
    assert.deepEqual(store.listTags(), [
      { tag: '工作', count: 1 },
      { tag: '未完成的', count: 1 },
    ]);
    assert.deepEqual(store.get(tagged.id)?.tags, ['工作', '未完成的']);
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
      assert.deepEqual(todo?.tags, ['未完成的']);
      assert.deepEqual(store.update(todo!.id, { tags: ['迁移'] })?.tags, [
        '迁移',
        '未完成的',
      ]);
      const scheduled = store.update(todo!.id, {
        startTime: '2026-01-01 09:00',
        endTime: '2026-01-02T21:00',
        repeatInterval: 7,
      });
      assert.equal(scheduled?.startTime, '2026-01-01T09:00');
      assert.equal(scheduled?.endTime, '2026-01-02T21:00');
      assert.equal(scheduled?.repeatInterval, 7);
      assert.deepEqual(store.listTags(), [
        { tag: '循环的', count: 1 },
        { tag: '未完成的', count: 1 },
        { tag: '迁移', count: 1 },
        { tag: '过期的', count: 1 },
      ]);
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

test('system tags reflect completion, recurrence and schedule timing', () => {
  let current = new Date(2026, 11, 19, 10, 0, 0);
  const store = new TodoStore(':memory:', { now: () => current });
  try {
    const plain = store.create({ title: '普通', description: '' });
    assert.deepEqual(plain.tags, ['未完成的']);

    const completed = store.update(plain.id, { completed: true });
    assert.deepEqual(completed?.tags, ['完成的']);
    assert.deepEqual(
      store.list('all', '完成的').map((todo) => todo.id),
      [plain.id],
    );
    assert.deepEqual(store.list('all', '未完成的'), []);

    const reopened = store.update(plain.id, { completed: false });
    assert.deepEqual(reopened?.tags, ['未完成的']);

    const future = store.create({
      title: '未来',
      description: '',
      startTime: '2026-12-20T09:00',
      endTime: '2026-12-21T09:00',
      repeatInterval: 2,
    });
    assert.deepEqual(future.tags, ['未完成的', '循环的', '未开始的']);

    const past = store.create({
      title: '过期',
      description: '',
      startTime: '2026-12-18T09:00',
      endTime: '2026-12-18T10:00',
      repeatInterval: 1,
    });
    assert.deepEqual(past.tags, ['未完成的', '循环的', '过期的']);

    const boundary = store.create({
      title: '边界',
      description: '',
      startTime: '2026-12-19T10:00',
      endTime: '2026-12-19T10:00',
    });
    assert.deepEqual(boundary.tags, ['未完成的']);

    current = new Date(2026, 11, 19, 10, 1, 0);
    assert.deepEqual(store.get(boundary.id)?.tags, ['未完成的', '过期的']);
    current = new Date(2026, 11, 19, 9, 59, 0);
    assert.deepEqual(store.get(boundary.id)?.tags, ['未完成的', '未开始的']);
  } finally {
    store.close();
  }
});

test('reserved system tags cannot be added or removed by users', () => {
  const store = new TodoStore(':memory:');
  try {
    for (const tag of TODO_RESERVED_TAGS) {
      assert.equal(isReservedTag(tag), true);
      assert.throws(
        () => store.create({ title: '非法标签', description: '', tags: [tag] }),
        (error: unknown) => {
          assert.ok(error instanceof ValidationError);
          assert.equal(
            error.details.tags,
            `标签「${tag}」是系统保留标签，不能由用户修改`,
          );
          return true;
        },
      );
    }

    const todo = store.create({ title: '合法标签', description: '', tags: ['工作'] });
    for (const tag of TODO_RESERVED_TAGS) {
      assert.throws(
        () => store.update(todo.id, { tags: ['工作', tag] }),
        (error: unknown) => {
          assert.ok(error instanceof ValidationError);
          assert.equal(
            error.details.tags,
            `标签「${tag}」是系统保留标签，不能由用户修改`,
          );
          return true;
        },
      );
    }
    assert.deepEqual(store.get(todo.id)?.tags, ['工作', '未完成的']);
    assert.deepEqual(
      store.listTags(),
      [
        { tag: '工作', count: 1 },
        { tag: '未完成的', count: 1 },
      ],
    );
  } finally {
    store.close();
  }
});

test('opening a database cleans up reserved tags stored by older versions', async () => {
  const tempDirectory = await mkdtemp(join(tmpdir(), 'sqstodo-reserved-tags-'));
  try {
    const dbPath = join(tempDirectory, 'todos.db');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE todos (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL CHECK (length(trim(title)) > 0),
        description TEXT NOT NULL DEFAULT '',
        completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
        start_time TEXT,
        end_time TEXT,
        repeat_interval INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE todo_tags (
        todo_id INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
        tag TEXT NOT NULL CHECK (length(trim(tag)) > 0),
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (todo_id, tag)
      );
      INSERT INTO todos (title, description, completed, created_at, updated_at)
      VALUES ('旧待办', '', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      INSERT INTO todo_tags (todo_id, tag, position)
      VALUES (1, '工作', 0), (1, '完成的', 1), (1, '未开始的', 2);
    `);
    legacy.close();

    const store = new TodoStore(dbPath);
    try {
      assert.deepEqual(store.get(1)?.tags, ['工作', '未完成的']);
      assert.deepEqual(
        store.listTags(),
        [
          { tag: '工作', count: 1 },
          { tag: '未完成的', count: 1 },
        ],
      );
    } finally {
      store.close();
    }

    const verify = new DatabaseSync(dbPath);
    try {
      const rows = verify.prepare('SELECT tag FROM todo_tags ORDER BY position').all();
      assert.deepEqual(
        rows.map((row) => String(row.tag)),
        ['工作'],
      );
    } finally {
      verify.close();
    }
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
});
