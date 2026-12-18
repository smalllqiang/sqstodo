import type { Server } from 'node:http';
import { validateApiToken } from '../auth.js';
import { DEFAULT_DATABASE_URL } from '../config.js';
import { createTodoServer } from './http-server.js';
import { TodoStore } from './todo-store.js';

export interface StartTodoServerOptions {
  apiToken: string;
  host?: string;
  port?: number;
  databaseUrl?: string;
  onError?: (error: unknown) => void;
}

export interface StartedTodoServer {
  server: Server;
  store: TodoStore;
  host: string;
  port: number;
  url: string;
  close(): Promise<void>;
}

function hostForUrl(host: string): string {
  if (host === '0.0.0.0') {
    return '127.0.0.1';
  }
  if (host === '::') {
    return '[::1]';
  }
  return host.includes(':') ? `[${host}]` : host;
}

export async function startTodoServer(
  options: StartTodoServerOptions,
): Promise<StartedTodoServer> {
  validateApiToken(options.apiToken);
  const host = options.host ?? '127.0.0.1';
  const port = options.port ?? 3000;
  const databaseUrl = options.databaseUrl ?? DEFAULT_DATABASE_URL;

  const store = await TodoStore.open({ connectionString: databaseUrl });
  const server = createTodoServer(store, {
    apiToken: options.apiToken,
    ...(options.onError === undefined ? {} : { onError: options.onError }),
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const handleError = (error: Error): void => {
        server.off('listening', handleListening);
        reject(error);
      };
      const handleListening = (): void => {
        server.off('error', handleError);
        resolve();
      };
      server.once('error', handleError);
      server.once('listening', handleListening);
      server.listen(port, host);
    });
  } catch (error) {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await store.close();
    throw error;
  }

  const address = server.address();
  if (address === null || typeof address === 'string') {
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
    await store.close();
    throw new Error('无法确定后端监听地址');
  }

  let closed = false;
  return {
    server,
    store,
    host,
    port: address.port,
    url: `http://${hostForUrl(host)}:${address.port}`,
    async close(): Promise<void> {
      if (closed) {
        return;
      }
      closed = true;
      let forceTimer: NodeJS.Timeout | undefined;
      try {
        await new Promise<void>((resolve, reject) => {
          // Idle keep-alive sockets are closed by server.close(); if a client
          // stalls an active request, do not let shutdown hang forever.
          forceTimer = setTimeout(() => {
            server.closeAllConnections();
          }, 2000);
          forceTimer.unref();
          server.close((error) => {
            if (error !== undefined) {
              reject(error);
              return;
            }
            resolve();
          });
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
          await store.close();
          throw error;
        }
      } finally {
        if (forceTimer !== undefined) {
          clearTimeout(forceTimer);
        }
      }
      await store.close();
    },
  };
}
