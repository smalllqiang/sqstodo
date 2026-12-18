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

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS todos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL CHECK (length(trim(title)) > 0),
    description TEXT NOT NULL DEFAULT '',
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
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

const TAG_LIST_QUERIES: Record<TodoFilter, string> = {
  all: `SELECT * FROM todos
        WHERE EXISTS (SELECT 1 FROM todo_tags WHERE todo_tags.todo_id = todos.id AND todo_tags.tag = ?)
        ORDER BY created_at DESC, id DESC`,
  active: `SELECT * FROM todos
           WHERE completed = 0
             AND EXISTS (SELECT 1 FROM todo_tags WHERE todo_tags.todo_id = todos.id AND todo_tags.tag = ?)
           ORDER BY created_at DESC, id DESC`,
  completed: `SELECT * FROM todos
              WHERE completed = 1
                AND EXISTS (SELECT 1 FROM todo_tags WHERE todo_tags.todo_id = todos.id AND todo_tags.tag = ?)
              ORDER BY created_at DESC, id DESC`,
};

type SqlRow = Record<string, unknown>;

function rowToTodo(row: SqlRow, tags: string[]): Todo {
  return {
    id: Number(row.id),
    title: String(row.title),
    description: String(row.description),
    completed: Number(row.completed) === 1,
    tags: [...tags],
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function isTodoId(id: number): boolean {
  return Number.isSafeInteger(id) && id > 0;
}

export class TodoStore {
  private readonly db: DatabaseSync;
  private closed = false;

  constructor(dbPath = 'data/todos.db') {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(resolve(dbPath)), { recursive: true });
    }

    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec(SCHEMA);
  }

  create(input: CreateTodoInput): Todo {
    const now = new Date().toISOString();
    let id: number;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db
        .prepare(
          `INSERT INTO todos (title, description, completed, created_at, updated_at)
           VALUES (?, ?, 0, ?, ?)`,
        )
        .run(input.title, input.description, now, now);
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
    return row === undefined ? undefined : rowToTodo(row, this.readTags(id));
  }

  list(filter: TodoFilter = 'all', tag?: string): Todo[] {
    const rows =
      tag === undefined
        ? this.db.prepare(LIST_QUERIES[filter]).all()
        : this.db.prepare(TAG_LIST_QUERIES[filter]).all(tag);
    const tagsByTodoId = this.readAllTags();
    return rows.map((row) =>
      rowToTodo(row, tagsByTodoId.get(Number(row.id)) ?? []),
    );
  }

  listTags(): TodoTagCount[] {
    const rows = this.db
      .prepare(
        `SELECT tag, COUNT(*) AS count
         FROM todo_tags
         GROUP BY tag
         ORDER BY count DESC, tag ASC`,
      )
      .all();
    return rows.map((row) => ({
      tag: String(row.tag),
      count: Number(row.count),
    }));
  }

  update(id: number, input: UpdateTodoInput): Todo | undefined {
    if (!isTodoId(id)) {
      return undefined;
    }

    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Update only the supplied fields in one statement. This avoids a
      // read-modify-write race when more than one process shares the database.
      const assignments: string[] = [];
      const values: Array<string | number> = [];
      if (input.title !== undefined) {
        assignments.push('title = ?');
        values.push(input.title);
      }
      if (input.description !== undefined) {
        assignments.push('description = ?');
        values.push(input.description);
      }
      if (input.completed !== undefined) {
        assignments.push('completed = ?');
        values.push(input.completed ? 1 : 0);
      }
      assignments.push('updated_at = ?');
      values.push(new Date().toISOString());
      values.push(id);

      const result = this.db
        .prepare(`UPDATE todos SET ${assignments.join(', ')} WHERE id = ?`)
        .run(...values);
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
    return rows.map((row) => String(row.tag));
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

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.db.close();
  }
}
