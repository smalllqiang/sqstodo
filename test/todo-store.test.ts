import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { TodoStore } from '../src/backend/todo-store.js';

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
      assert.deepEqual(reopenedStore.list(), [loaded]);
    } finally {
      reopenedStore.close();
    }
  } finally {
    await rm(tempDirectory, { recursive: true, force: true });
  }
});
