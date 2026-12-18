import { randomBytes } from 'node:crypto';
import { Client } from 'pg';
import { DEFAULT_DATABASE_URL } from '../../src/config.js';

const baseDatabaseUrl = process.env.TODO_TEST_DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;

let nextSchemaId = 0;

export interface TestDatabase {
  /** Connection string whose `search_path` points at this test's schema. */
  url: string;
  schema: string;
  drop(): Promise<void>;
}

async function withAdminClient<T>(work: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: baseDatabaseUrl });
  try {
    await client.connect();
  } catch (error) {
    await client.end().catch(() => {});
    throw new Error(
      '无法连接测试 PostgreSQL；请先在项目目录执行 `npm run db:up` 启动 docker compose 中的 postgres 容器',
      { cause: error },
    );
  }
  try {
    return await work(client);
  } finally {
    await client.end().catch(() => {});
  }
}

/**
 * Create an isolated PostgreSQL schema for one test. Tests run in parallel
 * files, so each one gets its own schema and drops it afterwards.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
  const schema = `sqstodo_test_${process.pid}_${nextSchemaId++}_${randomBytes(4).toString('hex')}`;
  await withAdminClient(async (client) => {
    await client.query(`CREATE SCHEMA "${schema}"`);
  });

  const url = new URL(baseDatabaseUrl);
  url.searchParams.set('options', `-c search_path=${schema}`);

  return {
    url: url.toString(),
    schema,
    async drop(): Promise<void> {
      await withAdminClient(async (client) => {
        await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      });
    },
  };
}
