import type { Pool, PoolClient } from 'pg';

export interface Migration {
  /** Positive integer, applied in ascending order. */
  readonly version: number;
  readonly name: string;
  up(client: PoolClient): Promise<void>;
}

export interface AppliedMigration {
  version: number;
  name: string;
  appliedAt: string;
}

export interface MigrationStatusEntry {
  version: number;
  name: string;
  /** ISO 8601 timestamp, or null when the migration has not been applied. */
  appliedAt: string | null;
}

const SCHEMA_MIGRATIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
`;

const SELECT_APPLIED =
  'SELECT version, name, applied_at FROM schema_migrations ORDER BY version';

function toIsoString(value: unknown): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function validateAndSort(migrations: readonly Migration[]): Migration[] {
  const ordered = [...migrations].sort((left, right) => left.version - right.version);
  const seen = new Set<number>();
  for (const migration of ordered) {
    if (!Number.isSafeInteger(migration.version) || migration.version <= 0) {
      throw new Error(`迁移版本号必须是正整数：${migration.version}`);
    }
    if (migration.name.trim() === '') {
      throw new Error(`迁移 ${migration.version} 缺少名称`);
    }
    if (seen.has(migration.version)) {
      throw new Error(`迁移版本号重复：${migration.version}`);
    }
    seen.add(migration.version);
  }
  return ordered;
}

async function readApplied(client: PoolClient): Promise<AppliedMigration[]> {
  const result = await client.query(SELECT_APPLIED);
  return (result.rows as Array<{ version: unknown; name: unknown; applied_at: unknown }>).map(
    (row) => ({
      version: Number(row.version),
      name: String(row.name),
      appliedAt: toIsoString(row.applied_at),
    }),
  );
}

async function migrationTableExists(client: PoolClient): Promise<boolean> {
  const result = await client.query("SELECT to_regclass('schema_migrations') IS NOT NULL AS present");
  const row = result.rows[0] as { present?: unknown } | undefined;
  return row?.present === true;
}

/**
 * Apply pending migrations in ascending version order. All pending migrations
 * run in one transaction guarded by a schema-scoped advisory lock, so
 * concurrent processes cannot apply the same version twice and a failure
 * leaves neither schema changes nor version records behind.
 *
 * Returns the migrations applied by this call; already applied migrations are
 * skipped. An applied version whose name differs from the code is an error.
 */
export async function runMigrations(
  pool: Pool,
  migrations: readonly Migration[],
): Promise<AppliedMigration[]> {
  const ordered = validateAndSort(migrations);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize migrations for the same schema. Concurrent test schemas get
    // their own lock, so they do not block each other.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('sqstodo_schema:' || current_schema()))",
    );
    await client.query(SCHEMA_MIGRATIONS_TABLE);
    const applied = await readApplied(client);
    const appliedByVersion = new Map(applied.map((entry) => [entry.version, entry]));
    const newlyApplied: AppliedMigration[] = [];

    for (const migration of ordered) {
      const existing = appliedByVersion.get(migration.version);
      if (existing !== undefined) {
        if (existing.name !== migration.name) {
          throw new Error(
            `迁移 ${migration.version} 的名称不一致：数据库记录为「${existing.name}」，代码中为「${migration.name}」`,
          );
        }
        continue;
      }

      await migration.up(client);
      const inserted = await client.query(
        'INSERT INTO schema_migrations (version, name) VALUES ($1, $2) RETURNING applied_at',
        [migration.version, migration.name],
      );
      const row = inserted.rows[0] as { applied_at?: unknown } | undefined;
      newlyApplied.push({
        version: migration.version,
        name: migration.name,
        appliedAt: toIsoString(row?.applied_at),
      });
    }

    await client.query('COMMIT');
    return newlyApplied;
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
 * Report the status of every known migration without changing the database.
 * A database without a schema_migrations table simply has all migrations
 * pending.
 */
export async function getMigrationStatus(
  pool: Pool,
  migrations: readonly Migration[],
): Promise<MigrationStatusEntry[]> {
  const ordered = validateAndSort(migrations);
  const client = await pool.connect();
  try {
    if (!(await migrationTableExists(client))) {
      return ordered.map((migration) => ({
        version: migration.version,
        name: migration.name,
        appliedAt: null,
      }));
    }
    const applied = await readApplied(client);
    const appliedByVersion = new Map(applied.map((entry) => [entry.version, entry]));
    return ordered.map((migration) => {
      const existing = appliedByVersion.get(migration.version);
      return {
        version: migration.version,
        name: migration.name,
        appliedAt: existing?.appliedAt ?? null,
      };
    });
  } finally {
    client.release();
  }
}
