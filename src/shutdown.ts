export type ShutdownSignal = 'SIGINT' | 'SIGTERM';

export interface SignalSource {
  on(signal: ShutdownSignal, listener: () => void): unknown;
  off(signal: ShutdownSignal, listener: () => void): unknown;
}

export interface ShutdownController {
  readonly signal: AbortSignal;
  readonly shutdown: Promise<void>;
  receivedSignal(): ShutdownSignal | undefined;
  exitCode(): number;
  dispose(): void;
}

export function signalExitCode(signal: ShutdownSignal | undefined): number {
  if (signal === 'SIGINT') {
    return 130;
  }
  if (signal === 'SIGTERM') {
    return 143;
  }
  return 0;
}

export function createShutdownController(source: SignalSource = process): ShutdownController {
  const abortController = new AbortController();
  let received: ShutdownSignal | undefined;
  let resolveShutdown: (() => void) | undefined;
  const shutdown = new Promise<void>((resolve) => {
    resolveShutdown = resolve;
  });

  const requestShutdown = (signal: ShutdownSignal): void => {
    if (received !== undefined) {
      return;
    }
    received = signal;
    abortController.abort();
    resolveShutdown?.();
  };

  const handleSigint = (): void => {
    requestShutdown('SIGINT');
  };
  const handleSigterm = (): void => {
    requestShutdown('SIGTERM');
  };

  source.on('SIGINT', handleSigint);
  source.on('SIGTERM', handleSigterm);

  return {
    signal: abortController.signal,
    shutdown,
    receivedSignal: () => received,
    exitCode: () => signalExitCode(received),
    dispose: () => {
      source.off('SIGINT', handleSigint);
      source.off('SIGTERM', handleSigterm);
    },
  };
}
