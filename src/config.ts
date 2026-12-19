import { readFileSync } from 'node:fs';
import { validateApiToken } from './auth.js';

export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 3000;
export const DEFAULT_DATABASE_URL = 'postgres://sqstodo:sqstodo@127.0.0.1:55432/sqstodo';
export const DEFAULT_API_URL = `http://${DEFAULT_HOST}:${DEFAULT_PORT}`;

export interface ServerConfig {
  host: string;
  port: number;
  databaseUrl: string;
  apiToken: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

function validateDatabaseUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ConfigError(
      `TODO_DATABASE_URL 必须是合法的 PostgreSQL 连接串，例如 ${DEFAULT_DATABASE_URL}`,
    );
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new ConfigError(
      `TODO_DATABASE_URL 只支持 postgres:// 或 postgresql://，例如 ${DEFAULT_DATABASE_URL}`,
    );
  }
  if (parsed.hostname === '') {
    throw new ConfigError(
      `TODO_DATABASE_URL 必须包含数据库主机，例如 ${DEFAULT_DATABASE_URL}`,
    );
  }
  return rawUrl;
}

/** Hide the password before printing a connection string to logs. */
export function redactDatabaseUrl(databaseUrl: string): string {
  try {
    const parsed = new URL(databaseUrl);
    if (parsed.password !== '') {
      parsed.password = '***';
    }
    return parsed.toString();
  } catch {
    return databaseUrl;
  }
}

export function readServerConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const host = env.TODO_HOST?.trim() || DEFAULT_HOST;
  const databaseUrl = readDatabaseUrl(env);
  const apiToken = readApiToken(env);

  const rawPort = env.TODO_PORT?.trim();
  let port = DEFAULT_PORT;
  if (rawPort !== undefined && rawPort !== '') {
    if (!/^\d+$/.test(rawPort)) {
      throw new ConfigError('TODO_PORT 必须是 0 到 65535 之间的整数');
    }
    port = Number(rawPort);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new ConfigError('TODO_PORT 必须是 0 到 65535 之间的整数');
    }
  }

  return { host, port, databaseUrl, apiToken };
}

/**
 * Read the PostgreSQL connection string. The `_FILE` variant lets Compose
 * mount the credentials as a secret instead of exposing them in the container
 * environment.
 */
export function readDatabaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const direct = env.TODO_DATABASE_URL?.trim();
  const urlFile = env.TODO_DATABASE_URL_FILE?.trim();
  if (direct !== undefined && direct !== '' && urlFile !== undefined && urlFile !== '') {
    throw new ConfigError('TODO_DATABASE_URL 和 TODO_DATABASE_URL_FILE 只能设置一个');
  }
  if (urlFile !== undefined && urlFile !== '') {
    let rawUrl: string;
    try {
      rawUrl = readFileSync(urlFile, 'utf8').trim();
    } catch {
      throw new ConfigError(`无法读取 TODO_DATABASE_URL_FILE 指定的文件：${urlFile}`);
    }
    try {
      return validateDatabaseUrl(rawUrl);
    } catch (error) {
      throw new ConfigError(
        `TODO_DATABASE_URL_FILE 不合法：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return validateDatabaseUrl(direct || DEFAULT_DATABASE_URL);
}

/**
 * Read the shared API token used by both the server and TUI. `TODO_API_TOKEN`
 * and `TODO_API_TOKEN_FILE` are alternatives; the file variant keeps the token
 * out of container environment variables and shell history.
 */
export function readApiToken(env: NodeJS.ProcessEnv = process.env): string {
  const direct = env.TODO_API_TOKEN?.trim();
  const tokenFile = env.TODO_API_TOKEN_FILE?.trim();
  if (direct !== undefined && direct !== '' && tokenFile !== undefined && tokenFile !== '') {
    throw new ConfigError('TODO_API_TOKEN 和 TODO_API_TOKEN_FILE 只能设置一个');
  }

  let rawToken: string;
  let source: string;
  if (tokenFile !== undefined && tokenFile !== '') {
    try {
      rawToken = readFileSync(tokenFile, 'utf8').trim();
    } catch {
      throw new ConfigError(`无法读取 TODO_API_TOKEN_FILE 指定的文件：${tokenFile}`);
    }
    source = 'TODO_API_TOKEN_FILE';
  } else if (direct !== undefined && direct !== '') {
    rawToken = direct;
    source = 'TODO_API_TOKEN';
  } else {
    throw new ConfigError(
      '必须设置 TODO_API_TOKEN 或 TODO_API_TOKEN_FILE，至少提供 32 个可见 ASCII 字符的随机 token',
    );
  }

  try {
    validateApiToken(rawToken);
  } catch (error) {
    throw new ConfigError(
      `${source} 不合法：${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return rawToken;
}

export function readApiBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const rawUrl = env.TODO_API_URL?.trim() || DEFAULT_API_URL;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ConfigError('TODO_API_URL 必须是合法的 HTTP(S) URL，例如 http://127.0.0.1:3000');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ConfigError('TODO_API_URL 只支持 http:// 或 https://');
  }
  if (rawUrl.includes('?') || rawUrl.includes('#')) {
    throw new ConfigError('TODO_API_URL 不能包含查询参数或片段，例如应使用 http://127.0.0.1:3000');
  }

  return rawUrl.replace(/\/+$/, '');
}
