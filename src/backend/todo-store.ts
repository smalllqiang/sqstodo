import { Pool, type PoolClient } from 'pg';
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

  CREATE INDEX IF NOT EXISTS idx_todos_completed ON todos (completed);

  CREATE TABLE IF NOT EXISTS todo_tags (
    todo_id BIGINT NOT NULL REFERENCES todos(id) ON DELETE CASCADE,
    tag TEXT NOT NULL CHECK (btrim(tag) <> ''),
    position INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (todo_id, tag)
  );

  CREATE INDEX IF NOT EXISTS idx_todo_tags_tag ON todo_tags (tag);
`;

const LIST_QUERIES: Record<TodoFilter, string> = {
  all: 'SELECT * FROM todos ORDER BY created_at DESC, id DESC',
  active: 'SELECT * FROM todos WHERE completed = FALSE ORDER BY created_at DESC, id DESC',
  completed: 'SELECT * FROM todos WHERE completed = TRUE ORDER BY created_at DESC, id DESC',
};

const TODO_COLUMN_MIGRATIONS: ReadonlyArray<readonly [string, string]> = [
  ['start_time', 'TEXT'],
  ['end_time', 'TEXT'],
  ['repeat_interval', 'INTEGER'],
];

type SqlRow = Record<string, unknown>;

function isCompletedValue(value: unknown): boolean {
  return value === true || value === 't' || value === 'true' || value === 1 || value === '1';
}

function toIsoString(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function readStoredTime(value: unknown): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  const raw = String(value);
  return normalizeTodoTime(raw) ?? raw;
}

function rowToTodo(row: SqlRow, userTags: readonly string[], now: Date): Todo {
  const completed = isCompletedValue(row.completed);
  const startTime = readStoredTime(row.start_time);
  const endTime = readStoredTime(row.end_time);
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
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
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
      [field]: `${label}格式应为 YYYY-MM-DD HH:mm（可带时区，精确到分）`,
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
  /** PostgreSQL connection string; required unless `pool` is provided. */
  connectionString?: string;
  /** Borrowed pool, mainly for tests. A borrowed pool is not ended by `close()`. */
  pool?: Pool;
  /** Clock used to derive time-based system tags; mainly useful for tests. */
  now?: () => Date;
}

export class TodoStore {
  private readonly pool: Pool;
  private readonly ownsPool: boolean;
  private readonly now: () => Date;
  private closed = false;

  private constructor(pool: Pool, ownsPool: boolean, now: () => Date) {
    this.pool = pool;
    this.ownsPool = ownsPool;
    this.now = now;
  }

  /**
   * Connect to PostgreSQL and make sure the schema is ready. The connection
   * must already point at the intended database (and schema, if needed).
   */
  static async open(options: TodoStoreOptions = {}): Promise<TodoStore> {
    const now = options.now ?? (() => new Date());
    const ownsPool = options.pool === undefined;
    let pool = options.pool;

    if (pool === undefined) {
      const connectionString = options.connectionString?.trim();
      if (connectionString === undefined || connectionString === '') {
        throw new Error('打开 TodoStore 需要 PostgreSQL 连接串');
      }
      pool = new Pool({ connectionString });
      pool.on('error', (error) => {
        console.error('[sqstodo] PostgreSQL 连接池错误:', error);
      });
    }

    const store = new TodoStore(pool, ownsPool, now);
    try {
      await store.migrate();
    } catch (error) {
      if (ownsPool) {
        await store.endOwnedPool();
      }
      throw error;
    }
    return store;
  }

  async create(input: CreateTodoInput): Promise<Todo> {
    assertUserManagedTags(input.tags);
    const now = new Date().toISOString();
    const startTime = normalizeStoredTime(input.startTime, 'startTime', '开始时间');
    const endTime = normalizeStoredTime(input.endTime, 'endTime', '结束时间');
    const repeatInterval = normalizeStoredRepeatInterval(input.repeatInterval);
    const recurrenceError = recurrenceInvariantError(startTime, endTime, repeatInterval);
    if (recurrenceError !== null) {
      throw new ValidationError({ repeatInterval: recurrenceError });
    }

    const id = await this.withTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO todos
           (title, description, completed, start_time, end_time, repeat_interval, created_at, updated_at)
         VALUES ($1, $2, FALSE, $3, $4, $5, $6, $6)
         RETURNING id`,
        [input.title, input.description, startTime, endTime, repeatInterval, now],
      );
      const row = result.rows[0] as { id?: unknown } | undefined;
      const insertedId = Number(row?.id);
      if (!Number.isSafeInteger(insertedId) || insertedId <= 0) {
        throw new Error('Todo 创建成功，但数据库没有返回有效的 id');
      }
      await this.insertTags(client, insertedId, input.tags ?? []);
      return insertedId;
    });

    const todo = await this.get(id);
    if (todo === undefined) {
      throw new Error('Todo 创建成功，但无法重新读取');
    }
    return todo;
  }

  async get(id: number): Promise<Todo | undefined> {
    if (!isTodoId(id)) {
      return undefined;
    }
    const result = await this.pool.query('SELECT * FROM todos WHERE id = $1', [id]);
    const row = result.rows[0] as SqlRow | undefined;
    if (row === undefined) {
      return undefined;
    }
    const userTags = await this.readTags(id);
    return rowToTodo(row, userTags, this.now());
  }

  async list(filter: TodoFilter = 'all', tag?: string): Promise<Todo[]> {
    const result = await this.pool.query(LIST_QUERIES[filter]);
    const rows = result.rows as SqlRow[];
    const tagsByTodoId = await this.readAllTags();
    const now = this.now();
    const todos = rows.map((row) =>
      rowToTodo(row, tagsByTodoId.get(Number(row.id)) ?? [], now),
    );
    if (tag === undefined) {
      return todos;
    }
    return todos.filter((todo) => todo.tags.includes(tag));
  }

  async listTags(): Promise<TodoTagCount[]> {
    const result = await this.pool.query('SELECT * FROM todos');
    const rows = result.rows as SqlRow[];
    const tagsByTodoId = await this.readAllTags();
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

  async update(id: number, input: UpdateTodoInput): Promise<Todo | undefined> {
    if (!isTodoId(id)) {
      return undefined;
    }
    assertUserManagedTags(input.tags);

    const updated = await this.withTransaction(async (client) => {
      // Locking the row makes the read-modify-write (including the recurrence
      // shift) safe when multiple processes or requests update the same todo.
      const currentResult = await client.query(
        'SELECT * FROM todos WHERE id = $1 FOR UPDATE',
        [id],
      );
      const currentRow = currentResult.rows[0] as SqlRow | undefined;
      if (currentRow === undefined) {
        return false;
      }

      const title = input.title !== undefined ? input.title : String(currentRow.title);
      const description =
        input.description !== undefined ? input.description : String(currentRow.description);
      let completed =
        input.completed !== undefined ? input.completed : isCompletedValue(currentRow.completed);
      let startTime =
        input.startTime !== undefined
          ? normalizeStoredTime(input.startTime, 'startTime', '开始时间')
          : readStoredTime(currentRow.start_time);
      let endTime =
        input.endTime !== undefined
          ? normalizeStoredTime(input.endTime, 'endTime', '结束时间')
          : readStoredTime(currentRow.end_time);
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

      const result = await client.query(
        `UPDATE todos
         SET title = $1, description = $2, completed = $3, start_time = $4, end_time = $5,
             repeat_interval = $6, updated_at = $7
         WHERE id = $8`,
        [
          title,
          description,
          completed,
          startTime,
          endTime,
          repeatInterval,
          new Date().toISOString(),
          id,
        ],
      );
      if ((result.rowCount ?? 0) === 0) {
        return false;
      }
      if (input.tags !== undefined) {
        await this.replaceTags(client, id, input.tags);
      }
      return true;
    });

    if (!updated) {
      return undefined;
    }
    return this.get(id);
  }

  async delete(id: number): Promise<boolean> {
    if (!isTodoId(id)) {
      return false;
    }
    return this.withTransaction(async (client) => {
      const result = await client.query('DELETE FROM todos WHERE id = $1 RETURNING id', [id]);
      if ((result.rowCount ?? 0) === 0) {
        return false;
      }
      // The schema uses ON DELETE CASCADE; deleting explicitly also keeps older
      // tables without the constraint consistent.
      await client.query('DELETE FROM todo_tags WHERE todo_id = $1', [id]);
      return true;
    });
  }

  /** Used by the readiness probe to verify the database connection is usable. */
  async ping(): Promise<void> {
    await this.pool.query('SELECT 1');
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    if (this.ownsPool) {
      await this.pool.end();
    }
  }

  private async endOwnedPool(): Promise<void> {
    try {
      await this.pool.end();
    } catch {
      // The connection itself may already be broken.
    }
  }

  private async withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failures; the original error is more useful.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  private async readTags(todoId: number): Promise<string[]> {
    const result = await this.pool.query(
      'SELECT tag FROM todo_tags WHERE todo_id = $1 ORDER BY position ASC',
      [todoId],
    );
    return (result.rows as SqlRow[])
      .map((row) => String(row.tag))
      .filter((tag) => !isReservedTag(tag));
  }

  private async readAllTags(): Promise<Map<number, string[]>> {
    const result = await this.pool.query(
      'SELECT todo_id, tag FROM todo_tags ORDER BY todo_id ASC, position ASC',
    );
    const tagsByTodoId = new Map<number, string[]>();
    for (const row of result.rows as SqlRow[]) {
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

  private async insertTags(
    client: PoolClient,
    todoId: number,
    tags: readonly string[],
  ): Promise<void> {
    let position = 0;
    const seen = new Set<string>();
    for (const tag of tags) {
      if (seen.has(tag)) {
        continue;
      }
      seen.add(tag);
      await client.query(
        'INSERT INTO todo_tags (todo_id, tag, position) VALUES ($1, $2, $3)',
        [todoId, tag, position],
      );
      position++;
    }
  }

  private async replaceTags(
    client: PoolClient,
    todoId: number,
    tags: readonly string[],
  ): Promise<void> {
    await client.query('DELETE FROM todo_tags WHERE todo_id = $1', [todoId]);
    await this.insertTags(client, todoId, tags);
  }

  private async migrate(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Serialize schema changes for the same schema. Concurrent test schemas
      // get their own lock, so they do not block each other.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext('sqstodo_schema:' || current_schema()))",
      );
      await client.query(SCHEMA);
      for (const [name, definition] of TODO_COLUMN_MIGRATIONS) {
        await client.query(`ALTER TABLE todos ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
      }
      await this.migrateStoredTimes(client);
      await client.query('DELETE FROM todo_tags WHERE tag = ANY($1::text[])', [
        [...TODO_RESERVED_TAGS],
      ]);
      await client.query('COMMIT');
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failures; the original error is more useful.
      }
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Rewrite legacy timezone-naive schedule times as UTC instants. Naive values
   * were written in the server local timezone, which is also how
   * `normalizeTodoTime` interprets them.
   */
  private async migrateStoredTimes(client: PoolClient): Promise<void> {
    const result = await client.query(
      'SELECT id, start_time, end_time FROM todos WHERE start_time IS NOT NULL OR end_time IS NOT NULL',
    );
    for (const row of result.rows as SqlRow[]) {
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
  }
}
