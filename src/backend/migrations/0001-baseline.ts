import type { Migration } from '../migrator.js';

const BASELINE_SQL = `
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

// Databases created by older versions may already have a todos table without
// these columns; CREATE TABLE IF NOT EXISTS does not add missing columns.
const BASELINE_COLUMN_MIGRATIONS: ReadonlyArray<readonly [string, string]> = [
  ['start_time', 'TEXT'],
  ['end_time', 'TEXT'],
  ['repeat_interval', 'INTEGER'],
];

export const baselineMigration: Migration = {
  version: 1,
  name: 'baseline',
  async up(client) {
    await client.query(BASELINE_SQL);
    for (const [name, definition] of BASELINE_COLUMN_MIGRATIONS) {
      await client.query(`ALTER TABLE todos ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
    }
  },
};
