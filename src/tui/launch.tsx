import { render } from 'ink';
import { App } from './App.js';
import { TodoApiClient } from './api-client.js';

export interface LaunchTuiOptions {
  signal?: AbortSignal;
  apiToken: string;
}

export async function launchTui(
  apiBaseUrl: string,
  options: LaunchTuiOptions,
): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('交互式 TUI 需要在终端中运行');
  }

  const { signal } = options;
  if (signal?.aborted) {
    return;
  }

  const api = new TodoApiClient(apiBaseUrl, { apiToken: options.apiToken });
  let instance: ReturnType<typeof render> | undefined;
  const stop = (): void => {
    instance?.unmount();
  };

  signal?.addEventListener('abort', stop, { once: true });

  try {
    instance = render(<App api={api} apiBaseUrl={apiBaseUrl} />, {
      exitOnCtrlC: true,
      patchConsole: false,
      alternateScreen: process.env.TERM !== 'dumb',
    });
    if (signal?.aborted) {
      instance.unmount();
    }
    await instance.waitUntilExit();
  } finally {
    signal?.removeEventListener('abort', stop);
    try {
      instance?.unmount();
    } catch {
      // waitUntilExit() may have already unmounted the app.
    }
  }
}
