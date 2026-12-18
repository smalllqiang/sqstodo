import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ConfigError,
  DEFAULT_API_URL,
  DEFAULT_DB_PATH,
  DEFAULT_HOST,
  DEFAULT_PORT,
  readApiBaseUrl,
  readServerConfig,
} from '../src/config.js';

test('readServerConfig uses defaults and accepts overrides', () => {
  assert.deepEqual(readServerConfig({}), {
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    dbPath: DEFAULT_DB_PATH,
  });

  assert.deepEqual(
    readServerConfig({
      TODO_HOST: ' 0.0.0.0 ',
      TODO_PORT: ' 8080 ',
      TODO_DB_PATH: ' /tmp/custom.db ',
    }),
    {
      host: '0.0.0.0',
      port: 8080,
      dbPath: '/tmp/custom.db',
    },
  );

  assert.equal(readServerConfig({ TODO_PORT: '0' }).port, 0);
  assert.equal(readServerConfig({ TODO_HOST: '   ' }).host, DEFAULT_HOST);
  assert.equal(readServerConfig({ TODO_DB_PATH: '   ' }).dbPath, DEFAULT_DB_PATH);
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
