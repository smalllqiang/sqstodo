import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { afterEach, beforeEach, test } from 'node:test';
import { startTodoServer, type StartedTodoServer } from '../src/backend/start.js';
import {
  ApiRequestError,
  TodoApiClient,
} from '../src/tui/api-client.js';
import { createTestDatabase, type TestDatabase } from './helpers/test-database.js';
import { TEST_API_TOKEN } from './helpers/test-api-token.js';

let started: StartedTodoServer | undefined;
let testDatabase: TestDatabase | undefined;

function server(): StartedTodoServer {
  if (started === undefined) {
    throw new Error('测试后端尚未启动');
  }
  return started;
}

beforeEach(async () => {
  testDatabase = await createTestDatabase();
  started = await startTodoServer({
    apiToken: TEST_API_TOKEN,
    host: '127.0.0.1',
    port: 0,
    databaseUrl: testDatabase.url,
  });
});

afterEach(async () => {
  await started?.close();
  started = undefined;
  await testDatabase?.drop();
  testDatabase = undefined;
});

test('TodoApiClient creates, lists, updates and deletes todos through the HTTP API', async () => {
  const client = new TodoApiClient(indexUrl(server()), { apiToken: TEST_API_TOKEN });

  assert.deepEqual(await client.list(), []);

  const first = await client.create({
    title: '第一项',
    description: '描述',
    tags: ['工作', '紧急'],
  });
  const second = await client.create({
    title: '第二项',
    description: '',
    tags: ['工作'],
  });
  assert.equal(first.completed, false);
  assert.deepEqual(first.tags, ['工作', '紧急', '未完成的']);
  assert.deepEqual(
    (await client.list()).map((todo) => todo.id),
    [second.id, first.id],
  );
  assert.deepEqual(
    (await client.list('all')).map((todo) => todo.id),
    [second.id, first.id],
  );

  const completed = await client.update(first.id, { completed: true });
  assert.equal(completed.completed, true);
  assert.deepEqual(
    (await client.list('completed')).map((todo) => todo.id),
    [first.id],
  );
  assert.deepEqual(
    (await client.list('active')).map((todo) => todo.id),
    [second.id],
  );
  assert.deepEqual(
    (await client.list('all', '紧急')).map((todo) => todo.id),
    [first.id],
  );

  await client.delete(first.id);
  assert.deepEqual(
    (await client.list()).map((todo) => todo.id),
    [second.id],
  );

  await assert.rejects(
    () => client.update(first.id, { completed: false }),
    (error: unknown) => {
      assert.ok(error instanceof ApiRequestError);
      assert.equal(error.status, 404);
      assert.equal(error.code, 'NOT_FOUND');
      assert.match(error.message, /不存在/);
      return true;
    },
  );

  await assert.rejects(
    () => client.create({ title: '   ', description: '' }),
    (error: unknown) => {
      assert.ok(error instanceof ApiRequestError);
      assert.equal(error.status, 400);
      assert.equal(error.code, 'VALIDATION_ERROR');
      assert.match(error.message, /标题不能为空/);
      return true;
    },
  );
});

test('TodoApiClient sends the bearer token and reports authorization failures', async () => {
  const client = new TodoApiClient(server().url, { apiToken: TEST_API_TOKEN });
  assert.deepEqual(await client.list(), []);

  assert.throws(
    () => new TodoApiClient(server().url, { apiToken: 'short' }),
    /API token/,
  );

  const wrongTokenClient = new TodoApiClient(server().url, {
    apiToken: `wrong-token-${'x'.repeat(32)}`,
  });
  await assert.rejects(
    () => wrongTokenClient.list(),
    (error: unknown) => {
      assert.ok(error instanceof ApiRequestError);
      assert.equal(error.status, 401);
      assert.equal(error.code, 'UNAUTHORIZED');
      assert.match(error.message, /Bearer token/);
      return true;
    },
  );
});

test('TodoApiClient reports a network error with status 0 when the backend is unreachable', async () => {
  const temporary = await startTodoServer({
    apiToken: TEST_API_TOKEN,
    host: '127.0.0.1',
    port: 0,
    databaseUrl: testDatabase!.url,
  });
  const unreachableBaseUrl = temporary.url;
  await temporary.close();

  const client = new TodoApiClient(unreachableBaseUrl, { apiToken: TEST_API_TOKEN });
  await assert.rejects(
    () => client.list(),
    (error: unknown) => {
      assert.ok(error instanceof ApiRequestError);
      assert.equal(error.status, 0);
      assert.equal(error.code, 'NETWORK_ERROR');
      assert.match(error.message, /无法连接后端/);
      return true;
    },
  );
});

test('TodoApiClient times out when the backend never responds', async () => {
  const hangingServer = createServer(() => {
    // Intentionally never respond.
  });
  await new Promise<void>((resolve) => {
    hangingServer.listen(0, '127.0.0.1', resolve);
  });
  const address = hangingServer.address();
  if (address === null || typeof address === 'string') {
    throw new Error('无法确定测试服务器端口');
  }

  const client = new TodoApiClient(`http://127.0.0.1:${address.port}`, {
    apiToken: TEST_API_TOKEN,
    timeoutMs: 50,
  });
  try {
    await assert.rejects(
      () => client.list(),
      (error: unknown) => {
        assert.ok(error instanceof ApiRequestError);
        assert.equal(error.status, 0);
        assert.equal(error.code, 'TIMEOUT');
        assert.match(error.message, /超时/);
        return true;
      },
    );
  } finally {
    hangingServer.closeAllConnections();
    await new Promise<void>((resolve) => {
      hangingServer.close(() => resolve());
    });
  }
});

function indexUrl(serverInstance: StartedTodoServer): string {
  return `${serverInstance.url}/`;
}
