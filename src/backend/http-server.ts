import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isAuthorizedRequest, validateApiToken } from '../auth.js';
import {
  ValidationError,
  formatValidationMessage,
  parseTodoFilter,
  parseTodoTag,
  validateCreateInput,
  validateUpdateInput,
} from '../domain/todo.js';
import type { TodoStore } from './todo-store.js';

export const MAX_BODY_BYTES = 1024 * 1024;

interface TodoServerOptions {
  onError?: (error: unknown) => void;
  apiToken: string;
}

interface ErrorPayload {
  error: {
    code: string;
    message: string;
    details?: Record<string, string>;
  };
}

class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, string>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

function notFound(): HttpError {
  return new HttpError(404, 'NOT_FOUND', 'Todo 不存在');
}

function sendJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
  headers: Record<string, string> = {},
): void {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(body);
}

function sendError(
  response: ServerResponse,
  statusCode: number,
  code: string,
  message: string,
  details?: Record<string, string>,
  headers: Record<string, string> = {},
): void {
  const payload: ErrorPayload = { error: { code, message } };
  if (details !== undefined) {
    payload.error.details = details;
  }
  sendJson(response, statusCode, payload, headers);
}

function sendMethodNotAllowed(
  request: IncomingMessage,
  response: ServerResponse,
  allowed: string[],
): void {
  sendError(
    response,
    405,
    'METHOD_NOT_ALLOWED',
    `该接口只支持 ${allowed.join('、')}`,
    undefined,
    { Allow: allowed.join(', ') },
  );
  request.resume();
}

function parseTodoId(rawId: string): number {
  if (!/^[1-9]\d*$/.test(rawId)) {
    throw notFound();
  }
  const id = Number(rawId);
  if (!Number.isSafeInteger(id)) {
    throw notFound();
  }
  return id;
}

function hasJsonContentType(request: IncomingMessage): boolean {
  const contentType = request.headers['content-type'];
  return contentType !== undefined && /^application\/json(?:\s*;|$)/i.test(contentType.trim());
}

function readJsonBody(request: IncomingMessage): Promise<unknown> {
  if (!hasJsonContentType(request)) {
    request.resume();
    return Promise.reject(
      new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type 必须是 application/json'),
    );
  }

  const contentLength = request.headers['content-length'];
  if (contentLength !== undefined) {
    const announcedBytes = Number(contentLength);
    if (Number.isFinite(announcedBytes) && announcedBytes > MAX_BODY_BYTES) {
      request.resume();
      return Promise.reject(
        new HttpError(413, 'PAYLOAD_TOO_LARGE', `请求体不能超过 ${MAX_BODY_BYTES} 字节`),
      );
    }
  }

  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const detach = (): void => {
      request.off('data', onData);
      request.off('end', onEnd);
      request.off('error', onError);
    };

    const fail = (error: HttpError): void => {
      if (settled) {
        return;
      }
      settled = true;
      detach();
      request.resume();
      reject(error);
    };

    const onData = (chunk: Buffer): void => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_BODY_BYTES) {
        fail(new HttpError(413, 'PAYLOAD_TOO_LARGE', `请求体不能超过 ${MAX_BODY_BYTES} 字节`));
        return;
      }
      chunks.push(chunk);
    };

    const onEnd = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      request.off('error', onError);

      const rawBody = Buffer.concat(chunks).toString('utf8');
      if (rawBody.trim().length === 0) {
        reject(new HttpError(400, 'INVALID_JSON', '请求体不能为空'));
        return;
      }

      try {
        resolve(JSON.parse(rawBody) as unknown);
      } catch {
        reject(new HttpError(400, 'INVALID_JSON', '请求体不是合法的 JSON'));
      }
    };

    const onError = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      detach();
      reject(new HttpError(400, 'INVALID_REQUEST', '读取请求体失败'));
    };

    request.on('data', onData);
    request.on('end', onEnd);
    request.on('error', onError);
  });
}

async function handleRequest(
  store: TodoStore,
  request: IncomingMessage,
  response: ServerResponse,
  apiToken: string,
): Promise<void> {
  const method = request.method ?? 'GET';
  const url = new URL(request.url ?? '/', 'http://localhost');
  let pathname = url.pathname;
  if (pathname.length > 1 && pathname.endsWith('/')) {
    pathname = pathname.slice(0, -1);
  }

  if (pathname === '/health') {
    if (method !== 'GET') {
      sendMethodNotAllowed(request, response, ['GET']);
      return;
    }
    sendJson(response, 200, { status: 'ok' });
    return;
  }

  if (pathname === '/health/ready') {
    if (method !== 'GET') {
      sendMethodNotAllowed(request, response, ['GET']);
      return;
    }
    try {
      await store.ping();
    } catch {
      sendError(response, 503, 'NOT_READY', '数据库暂不可用');
      return;
    }
    sendJson(response, 200, { status: 'ready' });
    return;
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    if (!isAuthorizedRequest(request.headers.authorization, apiToken)) {
      sendError(
        response,
        401,
        'UNAUTHORIZED',
        '需要有效的 Bearer token',
        undefined,
        { 'WWW-Authenticate': 'Bearer' },
      );
      request.resume();
      return;
    }
  }

  if (pathname === '/api/todos') {
    if (method === 'GET') {
      const filter = parseTodoFilter(url.searchParams.get('status'));
      const tag = parseTodoTag(url.searchParams.get('tag'));
      sendJson(response, 200, { todos: await store.list(filter, tag) });
      return;
    }

    if (method === 'POST') {
      const body = await readJsonBody(request);
      const input = validateCreateInput(body);
      const todo = await store.create(input);
      sendJson(response, 201, todo, { Location: `/api/todos/${todo.id}` });
      return;
    }

    sendMethodNotAllowed(request, response, ['GET', 'POST']);
    return;
  }

  if (pathname === '/api/tags') {
    if (method !== 'GET') {
      sendMethodNotAllowed(request, response, ['GET']);
      return;
    }
    sendJson(response, 200, { tags: await store.listTags() });
    return;
  }

  const todoMatch = /^\/api\/todos\/([^/]+)$/.exec(pathname);
  if (todoMatch !== null) {
    const id = parseTodoId(todoMatch[1] ?? '');

    if (method === 'GET') {
      const todo = await store.get(id);
      if (todo === undefined) {
        throw notFound();
      }
      sendJson(response, 200, todo);
      return;
    }

    if (method === 'PATCH') {
      const body = await readJsonBody(request);
      const input = validateUpdateInput(body);
      const todo = await store.update(id, input);
      if (todo === undefined) {
        throw notFound();
      }
      sendJson(response, 200, todo);
      return;
    }

    if (method === 'DELETE') {
      if (!(await store.delete(id))) {
        throw notFound();
      }
      response.writeHead(204, { 'Cache-Control': 'no-store' });
      response.end();
      return;
    }

    sendMethodNotAllowed(request, response, ['GET', 'PATCH', 'DELETE']);
    return;
  }

  throw new HttpError(404, 'NOT_FOUND', '接口不存在');
}

function handleRequestError(
  error: unknown,
  response: ServerResponse,
  onError: (error: unknown) => void,
): void {
  if (response.headersSent || response.writableEnded) {
    response.destroy();
    return;
  }

  if (error instanceof ValidationError) {
    sendError(
      response,
      400,
      'VALIDATION_ERROR',
      formatValidationMessage(error),
      error.details,
    );
    return;
  }

  if (error instanceof HttpError) {
    sendError(response, error.statusCode, error.code, error.message, error.details);
    return;
  }

  onError(error);
  sendError(response, 500, 'INTERNAL_ERROR', '服务器内部错误');
}

export function createTodoServer(store: TodoStore, options: TodoServerOptions): Server {
  validateApiToken(options.apiToken);
  const onError =
    options.onError ??
    ((error: unknown) => {
      console.error('[sqstodo] 未处理的后端错误:', error);
    });

  return createServer((request, response) => {
    // A client can disconnect mid-request or mid-response. Keep those socket
    // errors from becoming unhandled 'error' events on the HTTP objects.
    request.on('error', () => {});
    response.on('error', () => {});

    void handleRequest(store, request, response, options.apiToken).catch((error: unknown) => {
      handleRequestError(error, response, onError);
    });
  });
}
