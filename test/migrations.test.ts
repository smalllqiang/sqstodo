import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pool } from 'pg';
import { MIGRATIONS } from '../src/backend/migrations/index.js';
import {
  getMigrationStatus,
  runMigrations,
  type Migration,
} from '../src/backend/migrator.js';
import { TodoStore } from '../src/backend/todo-store.js';
import { createTestDatabase } from './helpers/test-database.js';

async function withPool(run: (pool: Pool) => Promise<void>): Promise<void> {
  const db = await createTestDatabase();
  const pool = new Pool({ connectionString: db.url });
  try {
    await run(pool);
  } finally {
    await pool.end();
    await db.drop();
  }
}

test('pending migrations run in version order and only once', async () => {
  await withPool(async (pool) => {
    const calls: number[] = [];
    const migrations: Migration[] = [
      {
        version: 2,
        name: 'insert second row',
        async up(client) {
          calls.push(2);
          await client.query('INSERT INTO migration_probe (value) VALUES (2)');
        },
      },
      {
        version: 1,
        name: 'create probe and insert first row',
        async up(client) {
          calls.push(1);
          await client.query('CREATE TABLE migration_probe (value INTEGER NOT NULL)');
          await client.query('INSERT INTO migration_probe (value) VALUES (1)');
        },
      },
    ];

    const firstRun = await runMigrations(pool, migrations);
    assert.deepEqual(
      firstRun.map((migration) => migration.version),
      [1, 2],
    );
    assert.deepEqual(calls, [1, 2]);

    const secondRun = await runMigrations(pool, migrations);
    assert.deepEqual(secondRun, []);
    assert.deepEqual(calls, [1, 2]);

    const probe = await pool.query('SELECT value FROM migration_probe ORDER BY value');
    assert.deepEqual(
      (probe.rows as Array<{ value: number }>).map((row) => row.value),
      [1, 2],
    );

    const status = await getMigrationStatus(pool, migrations);
    assert.deepEqual(
      status.map((entry) => [entry.version, entry.name, entry.appliedAt !== null]),
      [
        [1, 'create probe and insert first row', true],
        [2, 'insert second row', true],
      ],
    );
    assert.ok(status.every((entry) => entry.appliedAt !== null));
  });
});

test('a database without a version table reports all migrations as pending', async () => {
  await withPool(async (pool) => {
    const status = await getMigrationStatus(pool, MIGRATIONS);
    assert.deepEqual(
      status.map((entry) => entry.version),
      MIGRATIONS.map((migration) => migration.version),
    );
    assert.ok(status.every((entry) => entry.appliedAt === null));

    const table = await pool.query("SELECT to_regclass('schema_migrations') AS name");
    assert.deepEqual(table.rows[0], { name: null });
  });
});

test('opening TodoStore applies and records every known migration', async () => {
  const db = await createTestDatabase();
  const pool = new Pool({ connectionString: db.url });
  try {
    const before = await getMigrationStatus(pool, MIGRATIONS);
    assert.ok(before.every((entry) => entry.appliedAt === null));

    const store = await TodoStore.open({ connectionString: db.url });
    try {
      const todo = await store.create({ title: '迁移后可用', description: '' });
      assert.equal(todo.title, '迁移后可用');
    } finally {
      await store.close();
    }

    const after = await getMigrationStatus(pool, MIGRATIONS);
    assert.ok(after.every((entry) => entry.appliedAt !== null));
    const recorded = await pool.query('SELECT version, name FROM schema_migrations ORDER BY version');
    assert.deepEqual(
      recorded.rows,
      MIGRATIONS.map((migration) => ({ version: migration.version, name: migration.name })),
    );
  } finally {
    await pool.end();
    await db.drop();
  }
});

test('a failing migration rolls back every pending migration and records nothing', async () => {
  await withPool(async (pool) => {
    const migrations: Migration[] = [
      {
        version: 1,
        name: 'create probe',
        async up(client) {
          await client.query('CREATE TABLE migration_probe (value INTEGER NOT NULL)');
          await client.query('INSERT INTO migration_probe (value) VALUES (1)');
        },
      },
      {
        version: 2,
        name: 'fail after writing',
        async up(client) {
          await client.query('INSERT INTO migration_probe (value) VALUES (2)');
          throw new Error('migration boom');
        },
      },
    ];

    await assert.rejects(runMigrations(pool, migrations), /migration boom/);

    const tables = await pool.query(
      "SELECT to_regclass('migration_probe') AS probe, to_regclass('schema_migrations') AS versions",
    );
    assert.deepEqual(tables.rows[0], { probe: null, versions: null });
  });
});

test('concurrent migration runs apply each migration exactly once', async () => {
  const db = await createTestDatabase();
  const firstPool = new Pool({ connectionString: db.url });
  const secondPool = new Pool({ connectionString: db.url });
  try {
    const migrations: Migration[] = [
      {
        version: 1,
        name: 'slow probe migration',
        async up(client) {
          await client.query('CREATE TABLE migration_probe (value INTEGER NOT NULL)');
          await client.query('SELECT pg_sleep(0.2)');
          await client.query('INSERT INTO migration_probe (value) VALUES (1)');
        },
      },
    ];

    const results = await Promise.all([
      runMigrations(firstPool, migrations),
      runMigrations(secondPool, migrations),
    ]);
    assert.deepEqual(
      results.map((applied) => applied.length).sort(),
      [0, 1],
    );

    const count = await firstPool.query('SELECT count(*)::int AS count FROM migration_probe');
    assert.deepEqual(count.rows[0], { count: 1 });
  } finally {
    await firstPool.end();
    await secondPool.end();
    await db.drop();
  }
});

test('an applied migration whose name changed is rejected', async () => {
  await withPool(async (pool) => {
    await runMigrations(pool, [
      {
        version: 1,
        name: 'original name',
        async up(client) {
          await client.query('CREATE TABLE migration_probe (value INTEGER NOT NULL)');
        },
      },
    ]);

    await assert.rejects(
      runMigrations(pool, [
        {
          version: 1,
          name: 'renamed',
          async up(client) {
            await client.query('CREATE TABLE migration_probe (value INTEGER NOT NULL)');
          },
        },
      ]),
      /迁移 1 的名称不一致/,
    );
  });
});

test('duplicate migration versions are rejected before touching the database', async () => {
  await withPool(async (pool) => {
    const migrations: Migration[] = [
      {
        version: 1,
        name: 'first',
        async up(client) {
          await client.query('CREATE TABLE migration_probe (value INTEGER NOT NULL)');
        },
      },
      {
        version: 1,
        name: 'second',
        async up() {},
      },
    ];

    await assert.rejects(runMigrations(pool, migrations), /迁移版本号重复：1/);
    const table = await pool.query("SELECT to_regclass('schema_migrations') AS name");
    assert.deepEqual(table.rows[0], { name: null });
  });
});
