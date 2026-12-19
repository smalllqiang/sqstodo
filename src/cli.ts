#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { MIGRATIONS } from './backend/migrations/index.js';
import { getMigrationStatus, runMigrations } from './backend/migrator.js';
import { startTodoServer, type StartedTodoServer } from './backend/start.js';
import {
  ConfigError,
  readApiBaseUrl,
  readApiToken,
  readDatabaseUrl,
  readServerConfig,
  redactDatabaseUrl,
} from './config.js';
import { createShutdownController } from './shutdown.js';
import { launchTui } from './tui/launch.js';

const USAGE = `SQS TODO — TypeScript + PostgreSQL 的命令行 Todo 工具

用法:
  sqstodo [start]    启动内置后端并打开 TUI（默认命令）
  sqstodo server     只启动后端 HTTP API
  sqstodo tui        连接已有后端并打开 TUI
  sqstodo migrate    执行待应用的数据库迁移
  sqstodo migrate:status  查看数据库迁移状态
  sqstodo --help     显示本帮助
  sqstodo --version  显示版本号

环境变量:
  TODO_HOST     后端监听地址，默认 127.0.0.1
  TODO_PORT     后端监听端口，默认 3000
  TODO_DATABASE_URL  PostgreSQL 连接串，默认 postgres://sqstodo:sqstodo@127.0.0.1:55432/sqstodo
  TODO_DATABASE_URL_FILE  从文件读取 PostgreSQL 连接串，与 TODO_DATABASE_URL 二选一
  TODO_API_URL  tui 命令连接的后端地址，默认 http://127.0.0.1:3000
  TODO_API_TOKEN  server 和 tui 使用的 Bearer token（至少 32 个可见 ASCII 字符）
  TODO_API_TOKEN_FILE  从文件读取 Bearer token，与 TODO_API_TOKEN 二选一
`;

class CliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliError';
  }
}

function errnoCode(error: unknown): string | undefined {
  if (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    return (error as { code: string }).code;
  }
  return undefined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function startupErrorMessage(error: unknown, host: string, port: number): string {
  const code = errnoCode(error);
  if (code === 'EADDRINUSE') {
    return `无法启动后端：端口 ${port} 已被占用。请更换 TODO_PORT，或先关闭占用该端口的进程。`;
  }
  if (code === 'EACCES') {
    return `无法启动后端：没有权限监听端口 ${port}。`;
  }
  if (code === 'EADDRNOTAVAIL' || code === 'ENOTFOUND') {
    return `无法启动后端：无法绑定主机 ${host}。请检查 TODO_HOST。`;
  }
  return `无法启动后端：${errorMessage(error)}`;
}

function readVersion(): string {
  try {
    const raw = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'version' in parsed &&
      typeof parsed.version === 'string'
    ) {
      return parsed.version;
    }
  } catch {
    // Fall through to the fallback version.
  }
  return 'unknown';
}

function ensureInteractiveTerminal(): void {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new CliError(
      '交互式 TUI 需要在终端中运行；无终端环境请使用 `npm run server` 只启动后端。',
    );
  }
}

async function closeStartedServer(started: StartedTodoServer): Promise<boolean> {
  try {
    await started.close();
    return true;
  } catch (error) {
    console.error(`关闭后端时出错：${errorMessage(error)}`);
    return false;
  }
}

async function runServer(): Promise<number> {
  const config = readServerConfig();
  const shutdown = createShutdownController();
  let started: StartedTodoServer;
  try {
    started = await startTodoServer({
      ...config,
      onError: (error) => {
        console.error('[sqstodo] 未处理的后端错误:', error);
      },
    });
  } catch (error) {
    shutdown.dispose();
    throw new CliError(startupErrorMessage(error, config.host, config.port));
  }

  const announced = !shutdown.signal.aborted;
  if (announced) {
    console.log('SQS TODO 后端已启动');
    console.log(`  地址: ${started.url}`);
    console.log(`  数据库: ${redactDatabaseUrl(config.databaseUrl)}`);
    console.log('按 Ctrl+C 停止。');
  }

  await shutdown.shutdown;
  const closed = await closeStartedServer(started);
  shutdown.dispose();

  if (announced) {
    console.log(closed ? '\n后端已停止。' : '\n后端停止时出现错误。');
  }
  return closed ? shutdown.exitCode() : 1;
}

async function runCombined(): Promise<number> {
  ensureInteractiveTerminal();
  const config = readServerConfig();
  const shutdown = createShutdownController();
  let started: StartedTodoServer;
  try {
    started = await startTodoServer({
      ...config,
      onError: () => {
        // The TUI owns the terminal in combined mode; unexpected server errors
        // are still returned to clients as generic 500 responses.
      },
    });
  } catch (error) {
    shutdown.dispose();
    throw new CliError(startupErrorMessage(error, config.host, config.port));
  }

  let closeFailed = false;
  try {
    if (!shutdown.signal.aborted) {
      await launchTui(started.url, {
        apiToken: config.apiToken,
        signal: shutdown.signal,
      });
    }
  } finally {
    if (!(await closeStartedServer(started))) {
      closeFailed = true;
    }
    shutdown.dispose();
  }
  return closeFailed ? 1 : shutdown.exitCode();
}

async function runTuiOnly(): Promise<number> {
  ensureInteractiveTerminal();
  const apiBaseUrl = readApiBaseUrl();
  const apiToken = readApiToken();
  const shutdown = createShutdownController();
  try {
    await launchTui(apiBaseUrl, { apiToken, signal: shutdown.signal });
  } finally {
    shutdown.dispose();
  }
  return shutdown.exitCode();
}

async function withDatabasePool<T>(run: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = new Pool({ connectionString: readDatabaseUrl() });
  try {
    return await run(pool);
  } finally {
    await pool.end();
  }
}

async function runMigrationCommand(): Promise<number> {
  const applied = await withDatabasePool((pool) => runMigrations(pool, MIGRATIONS));
  if (applied.length === 0) {
    console.log('数据库已是最新，没有待执行的迁移。');
  } else {
    console.log(`已应用 ${applied.length} 个数据库迁移：`);
    for (const migration of applied) {
      console.log(`  ${migration.version} ${migration.name}`);
    }
  }
  return 0;
}

async function runMigrationStatusCommand(): Promise<number> {
  const status = await withDatabasePool((pool) => getMigrationStatus(pool, MIGRATIONS));
  const pending = status.filter((entry) => entry.appliedAt === null);
  console.log(
    `数据库迁移状态：共 ${status.length} 个，已应用 ${status.length - pending.length} 个，待执行 ${pending.length} 个。`,
  );
  for (const entry of status) {
    const state =
      entry.appliedAt === null ? '待执行' : `已应用（${entry.appliedAt}）`;
    console.log(`  [${entry.appliedAt === null ? ' ' : 'x'}] ${entry.version} ${entry.name}  ${state}`);
  }
  return 0;
}

async function main(argv: string[]): Promise<number> {
  const [command = 'start', ...rest] = argv;

  if (command === '--help' || command === '-h' || command === 'help') {
    console.log(USAGE);
    return 0;
  }
  if (command === '--version' || command === '-v') {
    console.log(readVersion());
    return 0;
  }
  if (rest.length > 0) {
    throw new CliError(`未知参数：${rest.join(' ')}\n\n${USAGE}`);
  }

  if (command === 'start') {
    return runCombined();
  }
  if (command === 'server') {
    return runServer();
  }
  if (command === 'tui') {
    return runTuiOnly();
  }
  if (command === 'migrate') {
    return runMigrationCommand();
  }
  if (command === 'migrate:status') {
    return runMigrationStatusCommand();
  }
  throw new CliError(`未知命令：${command}\n\n${USAGE}`);
}

main(process.argv.slice(2))
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error: unknown) => {
    if (error instanceof CliError || error instanceof ConfigError) {
      console.error(`错误：${error.message}`);
    } else {
      console.error('发生未预期的错误：', error);
    }
    process.exitCode = 1;
  });
