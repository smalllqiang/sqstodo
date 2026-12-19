import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from 'pg';
import { TodoStore, type TodoStoreOptions } from '../src/backend/todo-store.js';
import {
  TODO_RESERVED_TAGS,
  ValidationError,
  isReservedTag,
  normalizeTodoTime,
} from '../src/domain/todo.js';
import { createTestDatabase } from './helpers/test-database.js';

function titles(store: TodoStore, filter?: Parameters<TodoStore['list']>[0]): Promise<string[]> {
  return store.list(filter).then((todos) => todos.map((todo) => todo.title));
}

async function withStore(
  run: (store: TodoStore) => Promise<void>,
  options: Omit<TodoStoreOptions, 'connectionString'> = {},
): Promise<void> {
  const db = await createTestDatabase();
  let store: TodoStore | undefined;
  try {
    store = await TodoStore.open({ connectionString: db.url, ...options });
    await run(store);
  } finally {
    await store?.close();
    await db.drop();
  }
}

test('todos created in the same millisecond are listed newest id first', async () => {
  await withStore(async (store) => {
    const first = await store.create({ title: '第一项', description: '' });
    const second = await store.create({ title: '第二项', description: '' });
    const third = await store.create({ title: '第三项', description: '' });

    assert.deepEqual(await titles(store), ['第三项', '第二项', '第一项']);
    assert.deepEqual(await titles(store, 'active'), ['第三项', '第二项', '第一项']);
    assert.deepEqual(await titles(store, 'completed'), []);
    assert.deepEqual(
      (await store.list()).map((todo) => todo.id),
      [third.id, second.id, first.id],
    );
  });
});

test('updates preserve unspecified fields, filters follow completed state, and deletes are permanent', async () => {
  await withStore(async (store) => {
    const first = await store.create({ title: '第一项', description: '描述一' });
    const second = await store.create({ title: '第二项', description: '描述二' });

    const completed = await store.update(first.id, { completed: true });
    assert.equal(completed?.completed, true);
    assert.equal(completed?.title, '第一项');
    assert.equal(completed?.description, '描述一');
    assert.equal(completed?.createdAt, first.createdAt);

    const cleared = await store.update(first.id, { description: '', completed: false });
    assert.equal(cleared?.completed, false);
    assert.equal(cleared?.description, '');
    assert.equal(cleared?.title, '第一项');

    assert.deepEqual(await titles(store, 'active'), ['第二项', '第一项']);
    assert.deepEqual(await titles(store, 'completed'), []);
    assert.deepEqual(await titles(store, 'all'), ['第二项', '第一项']);

    assert.equal(await store.update(999999, { title: '不存在' }), undefined);
    assert.equal(await store.delete(999999), false);
    assert.equal(await store.delete(first.id), true);
    assert.equal(await store.get(first.id), undefined);
    assert.equal(await store.delete(first.id), false);
    assert.deepEqual(
      (await store.list()).map((todo) => todo.id),
      [second.id],
    );
  });
});

test('todos persist across reopening the PostgreSQL database', async () => {
  const db = await createTestDatabase();
  try {
    const originalStore = await TodoStore.open({ connectionString: db.url });
    let createdId: number;
    try {
      const created = await originalStore.create({ title: '持久化', description: '重启后仍在' });
      createdId = created.id;
      await originalStore.update(created.id, { completed: true });
    } finally {
      await originalStore.close();
    }

    const reopenedStore = await TodoStore.open({ connectionString: db.url });
    try {
      const loaded = await reopenedStore.get(createdId);
      assert.equal(loaded?.title, '持久化');
      assert.equal(loaded?.description, '重启后仍在');
      assert.equal(loaded?.completed, true);
      assert.equal(loaded?.startTime, null);
      assert.equal(loaded?.endTime, null);
      assert.equal(loaded?.repeatInterval, null);
      assert.deepEqual(await reopenedStore.list(), [loaded]);
    } finally {
      await reopenedStore.close();
    }
  } finally {
    await db.drop();
  }
});

test('tags are stored in order, can be replaced or cleared, and are removed with the todo', async () => {
  await withStore(async (store) => {
    const tagged = await store.create({
      title: '带标签',
      description: '',
      tags: ['工作', '紧急', '工作'],
    });
    assert.deepEqual(tagged.tags, ['工作', '紧急', '未完成的']);
    assert.deepEqual((await store.get(tagged.id))?.tags, ['工作', '紧急', '未完成的']);
    assert.deepEqual(await store.listTags(), [
      { tag: '工作', count: 1 },
      { tag: '未完成的', count: 1 },
      { tag: '紧急', count: 1 },
    ]);

    const replaced = await store.update(tagged.id, { tags: ['生活'] });
    assert.deepEqual(replaced?.tags, ['生活', '未完成的']);
    assert.deepEqual(await store.listTags(), [
      { tag: '未完成的', count: 1 },
      { tag: '生活', count: 1 },
    ]);

    const other = await store.create({
      title: '另一个',
      description: '',
      tags: ['工作'],
    });
    assert.deepEqual(
      (await store.list('all', '工作')).map((todo) => todo.id),
      [other.id],
    );
    assert.deepEqual(
      (await store.list('all', '生活')).map((todo) => todo.id),
      [tagged.id],
    );
    assert.deepEqual(
      (await store.list('active', '生活')).map((todo) => todo.id),
      [tagged.id],
    );
    assert.deepEqual(await store.list('completed', '生活'), []);
    assert.deepEqual(await store.listTags(), [
      { tag: '未完成的', count: 2 },
      { tag: '工作', count: 1 },
      { tag: '生活', count: 1 },
    ]);

    const cleared = await store.update(tagged.id, { tags: [] });
    assert.deepEqual(cleared?.tags, ['未完成的']);
    assert.equal(cleared?.title, '带标签');
    assert.deepEqual(await store.list('all', '生活'), []);

    await store.update(tagged.id, { tags: ['工作'] });
    assert.equal((await store.listTags()).find((item) => item.tag === '工作')?.count, 2);
    assert.equal(await store.delete(other.id), true);
    assert.deepEqual(await store.listTags(), [
      { tag: '工作', count: 1 },
      { tag: '未完成的', count: 1 },
    ]);
    assert.deepEqual((await store.get(tagged.id))?.tags, ['工作', '未完成的']);
  });
});

test('opening a database created before tags existed adds the tag table', async () => {
  const db = await createTestDatabase();
  try {
    const legacy = new Client({ connectionString: db.url });
    try {
      await legacy.connect();
      await legacy.query(`
        CREATE TABLE todos (
          id BIGSERIAL PRIMARY KEY,
          title TEXT NOT NULL CHECK (btrim(title) <> ''),
          description TEXT NOT NULL DEFAULT '',
          completed BOOLEAN NOT NULL DEFAULT FALSE,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        );
        INSERT INTO todos (title, description, completed, created_at, updated_at)
        VALUES ('旧待办', '旧描述', FALSE, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      `);
    } finally {
      await legacy.end();
    }

    const store = await TodoStore.open({ connectionString: db.url });
    try {
      const todo = (await store.list())[0];
      assert.equal(todo?.title, '旧待办');
      assert.equal(todo?.startTime, null);
      assert.equal(todo?.endTime, null);
      assert.equal(todo?.repeatInterval, null);
      assert.deepEqual(todo?.tags, ['未完成的']);
      assert.deepEqual((await store.update(todo!.id, { tags: ['迁移'] }))?.tags, [
        '迁移',
        '未完成的',
      ]);
      const scheduled = await store.update(todo!.id, {
        startTime: '2026-01-01T09:00+08:00',
        endTime: '2026-01-02T21:00+08:00',
        repeatInterval: 7,
      });
      assert.equal(scheduled?.startTime, '2026-01-01T01:00Z');
      assert.equal(scheduled?.endTime, '2026-01-02T13:00Z');
      assert.equal(scheduled?.repeatInterval, 7);
      assert.deepEqual(await store.listTags(), [
        { tag: '循环的', count: 1 },
        { tag: '未完成的', count: 1 },
        { tag: '迁移', count: 1 },
        { tag: '过期的', count: 1 },
      ]);
    } finally {
      await store.close();
    }
  } finally {
    await db.drop();
  }
});

test('completing a recurring todo shifts its schedule instead of completing it', async () => {
  await withStore(async (store) => {
    const recurring = await store.create({
      title: '循环待办',
      description: '',
      startTime: '2026-12-19T09:00+08:00',
      endTime: '2026-12-20T21:00+08:00',
      repeatInterval: 7,
    });
    assert.equal(recurring.startTime, '2026-12-19T01:00Z');
    assert.equal(recurring.endTime, '2026-12-20T13:00Z');

    const shifted = await store.update(recurring.id, { completed: true });
    assert.equal(shifted?.completed, false);
    assert.equal(shifted?.startTime, '2026-12-26T01:00Z');
    assert.equal(shifted?.endTime, '2026-12-27T13:00Z');
    assert.deepEqual(
      (await store.list('completed')).map((todo) => todo.id),
      [],
    );

    const startOnly = await store.create({
      title: '只有开始时间',
      description: '',
      startTime: '2026-01-01T08:30+08:00',
      repeatInterval: 2,
    });
    const shiftedStart = await store.update(startOnly.id, { completed: true });
    assert.equal(shiftedStart?.startTime, '2026-01-03T00:30Z');
    assert.equal(shiftedStart?.endTime, null);
    assert.equal(shiftedStart?.completed, false);

    const endOnly = await store.create({
      title: '只有结束时间',
      description: '',
      endTime: '2026-01-01T18:00-05:00',
      repeatInterval: 3,
    });
    const shiftedEnd = await store.update(endOnly.id, { completed: true });
    assert.equal(shiftedEnd?.startTime, null);
    assert.equal(shiftedEnd?.endTime, '2026-01-04T23:00Z');
    assert.equal(shiftedEnd?.completed, false);

    // Without a repeat interval the normal completion behaviour is unchanged.
    const normal = await store.create({ title: '普通待办', description: '' });
    assert.equal((await store.update(normal.id, { completed: true }))?.completed, true);
  });
});

test('creating or updating a repeat interval requires at least one schedule time', async () => {
  await withStore(async (store) => {
    const expectRecurrenceError = async (operation: () => Promise<unknown>): Promise<void> => {
      await assert.rejects(operation, (error: unknown) => {
        assert.ok(error instanceof ValidationError);
        assert.equal(error.details.repeatInterval, '没有开始时间或结束时间时不能设置循环间隔');
        return true;
      });
    };

    await expectRecurrenceError(() =>
      store.create({
        title: '缺时间',
        description: '',
        repeatInterval: 7,
      }),
    );

    const recurring = await store.create({
      title: '循环待办',
      description: '',
      startTime: '2026-01-01T09:00Z',
      repeatInterval: 7,
    });
    await expectRecurrenceError(() => store.update(recurring.id, { startTime: null }));
    assert.equal((await store.get(recurring.id))?.startTime, '2026-01-01T09:00Z');

    const cleared = await store.update(recurring.id, {
      startTime: null,
      repeatInterval: null,
    });
    assert.equal(cleared?.startTime, null);
    assert.equal(cleared?.repeatInterval, null);
  });
});

test('system tags reflect completion, recurrence and schedule timing', async () => {
  let current = new Date('2026-12-19T10:00:00Z');
  await withStore(
    async (store) => {
      const plain = await store.create({ title: '普通', description: '' });
      assert.deepEqual(plain.tags, ['未完成的']);

      const completed = await store.update(plain.id, { completed: true });
      assert.deepEqual(completed?.tags, ['完成的']);
      assert.deepEqual(
        (await store.list('all', '完成的')).map((todo) => todo.id),
        [plain.id],
      );
      assert.deepEqual(await store.list('all', '未完成的'), []);

      const reopened = await store.update(plain.id, { completed: false });
      assert.deepEqual(reopened?.tags, ['未完成的']);

      const future = await store.create({
        title: '未来',
        description: '',
        startTime: '2026-12-20T09:00+08:00',
        endTime: '2026-12-21T09:00+08:00',
        repeatInterval: 2,
      });
      assert.deepEqual(future.tags, ['未完成的', '循环的', '未开始的']);

      const past = await store.create({
        title: '过期',
        description: '',
        startTime: '2026-12-18T09:00+08:00',
        endTime: '2026-12-18T10:00+08:00',
        repeatInterval: 1,
      });
      assert.deepEqual(past.tags, ['未完成的', '循环的', '过期的']);

      const boundary = await store.create({
        title: '边界',
        description: '',
        startTime: '2026-12-19T10:00Z',
        endTime: '2026-12-19T10:00Z',
      });
      assert.deepEqual(boundary.tags, ['未完成的']);

      current = new Date('2026-12-19T10:01:00Z');
      assert.deepEqual((await store.get(boundary.id))?.tags, ['未完成的', '过期的']);
      current = new Date('2026-12-19T09:59:00Z');
      assert.deepEqual((await store.get(boundary.id))?.tags, ['未完成的', '未开始的']);
    },
    { now: () => current },
  );
});

test('reserved system tags cannot be added or removed by users', async () => {
  await withStore(async (store) => {
    for (const tag of TODO_RESERVED_TAGS) {
      assert.equal(isReservedTag(tag), true);
      await assert.rejects(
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

    const todo = await store.create({ title: '合法标签', description: '', tags: ['工作'] });
    for (const tag of TODO_RESERVED_TAGS) {
      await assert.rejects(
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
    assert.deepEqual((await store.get(todo.id))?.tags, ['工作', '未完成的']);
    assert.deepEqual(await store.listTags(), [
      { tag: '工作', count: 1 },
      { tag: '未完成的', count: 1 },
    ]);
  });
});

test('opening a database cleans up reserved tags stored by older versions', async () => {
  const db = await createTestDatabase();
  try {
    const legacy = new Client({ connectionString: db.url });
    try {
      await legacy.connect();
      await legacy.query(`
        CREATE TABLE todos (
          id BIGSERIAL PRIMARY KEY,
          title TEXT NOT NULL CHECK (btrim(title) <> ''),
          description TEXT NOT NULL DEFAULT '',
          completed BOOLEAN NOT NULL DEFAULT FALSE,
          start_time TEXT,
          end_time TEXT,
          repeat_interval INTEGER,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        );
        CREATE TABLE todo_tags (
          todo_id BIGINT NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
          tag TEXT NOT NULL CHECK (btrim(tag) <> ''),
          position INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (todo_id, tag)
        );
        INSERT INTO todos (id, title, description, completed, created_at, updated_at)
        VALUES (1, '旧待办', '', FALSE, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
        INSERT INTO todo_tags (todo_id, tag, position)
        VALUES (1, '工作', 0), (1, '完成的', 1), (1, '未开始的', 2);
      `);
    } finally {
      await legacy.end();
    }

    const store = await TodoStore.open({ connectionString: db.url });
    try {
      assert.deepEqual((await store.get(1))?.tags, ['工作', '未完成的']);
      assert.deepEqual(await store.listTags(), [
        { tag: '工作', count: 1 },
        { tag: '未完成的', count: 1 },
      ]);
    } finally {
      await store.close();
    }

    const verify = new Client({ connectionString: db.url });
    try {
      await verify.connect();
      const result = await verify.query('SELECT tag FROM todo_tags ORDER BY position');
      assert.deepEqual(
        (result.rows as Array<{ tag: string }>).map((row) => row.tag),
        ['工作'],
      );
    } finally {
      await verify.end();
    }
  } finally {
    await db.drop();
  }
});

test('opening a database converts legacy timezone-naive schedule times to UTC', async () => {
  const db = await createTestDatabase();
  const startTime = normalizeTodoTime('2026-01-01 09:00');
  const endTime = normalizeTodoTime('2026-01-02T21:00');
  assert.ok(startTime !== null && endTime !== null);
  try {
    const legacy = new Client({ connectionString: db.url });
    try {
      await legacy.connect();
      await legacy.query(`
        CREATE TABLE todos (
          id BIGSERIAL PRIMARY KEY,
          title TEXT NOT NULL CHECK (btrim(title) <> ''),
          description TEXT NOT NULL DEFAULT '',
          completed BOOLEAN NOT NULL DEFAULT FALSE,
          start_time TEXT,
          end_time TEXT,
          repeat_interval INTEGER,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        );
        INSERT INTO todos
          (id, title, description, completed, start_time, end_time, repeat_interval, created_at, updated_at)
        VALUES
          (1, '旧待办', '', FALSE, '2026-01-01 09:00', '2026-01-02T21:00', 7,
           '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
      `);
    } finally {
      await legacy.end();
    }

    const store = await TodoStore.open({ connectionString: db.url });
    try {
      const todo = await store.get(1);
      assert.equal(todo?.startTime, startTime);
      assert.equal(todo?.endTime, endTime);
    } finally {
      await store.close();
    }

    const verify = new Client({ connectionString: db.url });
    try {
      await verify.connect();
      const result = await verify.query('SELECT start_time, end_time FROM todos WHERE id = 1');
      assert.deepEqual(result.rows[0], { start_time: startTime, end_time: endTime });
    } finally {
      await verify.end();
    }
  } finally {
    await db.drop();
  }
});
