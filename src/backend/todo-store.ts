import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  CreateTodoInput,
  Todo,
  TodoFilter,
  TodoTagCount,
  UpdateTodoInput,
} from '../domain/todo.js';
import {
  TODO_RESERVED_TAGS,
  ValidationError,
  addDaysToTodoTime,
  buildTodoTags,
  isReservedTag,
  isValidRepeatInterval,
  normalizeTodoTime,
  recurrenceInvariantError,
} from '../domain/todo.js';

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS todos (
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

  CREATE INDEX IF NOT EXISTS idx_todos_completed ON todos (completed);

  CREATE TABLE IF NOT EXISTS todo_tags (
    todo_id INTEGER NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
    tag TEXT NOT NULL CHECK (length(trim(tag)) > 0),
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (todo_id, tag)
  );

  CREATE INDEX IF NOT EXISTS idx_todo_tags_tag ON todo_tags (tag);
`;

const LIST_QUERIES: Record<TodoFilter, string> = {
  all: 'SELECT * FROM todos ORDER BY created_at DESC, id DESC',
  active: 'SELECT * FROM todos WHERE completed = 0 ORDER BY created_at DESC, id DESC',
  completed: 'SELECT * FROM todos WHERE completed = 1 ORDER BY created_at DESC, id DESC',
};

const TODO_COLUMN_MIGRATIONS: ReadonlyArray<readonly [string, string]> = [
  ['start_time', 'TEXT'],
  ['end_time', 'TEXT'],
  ['repeat_interval', 'INTEGER'],
];

type SqlRow = Record<string, unknown>;

function rowToTodo(row: SqlRow, userTags: readonly string[], now: Date): Todo {
  const completed = Number(row.completed) === 1;
  const startTime =
    row.start_time === null || row.start_time === undefined ? null : String(row.start_time);
  const endTime =
    row.end_time === null || row.end_time === undefined ? null : String(row.end_time);
  const repeatInterval =
    row.repeat_interval === null || row.repeat_interval === undefined
      ? null
      : Number(row.repeat_interval);
  return {
    id: Number(row.id),
    title: String(row.title),
    description: String(row.description),
    completed,
    startTime,
    endTime,
    repeatInterval,
    tags: buildTodoTags(userTags, { completed, startTime, endTime, repeatInterval }, now),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function assertUserManagedTags(tags: readonly string[] | undefined): void {
  for (const rawTag of tags ?? []) {
    const tag = rawTag.trim();
    if (isReservedTag(tag)) {
      throw new ValidationError({
        tags: `标签「${tag}」是系统保留标签，不能由用户修改`,
      });
    }
  }
}

function normalizeStoredTime(
  value: string | null | undefined,
  field: 'startTime' | 'endTime',
  label: string,
): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const normalized = normalizeTodoTime(value);
  if (normalized === null) {
    throw new ValidationError({
      [field]: `${label}格式应为 YYYY-MM-DD HH:mm（精确到分）`,
    });
  }
  return normalized;
}

function normalizeStoredRepeatInterval(value: number | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (!isValidRepeatInterval(value)) {
    throw new ValidationError({ repeatInterval: '循环间隔必须是正整数（天）' });
  }
  return value;
}

function isTodoId(id: number): boolean {
  return Number.isSafeInteger(id) && id > 0;
}

function compareStrings(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
}

export interface TodoStoreOptions {
  /** Clock used to derive time-based system tags; mainly useful for tests. */
  now?: () => Date;
}

export class TodoStore {
  private readonly db: DatabaseSync;
  private readonly now: () => Date;
  private closed = false;

  constructor(dbPath = 'data/todos.db', options: TodoStoreOptions = {}) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(resolve(dbPath)), { recursive: true });
    }

    this.now = options.now ?? (() => new Date());
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec(SCHEMA);
    this.migrateColumns();
    this.removeReservedStoredTags();
  }

  create(input: CreateTodoInput): Todo {
    assertUserManagedTags(input.tags);
    const now = new Date().toISOString();
    const startTime = normalizeStoredTime(input.startTime, 'startTime', '开始时间');
    const endTime = normalizeStoredTime(input.endTime, 'endTime', '结束时间');
    const repeatInterval = normalizeStoredRepeatInterval(input.repeatInterval);
    const recurrenceError = recurrenceInvariantError(startTime, endTime, repeatInterval);
    if (recurrenceError !== null) {
      throw new ValidationError({ repeatInterval: recurrenceError });
    }
    let id: number;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db
        .prepare(
          `INSERT INTO todos
             (title, description, completed, start_time, end_time, repeat_interval, created_at, updated_at)
           VALUES (?, ?, 0, ?, ?, ?, ?, ?)`,
        )
        .run(input.title, input.description, startTime, endTime, repeatInterval, now, now);
      id = Number(result.lastInsertRowid);
      this.insertTags(id, input.tags ?? []);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }

    const todo = this.get(id);
    if (todo === undefined) {
      throw new Error('Todo 创建成功，但无法重新读取');
    }
    return todo;
  }

  get(id: number): Todo | undefined {
    if (!isTodoId(id)) {
      return undefined;
    }
    const row = this.db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
    return row === undefined ? undefined : rowToTodo(row, this.readTags(id), this.now());
  }

  list(filter: TodoFilter = 'all', tag?: string): Todo[] {
    const rows = this.db.prepare(LIST_QUERIES[filter]).all();
    const tagsByTodoId = this.readAllTags();
    const now = this.now();
    const todos = rows.map((row) =>
      rowToTodo(row, tagsByTodoId.get(Number(row.id)) ?? [], now),
    );
    if (tag === undefined) {
      return todos;
    }
    return todos.filter((todo) => todo.tags.includes(tag));
  }

  listTags(): TodoTagCount[] {
    const rows = this.db.prepare('SELECT * FROM todos').all();
    const tagsByTodoId = this.readAllTags();
    const now = this.now();
    const counts = new Map<string, number>();
    for (const row of rows) {
      const todo = rowToTodo(row, tagsByTodoId.get(Number(row.id)) ?? [], now);
      for (const tag of todo.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((left, right) => right.count - left.count || compareStrings(left.tag, right.tag));
  }

  update(id: number, input: UpdateTodoInput): Todo | undefined {
    if (!isTodoId(id)) {
      return undefined;
    }
    assertUserManagedTags(input.tags);

    this.db.exec('BEGIN IMMEDIATE');
    try {
      // BEGIN IMMEDIATE holds the write lock for the whole read-modify-write,
      // so applying the recurrence shift is safe across processes.
      const currentRow = this.db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
      if (currentRow === undefined) {
        this.db.exec('ROLLBACK');
        return undefined;
      }

      const title = input.title !== undefined ? input.title : String(currentRow.title);
      const description =
        input.description !== undefined ? input.description : String(currentRow.description);
      let completed =
        input.completed !== undefined ? input.completed : Number(currentRow.completed) === 1;
      let startTime =
        input.startTime !== undefined
          ? normalizeStoredTime(input.startTime, 'startTime', '开始时间')
          : currentRow.start_time === null || currentRow.start_time === undefined
            ? null
            : String(currentRow.start_time);
      let endTime =
        input.endTime !== undefined
          ? normalizeStoredTime(input.endTime, 'endTime', '结束时间')
          : currentRow.end_time === null || currentRow.end_time === undefined
            ? null
            : String(currentRow.end_time);
      const repeatInterval =
        input.repeatInterval !== undefined
          ? normalizeStoredRepeatInterval(input.repeatInterval)
          : currentRow.repeat_interval === null || currentRow.repeat_interval === undefined
            ? null
            : Number(currentRow.repeat_interval);

      const recurrenceError = recurrenceInvariantError(startTime, endTime, repeatInterval);
      if (recurrenceError !== null) {
        throw new ValidationError({ repeatInterval: recurrenceError });
      }

      if (input.completed === true && repeatInterval !== null) {
        if (startTime !== null) {
          startTime = addDaysToTodoTime(startTime, repeatInterval);
        }
        if (endTime !== null) {
          endTime = addDaysToTodoTime(endTime, repeatInterval);
        }
        completed = false;
      }

      const result = this.db
        .prepare(
          `UPDATE todos
           SET title = ?, description = ?, completed = ?, start_time = ?, end_time = ?,
               repeat_interval = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          title,
          description,
          completed ? 1 : 0,
          startTime,
          endTime,
          repeatInterval,
          new Date().toISOString(),
          id,
        );
      if (Number(result.changes) === 0) {
        this.db.exec('ROLLBACK');
        return undefined;
      }
      if (input.tags !== undefined) {
        this.replaceTags(id, input.tags);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }

    return this.get(id);
  }

  delete(id: number): boolean {
    if (!isTodoId(id)) {
      return false;
    }
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db.prepare('DELETE FROM todos WHERE id = ?').run(id);
      if (Number(result.changes) === 0) {
        this.db.exec('ROLLBACK');
        return false;
      }
      this.db.prepare('DELETE FROM todo_tags WHERE todo_id = ?').run(id);
      this.db.exec('COMMIT');
      return true;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private readTags(todoId: number): string[] {
    const rows = this.db
      .prepare('SELECT tag FROM todo_tags WHERE todo_id = ? ORDER BY position ASC')
      .all(todoId);
    return rows.map((row) => String(row.tag)).filter((tag) => !isReservedTag(tag));
  }

  private readAllTags(): Map<number, string[]> {
    const rows = this.db
      .prepare('SELECT todo_id, tag FROM todo_tags ORDER BY todo_id ASC, position ASC')
      .all();
    const tagsByTodoId = new Map<number, string[]>();
    for (const row of rows) {
      const todoId = Number(row.todo_id);
      const list = tagsByTodoId.get(todoId);
      if (list === undefined) {
        tagsByTodoId.set(todoId, [String(row.tag)]);
      } else {
        list.push(String(row.tag));
      }
    }
    return tagsByTodoId;
  }

  private insertTags(todoId: number, tags: readonly string[]): void {
    const statement = this.db.prepare(
      'INSERT INTO todo_tags (todo_id, tag, position) VALUES (?, ?, ?)',
    );
    let position = 0;
    const seen = new Set<string>();
    for (const tag of tags) {
      if (seen.has(tag)) {
        continue;
      }
      seen.add(tag);
      statement.run(todoId, tag, position);
      position++;
    }
  }

  private replaceTags(todoId: number, tags: readonly string[]): void {
    this.db.prepare('DELETE FROM todo_tags WHERE todo_id = ?').run(todoId);
    this.insertTags(todoId, tags);
  }

  private migrateColumns(): void {
    const rows = this.db.prepare('PRAGMA table_info(todos)').all();
    const existing = new Set(rows.map((row) => String(row.name)));
    for (const [name, definition] of TODO_COLUMN_MIGRATIONS) {
      if (!existing.has(name)) {
        this.db.exec(`ALTER TABLE todos ADD COLUMN ${name} ${definition}`);
      }
    }
  }

  private removeReservedStoredTags(): void {
    if (TODO_RESERVED_TAGS.length === 0) {
      return;
    }
    const placeholders = TODO_RESERVED_TAGS.map(() => '?').join(', ');
    this.db
      .prepare(`DELETE FROM todo_tags WHERE tag IN (${placeholders})`)
      .run(...TODO_RESERVED_TAGS);
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.db.close();
  }
}
