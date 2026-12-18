import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  CreateTodoInput,
  Todo,
  TodoFilter,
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
`;

const LIST_QUERIES: Record<TodoFilter, string> = {
  all: 'SELECT * FROM todos ORDER BY created_at DESC, id DESC',
  active: 'SELECT * FROM todos WHERE completed = 0 ORDER BY created_at DESC, id DESC',
  completed: 'SELECT * FROM todos WHERE completed = 1 ORDER BY created_at DESC, id DESC',
};

type SqlRow = Record<string, unknown>;

function rowToTodo(row: SqlRow): Todo {
  return {
    id: Number(row.id),
    title: String(row.title),
    description: String(row.description),
    completed: Number(row.completed) === 1,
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
    if (dbPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec(SCHEMA);
  }

  create(input: CreateTodoInput): Todo {
    const now = new Date().toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO todos (title, description, completed, created_at, updated_at)
         VALUES (?, ?, 0, ?, ?)`,
      )
      .run(input.title, input.description, now, now);

    const todo = this.get(Number(result.lastInsertRowid));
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
    return row === undefined ? undefined : rowToTodo(row);
  }

  list(filter: TodoFilter = 'all'): Todo[] {
    const rows = this.db.prepare(LIST_QUERIES[filter]).all();
    return rows.map(rowToTodo);
  }

  update(id: number, input: UpdateTodoInput): Todo | undefined {
    if (!isTodoId(id)) {
      return undefined;
    }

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
      return undefined;
    }

    return this.get(id);
  }

  delete(id: number): boolean {
    if (!isTodoId(id)) {
      return false;
    }
    const result = this.db.prepare('DELETE FROM todos WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.db.close();
  }
}
