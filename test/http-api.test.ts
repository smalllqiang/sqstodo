import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { MAX_BODY_BYTES } from '../src/backend/http-server.js';
import { startTodoServer, type StartedTodoServer } from '../src/backend/start.js';
import {
  TODO_DESCRIPTION_MAX_LENGTH,
  TODO_MAX_TAGS,
  TODO_TAG_MAX_LENGTH,
  TODO_TITLE_MAX_LENGTH,
  type Todo,
} from '../src/domain/todo.js';

interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, string>;
  };
}

let started: StartedTodoServer | undefined;
let baseUrl = '';
let serverErrors: unknown[] = [];

beforeEach(async () => {
  serverErrors = [];
  started = await startTodoServer({
    host: '127.0.0.1',
    port: 0,
    dbPath: ':memory:',
    onError: (error) => {
      serverErrors.push(error);
    },
  });
  baseUrl = started.url;
});

afterEach(async () => {
  await started?.close();
  started = undefined;
  assert.deepEqual(serverErrors, []);
});

async function call(method: string, path: string, body?: unknown): Promise<Response> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let serializedBody: string | undefined;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    serializedBody = JSON.stringify(body);
  }
  return fetch(`${baseUrl}${path}`, { method, headers, body: serializedBody });
}

async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function createTodo(title = '测试 Todo', description = ''): Promise<Todo> {
  const response = await call('POST', '/api/todos', { title, description });
  assert.equal(response.status, 201);
  return readJson<Todo>(response);
}

function describeTodoIds(todos: Todo[]): number[] {
  return todos.map((todo) => todo.id);
}

test('GET /health reports ok and an empty database lists no todos', async () => {
  const healthResponse = await fetch(`${baseUrl}/health`);
  assert.equal(healthResponse.status, 200);
  assert.match(healthResponse.headers.get('content-type') ?? '', /^application\/json/);
  assert.deepEqual(await readJson<unknown>(healthResponse), { status: 'ok' });

  const listResponse = await call('GET', '/api/todos');
  assert.equal(listResponse.status, 200);
  assert.deepEqual(await readJson<unknown>(listResponse), { todos: [] });
});

test('POST creates a todo with normalized fields and a Location header', async () => {
  const response = await call('POST', '/api/todos', {
    title: '  买牛奶  ',
    description: '  两盒  ',
  });
  assert.equal(response.status, 201);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/);

  const todo = await readJson<Todo>(response);
  assert.ok(Number.isSafeInteger(todo.id) && todo.id > 0);
  assert.equal(todo.title, '买牛奶');
  assert.equal(todo.description, '两盒');
  assert.equal(todo.completed, false);
  assert.deepEqual(todo.tags, []);
  assert.match(todo.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.match(todo.updatedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  assert.equal(response.headers.get('location'), `/api/todos/${todo.id}`);

  const getResponse = await call('GET', `/api/todos/${todo.id}`);
  assert.equal(getResponse.status, 200);
  assert.deepEqual(await readJson<Todo>(getResponse), todo);
});

test('GET, PATCH and DELETE cover the full todo lifecycle', async () => {
  const created = await createTodo('旧标题', '旧描述');

  await new Promise((resolve) => setTimeout(resolve, 8));

  const titleResponse = await call('PATCH', `/api/todos/${created.id}`, {
    title: '  新标题  ',
  });
  assert.equal(titleResponse.status, 200);
  const renamed = await readJson<Todo>(titleResponse);
  assert.equal(renamed.title, '新标题');
  assert.equal(renamed.description, '旧描述');
  assert.equal(renamed.completed, false);
  assert.equal(renamed.createdAt, created.createdAt);
  assert.notEqual(renamed.updatedAt, created.updatedAt);

  const completedResponse = await call('PATCH', `/api/todos/${created.id}`, {
    completed: true,
    description: '',
  });
  assert.equal(completedResponse.status, 200);
  const completed = await readJson<Todo>(completedResponse);
  assert.equal(completed.completed, true);
  assert.equal(completed.description, '');
  assert.equal(completed.title, '新标题');

  const reopenedResponse = await call('PATCH', `/api/todos/${created.id}`, {
    completed: false,
  });
  assert.equal(reopenedResponse.status, 200);
  assert.equal((await readJson<Todo>(reopenedResponse)).completed, false);

  const deleteResponse = await call('DELETE', `/api/todos/${created.id}`);
  assert.equal(deleteResponse.status, 204);
  assert.equal(await deleteResponse.text(), '');

  const missingResponse = await call('GET', `/api/todos/${created.id}`);
  assert.equal(missingResponse.status, 404);
  const missingBody = await readJson<ApiErrorBody>(missingResponse);
  assert.equal(missingBody.error.code, 'NOT_FOUND');

  const deleteAgain = await call('DELETE', `/api/todos/${created.id}`);
  assert.equal(deleteAgain.status, 404);

  const patchMissing = await call('PATCH', '/api/todos/999999', { completed: true });
  assert.equal(patchMissing.status, 404);
  assert.equal((await readJson<ApiErrorBody>(patchMissing)).error.code, 'NOT_FOUND');
});

test('the list is newest-first and can be filtered by status', async () => {
  const first = await createTodo('第一项');
  const second = await createTodo('第二项');
  const third = await createTodo('第三项');

  const allResponse = await call('GET', '/api/todos');
  assert.deepEqual(describeTodoIds(await readJson<{ todos: Todo[] }>(allResponse).then((body) => body.todos)), [
    third.id,
    second.id,
    first.id,
  ]);

  await call('PATCH', `/api/todos/${second.id}`, { completed: true });

  const activeResponse = await call('GET', '/api/todos?status=active');
  assert.deepEqual(
    describeTodoIds((await readJson<{ todos: Todo[] }>(activeResponse)).todos),
    [third.id, first.id],
  );

  const completedResponse = await call('GET', '/api/todos?status=completed');
  assert.deepEqual(
    describeTodoIds((await readJson<{ todos: Todo[] }>(completedResponse)).todos),
    [second.id],
  );

  const allAfterToggle = await call('GET', '/api/todos?status=all');
  assert.deepEqual(
    describeTodoIds((await readJson<{ todos: Todo[] }>(allAfterToggle)).todos),
    [third.id, second.id, first.id],
  );

  const invalidFilter = await call('GET', '/api/todos?status=done');
  assert.equal(invalidFilter.status, 400);
  const invalidFilterBody = await readJson<ApiErrorBody>(invalidFilter);
  assert.equal(invalidFilterBody.error.code, 'VALIDATION_ERROR');
  assert.match(invalidFilterBody.error.details?.status ?? '', /all、active 或 completed/);
});

test('creating a todo rejects invalid payloads with field details', async () => {
  const cases: Array<{ body: unknown; details: Record<string, string> }> = [
    { body: {}, details: { title: '缺少标题' } },
    { body: { title: '' }, details: { title: '标题不能为空' } },
    { body: { title: '   ' }, details: { title: '标题不能为空' } },
    { body: { title: 123 }, details: { title: '标题必须是字符串' } },
    {
      body: { title: '合法标题', description: 123 },
      details: { description: '描述必须是字符串' },
    },
    {
      body: { title: '合法标题', extra: true },
      details: { extra: '不支持的字段' },
    },
    {
      body: { title: 'x'.repeat(TODO_TITLE_MAX_LENGTH + 1) },
      details: { title: `标题最多 ${TODO_TITLE_MAX_LENGTH} 个字符` },
    },
    {
      body: { title: '合法标题', description: 'y'.repeat(TODO_DESCRIPTION_MAX_LENGTH + 1) },
      details: { description: `描述最多 ${TODO_DESCRIPTION_MAX_LENGTH} 个字符` },
    },
  ];

  for (const testCase of cases) {
    const response = await call('POST', '/api/todos', testCase.body);
    assert.equal(response.status, 400, JSON.stringify(testCase.body));
    const body = await readJson<ApiErrorBody>(response);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(body.error.details, testCase.details);
  }

  for (const body of [[], null, 'text', 42]) {
    const response = await call('POST', '/api/todos', body);
    assert.equal(response.status, 400);
    const errorBody = await readJson<ApiErrorBody>(response);
    assert.equal(errorBody.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(errorBody.error.details, { body: '请求体必须是 JSON 对象' });
  }

  const protoPayload = JSON.parse(
    '{"title":"合法标题","__proto__":{"polluted":true}}',
  ) as Record<string, unknown>;
  const protoResponse = await call('POST', '/api/todos', protoPayload);
  assert.equal(protoResponse.status, 400);
  const protoErrorBody = await readJson<ApiErrorBody>(protoResponse);
  assert.deepEqual(
    protoErrorBody.error.details,
    JSON.parse('{"__proto__":"不支持的字段"}') as Record<string, string>,
  );
  assert.equal(({} as Record<string, unknown>).polluted, undefined);

  const listResponse = await call('GET', '/api/todos');
  assert.deepEqual(await readJson<unknown>(listResponse), { todos: [] });
});

test('updating a todo rejects invalid payloads and leaves the todo unchanged', async () => {
  const todo = await createTodo();

  const cases: Array<{ body: unknown; details: Record<string, string> }> = [
    {
      body: {},
      details: { body: '至少提供一个要修改的字段（title、description、completed、tags）' },
    },
    { body: { title: ' ' }, details: { title: '标题不能为空' } },
    { body: { title: 12 }, details: { title: '标题必须是字符串' } },
    { body: { description: null }, details: { description: '描述必须是字符串' } },
    { body: { completed: 'yes' }, details: { completed: 'completed 必须是布尔值' } },
    { body: { unknown: true }, details: { unknown: '不支持的字段' } },
  ];

  for (const testCase of cases) {
    const response = await call('PATCH', `/api/todos/${todo.id}`, testCase.body);
    assert.equal(response.status, 400, JSON.stringify(testCase.body));
    const body = await readJson<ApiErrorBody>(response);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(body.error.details, testCase.details);
  }

  const unchanged = await call('GET', `/api/todos/${todo.id}`);
  assert.deepEqual(await readJson<Todo>(unchanged), todo);
});

test('tags can be normalized on create, replaced on update, filtered and listed', async () => {
  const created = await createTodo('带标签');
  const withTagsResponse = await call('PATCH', `/api/todos/${created.id}`, {
    tags: [' 工作 ', '紧急', '工作', ''],
  });
  // The empty tag makes the whole update invalid.
  assert.equal(withTagsResponse.status, 400);
  assert.equal(
    (await readJson<ApiErrorBody>(withTagsResponse)).error.details?.tags,
    '标签不能为空',
  );

  const normalizedResponse = await call('PATCH', `/api/todos/${created.id}`, {
    tags: [' 工作 ', '紧急', '工作'],
  });
  assert.equal(normalizedResponse.status, 200);
  const normalized = await readJson<Todo>(normalizedResponse);
  assert.deepEqual(normalized.tags, ['工作', '紧急']);

  const secondResponse = await call('POST', '/api/todos', {
    title: '第二个',
    description: '',
    tags: ['工作'],
  });
  assert.equal(secondResponse.status, 201);
  const second = await readJson<Todo>(secondResponse);
  assert.deepEqual(second.tags, ['工作']);

  const filteredResponse = await call('GET', '/api/todos?tag=%E5%B7%A5%E4%BD%9C');
  assert.equal(filteredResponse.status, 200);
  assert.deepEqual(
    describeTodoIds((await readJson<{ todos: Todo[] }>(filteredResponse)).todos),
    [second.id, created.id],
  );

  await call('PATCH', `/api/todos/${second.id}`, { completed: true });
  const completedFiltered = await call(
    'GET',
    `/api/todos?status=completed&tag=${encodeURIComponent('工作')}`,
  );
  assert.deepEqual(
    describeTodoIds((await readJson<{ todos: Todo[] }>(completedFiltered)).todos),
    [second.id],
  );

  const tagsResponse = await call('GET', '/api/tags');
  assert.equal(tagsResponse.status, 200);
  assert.deepEqual(await readJson<unknown>(tagsResponse), {
    tags: [
      { tag: '工作', count: 2 },
      { tag: '紧急', count: 1 },
    ],
  });

  const clearedResponse = await call('PATCH', `/api/todos/${second.id}`, {
    tags: [],
  });
  assert.deepEqual((await readJson<Todo>(clearedResponse)).tags, []);
  const tagsAfterClear = await call('GET', '/api/tags');
  assert.deepEqual(await readJson<unknown>(tagsAfterClear), {
    tags: [{ tag: '工作', count: 1 }, { tag: '紧急', count: 1 }],
  });
});

test('invalid tags are rejected with field details', async () => {
  const todo = await createTodo();
  const cases: Array<{ tags: unknown; message: string }> = [
    { tags: '工作', message: 'tags 必须是字符串数组' },
    { tags: [123], message: '标签必须是字符串' },
    { tags: ['  '], message: '标签不能为空' },
    {
      tags: ['x'.repeat(TODO_TAG_MAX_LENGTH + 1)],
      message: `标签最多 ${TODO_TAG_MAX_LENGTH} 个字符`,
    },
    {
      tags: Array.from({ length: TODO_MAX_TAGS + 1 }, (_, index) => `tag-${index}`),
      message: `最多 ${TODO_MAX_TAGS} 个标签`,
    },
  ];

  for (const testCase of cases) {
    const createResponse = await call('POST', '/api/todos', {
      title: '非法标签',
      tags: testCase.tags,
    });
    assert.equal(createResponse.status, 400, JSON.stringify(testCase.tags));
    const createBody = await readJson<ApiErrorBody>(createResponse);
    assert.equal(createBody.error.code, 'VALIDATION_ERROR');
    assert.equal(createBody.error.details?.tags, testCase.message);

    const updateResponse = await call('PATCH', `/api/todos/${todo.id}`, {
      tags: testCase.tags,
    });
    assert.equal(updateResponse.status, 400, JSON.stringify(testCase.tags));
    const updateBody = await readJson<ApiErrorBody>(updateResponse);
    assert.equal(updateBody.error.details?.tags, testCase.message);
  }

  const unchanged = await call('GET', `/api/todos/${todo.id}`);
  assert.deepEqual((await readJson<Todo>(unchanged)).tags, []);

  const invalidTagQuery = await call('GET', '/api/todos?tag=%20');
  assert.equal(invalidTagQuery.status, 400);
  assert.equal((await readJson<ApiErrorBody>(invalidTagQuery)).error.code, 'VALIDATION_ERROR');

  const postTags = await call('POST', '/api/tags', { tag: '工作' });
  assert.equal(postTags.status, 405);
  assert.equal(postTags.headers.get('allow'), 'GET');
});

test('JSON body handling rejects wrong content types, malformed JSON and oversized bodies', async () => {
  const wrongContentType = await fetch(`${baseUrl}/api/todos`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ title: 'x' }),
  });
  assert.equal(wrongContentType.status, 415);
  assert.equal((await readJson<ApiErrorBody>(wrongContentType)).error.code, 'UNSUPPORTED_MEDIA_TYPE');

  const malformed = await fetch(`${baseUrl}/api/todos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"title":',
  });
  assert.equal(malformed.status, 400);
  assert.equal((await readJson<ApiErrorBody>(malformed)).error.code, 'INVALID_JSON');

  const empty = await fetch(`${baseUrl}/api/todos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '',
  });
  assert.equal(empty.status, 400);
  assert.equal((await readJson<ApiErrorBody>(empty)).error.code, 'INVALID_JSON');

  const validTodo = await createTodo('仍然可以创建');
  const patchWrongType = await fetch(`${baseUrl}/api/todos/${validTodo.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'text/plain' },
    body: JSON.stringify({ completed: true }),
  });
  assert.equal(patchWrongType.status, 415);

  const oversizedBody = JSON.stringify({ title: 'x'.repeat(MAX_BODY_BYTES) });
  const oversized = await fetch(`${baseUrl}/api/todos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: oversizedBody,
  });
  assert.equal(oversized.status, 413);
  assert.equal((await readJson<ApiErrorBody>(oversized)).error.code, 'PAYLOAD_TOO_LARGE');

  const listResponse = await call('GET', '/api/todos');
  assert.deepEqual(
    describeTodoIds((await readJson<{ todos: Todo[] }>(listResponse)).todos),
    [validTodo.id],
  );
});

test('unknown routes and unsupported methods return structured errors', async () => {
  const unknownRoute = await call('GET', '/api/unknown');
  assert.equal(unknownRoute.status, 404);
  assert.equal((await readJson<ApiErrorBody>(unknownRoute)).error.code, 'NOT_FOUND');

  for (const path of ['/api/todos/abc', '/api/todos/0', '/api/todos/999999']) {
    const response = await call('GET', path);
    assert.equal(response.status, 404, path);
    assert.equal((await readJson<ApiErrorBody>(response)).error.code, 'NOT_FOUND');
  }

  const putCollection = await call('PUT', '/api/todos');
  assert.equal(putCollection.status, 405);
  assert.equal(putCollection.headers.get('allow'), 'GET, POST');
  assert.equal((await readJson<ApiErrorBody>(putCollection)).error.code, 'METHOD_NOT_ALLOWED');

  const deleteCollection = await call('DELETE', '/api/todos');
  assert.equal(deleteCollection.status, 405);
  assert.equal(deleteCollection.headers.get('allow'), 'GET, POST');

  const putItem = await call('PUT', '/api/todos/1');
  assert.equal(putItem.status, 405);
  assert.equal(putItem.headers.get('allow'), 'GET, PATCH, DELETE');

  const postHealth = await call('POST', '/health');
  assert.equal(postHealth.status, 405);
  assert.equal(postHealth.headers.get('allow'), 'GET');
});
