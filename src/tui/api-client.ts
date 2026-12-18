import { validateApiToken } from '../auth.js';
import type {
  CreateTodoInput,
  Todo,
  TodoFilter,
  UpdateTodoInput,
} from '../domain/todo.js';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

export interface TodoApi {
  list(filter?: TodoFilter, tag?: string): Promise<Todo[]>;
  create(input: CreateTodoInput): Promise<Todo>;
  update(id: number, input: UpdateTodoInput): Promise<Todo>;
  delete(id: number): Promise<void>;
}

export const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

export interface TodoApiClientOptions {
  timeoutMs?: number;
  apiToken: string;
}

interface ApiErrorDetails {
  code: string;
  message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function extractApiError(payload: unknown): ApiErrorDetails | undefined {
  if (!isRecord(payload) || !isRecord(payload.error)) {
    return undefined;
  }

  const { code, message } = payload.error;
  if (typeof code !== 'string' || typeof message !== 'string') {
    return undefined;
  }
  return { code, message };
}

function describeFetchError(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error);
  }

  const cause = error.cause;
  if (cause instanceof Error) {
    const code = (cause as NodeJS.ErrnoException).code;
    const friendlyMessages: Record<string, string> = {
      ECONNREFUSED: '连接被拒绝，后端是否已启动？',
      ENOTFOUND: '无法解析后端主机名',
      ETIMEDOUT: '连接超时',
      ECONNRESET: '连接被重置',
    };
    if (code !== undefined) {
      return friendlyMessages[code] ?? code;
    }
    return cause.message;
  }

  return error.message;
}

export class TodoApiClient implements TodoApi {
  readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly apiToken: string;

  constructor(baseUrl: string, options: TodoApiClientOptions) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0) {
      throw new RangeError('timeoutMs 必须是正数');
    }
    validateApiToken(options.apiToken);
    this.apiToken = options.apiToken;
  }

  async list(filter: TodoFilter = 'all', tag?: string): Promise<Todo[]> {
    const params = new URLSearchParams();
    if (filter !== 'all') {
      params.set('status', filter);
    }
    if (tag !== undefined) {
      params.set('tag', tag);
    }
    const query = params.size > 0 ? `?${params.toString()}` : '';
    const payload = await this.request<{ todos: Todo[] }>('GET', `/api/todos${query}`);
    return payload.todos;
  }

  create(input: CreateTodoInput): Promise<Todo> {
    return this.request<Todo>('POST', '/api/todos', input);
  }

  update(id: number, input: UpdateTodoInput): Promise<Todo> {
    return this.request<Todo>('PATCH', `/api/todos/${id}`, input);
  }

  async delete(id: number): Promise<void> {
    await this.request<unknown>('DELETE', `/api/todos/${id}`);
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${this.apiToken}`,
    };
    let serializedBody: string | undefined;
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      serializedBody = JSON.stringify(body);
    }

    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    let rawBody: string;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: serializedBody,
        signal: timeoutSignal,
      });
      rawBody = await response.text();
    } catch (error) {
      if (timeoutSignal.aborted) {
        throw new ApiRequestError(
          '请求后端超时，请检查后端是否正常运行',
          0,
          'TIMEOUT',
        );
      }
      throw new ApiRequestError(
        `无法连接后端 ${this.baseUrl}（${describeFetchError(error)}）`,
        0,
        'NETWORK_ERROR',
      );
    }

    let payload: unknown;
    if (rawBody.length > 0) {
      try {
        payload = JSON.parse(rawBody) as unknown;
      } catch {
        if (response.ok) {
          throw new ApiRequestError('后端返回了无法解析的响应', response.status, 'INVALID_RESPONSE');
        }
      }
    }

    if (!response.ok) {
      const apiError = extractApiError(payload);
      throw new ApiRequestError(
        apiError?.message ?? `请求失败（HTTP ${response.status}）`,
        response.status,
        apiError?.code ?? 'HTTP_ERROR',
      );
    }

    if (response.status === 204) {
      return undefined as T;
    }
    return payload as T;
  }
}
