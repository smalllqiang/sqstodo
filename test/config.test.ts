import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  ConfigError,
  DEFAULT_API_URL,
  DEFAULT_DATABASE_URL,
  DEFAULT_HOST,
  DEFAULT_PORT,
  readApiBaseUrl,
  readApiToken,
  readServerConfig,
  redactDatabaseUrl,
} from '../src/config.js';
import { TEST_API_TOKEN } from './helpers/test-api-token.js';

test('readServerConfig uses defaults and accepts overrides', () => {
  assert.deepEqual(readServerConfig({ TODO_API_TOKEN: TEST_API_TOKEN }), {
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    databaseUrl: DEFAULT_DATABASE_URL,
    apiToken: TEST_API_TOKEN,
  });

  assert.deepEqual(
    readServerConfig({
      TODO_HOST: ' 0.0.0.0 ',
      TODO_PORT: ' 8080 ',
      TODO_DATABASE_URL: ' postgres://user:secret@db.example:5432/todos ',
      TODO_API_TOKEN: ` ${TEST_API_TOKEN} `,
    }),
    {
      host: '0.0.0.0',
      port: 8080,
      databaseUrl: 'postgres://user:secret@db.example:5432/todos',
      apiToken: TEST_API_TOKEN,
    },
  );

  assert.equal(
    readServerConfig({ TODO_API_TOKEN: TEST_API_TOKEN, TODO_PORT: '0' }).port,
    0,
  );
  assert.equal(
    readServerConfig({ TODO_API_TOKEN: TEST_API_TOKEN, TODO_HOST: '   ' }).host,
    DEFAULT_HOST,
  );
  assert.equal(
    readServerConfig({ TODO_API_TOKEN: TEST_API_TOKEN, TODO_DATABASE_URL: '   ' }).databaseUrl,
    DEFAULT_DATABASE_URL,
  );
  assert.equal(
    readServerConfig({
      TODO_API_TOKEN: TEST_API_TOKEN,
      TODO_DATABASE_URL: 'postgresql://user@localhost/todos',
    }).databaseUrl,
    'postgresql://user@localhost/todos',
  );
});

test('readServerConfig rejects invalid ports', () => {
  for (const port of ['abc', '-1', '65536', '12.5', '3000x']) {
    assert.throws(
      () => readServerConfig({ TODO_API_TOKEN: TEST_API_TOKEN, TODO_PORT: port }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /TODO_PORT/);
        return true;
      },
    );
  }
});

test('readServerConfig rejects invalid PostgreSQL URLs', () => {
  for (const url of [
    'not-a-url',
    'http://127.0.0.1:5432/todos',
    'sqlite:///tmp/todos.db',
    'postgres://',
  ]) {
    assert.throws(
      () => readServerConfig({ TODO_API_TOKEN: TEST_API_TOKEN, TODO_DATABASE_URL: url }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /TODO_DATABASE_URL/);
        return true;
      },
    );
  }
});

test('readServerConfig requires a valid API token', () => {
  const invalidEnvs: NodeJS.ProcessEnv[] = [
    {},
    { TODO_API_TOKEN: '' },
    { TODO_API_TOKEN: 'short' },
    { TODO_API_TOKEN: 'x'.repeat(31) },
    { TODO_API_TOKEN: `${TEST_API_TOKEN} with-space` },
    { TODO_API_TOKEN: `${TEST_API_TOKEN}中文` },
  ];
  for (const env of invalidEnvs) {
    assert.throws(
      () => readServerConfig(env),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /TODO_API_TOKEN/);
        return true;
      },
      JSON.stringify(env),
    );
  }
});

test('readServerConfig supports a database URL file and rejects conflicting sources', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sqstodo-database-'));
  const urlFile = join(directory, 'database_url');
  try {
    writeFileSync(urlFile, 'postgresql://user:secret@db.example:5432/todos\n');
    assert.equal(
      readServerConfig({
        TODO_API_TOKEN: TEST_API_TOKEN,
        TODO_DATABASE_URL_FILE: urlFile,
      }).databaseUrl,
      'postgresql://user:secret@db.example:5432/todos',
    );

    assert.throws(
      () =>
        readServerConfig({
          TODO_API_TOKEN: TEST_API_TOKEN,
          TODO_DATABASE_URL: 'postgres://user@localhost/todos',
          TODO_DATABASE_URL_FILE: urlFile,
        }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /只能设置一个/);
        return true;
      },
    );

    writeFileSync(urlFile, 'not-a-url\n');
    assert.throws(
      () =>
        readServerConfig({
          TODO_API_TOKEN: TEST_API_TOKEN,
          TODO_DATABASE_URL_FILE: urlFile,
        }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /TODO_DATABASE_URL_FILE/);
        return true;
      },
    );

    assert.throws(
      () =>
        readServerConfig({
          TODO_API_TOKEN: TEST_API_TOKEN,
          TODO_DATABASE_URL_FILE: join(directory, 'missing'),
        }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /无法读取 TODO_DATABASE_URL_FILE/);
        return true;
      },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('readApiToken supports a token file and rejects conflicting or invalid sources', () => {
  const directory = mkdtempSync(join(tmpdir(), 'sqstodo-token-'));
  const tokenFile = join(directory, 'token');
  try {
    writeFileSync(tokenFile, `${TEST_API_TOKEN}\n`);
    assert.equal(readApiToken({ TODO_API_TOKEN_FILE: tokenFile }), TEST_API_TOKEN);
    assert.equal(readApiToken({ TODO_API_TOKEN: ` ${TEST_API_TOKEN} ` }), TEST_API_TOKEN);

    assert.throws(
      () =>
        readApiToken({
          TODO_API_TOKEN: TEST_API_TOKEN,
          TODO_API_TOKEN_FILE: tokenFile,
        }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /只能设置一个/);
        return true;
      },
    );

    writeFileSync(tokenFile, 'too-short\n');
    assert.throws(
      () => readApiToken({ TODO_API_TOKEN_FILE: tokenFile }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /TODO_API_TOKEN_FILE/);
        return true;
      },
    );

    assert.throws(
      () => readApiToken({ TODO_API_TOKEN_FILE: join(directory, 'missing') }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /无法读取 TODO_API_TOKEN_FILE/);
        return true;
      },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('redactDatabaseUrl hides the password but keeps the rest', () => {
  assert.equal(
    redactDatabaseUrl('postgres://sqstodo:secret@127.0.0.1:55432/sqstodo'),
    'postgres://sqstodo:***@127.0.0.1:55432/sqstodo',
  );
  assert.equal(
    redactDatabaseUrl('postgres://sqstodo@127.0.0.1:55432/sqstodo'),
    'postgres://sqstodo@127.0.0.1:55432/sqstodo',
  );
});

test('readApiBaseUrl uses the default, strips trailing slashes, and validates URLs', () => {
  assert.equal(readApiBaseUrl({}), DEFAULT_API_URL);
  assert.equal(readApiBaseUrl({ TODO_API_URL: '  ' }), DEFAULT_API_URL);
  assert.equal(
    readApiBaseUrl({ TODO_API_URL: 'http://127.0.0.1:3001///' }),
    'http://127.0.0.1:3001',
  );
  assert.equal(
    readApiBaseUrl({ TODO_API_URL: 'https://example.test/todo/' }),
    'https://example.test/todo',
  );

  for (const url of [
    'not-a-url',
    'ftp://127.0.0.1:3000',
    'http://127.0.0.1:3000?x=1',
    'http://127.0.0.1:3000/#fragment',
    'http://127.0.0.1:3000/?',
    'http://127.0.0.1:3000/#',
  ]) {
    assert.throws(
      () => readApiBaseUrl({ TODO_API_URL: url }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /TODO_API_URL/);
        return true;
      },
    );
  }
});
