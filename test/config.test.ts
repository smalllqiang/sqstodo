import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ConfigError,
  DEFAULT_API_URL,
  DEFAULT_DATABASE_URL,
  DEFAULT_HOST,
  DEFAULT_PORT,
  readApiBaseUrl,
  readServerConfig,
  redactDatabaseUrl,
} from '../src/config.js';

test('readServerConfig uses defaults and accepts overrides', () => {
  assert.deepEqual(readServerConfig({}), {
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    databaseUrl: DEFAULT_DATABASE_URL,
  });

  assert.deepEqual(
    readServerConfig({
      TODO_HOST: ' 0.0.0.0 ',
      TODO_PORT: ' 8080 ',
      TODO_DATABASE_URL: ' postgres://user:secret@db.example:5432/todos ',
    }),
    {
      host: '0.0.0.0',
      port: 8080,
      databaseUrl: 'postgres://user:secret@db.example:5432/todos',
    },
  );

  assert.equal(readServerConfig({ TODO_PORT: '0' }).port, 0);
  assert.equal(readServerConfig({ TODO_HOST: '   ' }).host, DEFAULT_HOST);
  assert.equal(readServerConfig({ TODO_DATABASE_URL: '   ' }).databaseUrl, DEFAULT_DATABASE_URL);
  assert.equal(
    readServerConfig({ TODO_DATABASE_URL: 'postgresql://user@localhost/todos' }).databaseUrl,
    'postgresql://user@localhost/todos',
  );
});

test('readServerConfig rejects invalid ports', () => {
  for (const port of ['abc', '-1', '65536', '12.5', '3000x']) {
    assert.throws(
      () => readServerConfig({ TODO_PORT: port }),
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
      () => readServerConfig({ TODO_DATABASE_URL: url }),
      (error: unknown) => {
        assert.ok(error instanceof ConfigError);
        assert.match(error.message, /TODO_DATABASE_URL/);
        return true;
      },
    );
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
