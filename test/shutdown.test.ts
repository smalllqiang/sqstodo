import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createShutdownController,
  signalExitCode,
  type ShutdownSignal,
  type SignalSource,
} from '../src/shutdown.js';

class FakeSignalSource implements SignalSource {
  private readonly listeners: Record<ShutdownSignal, Set<() => void>> = {
    SIGINT: new Set(),
    SIGTERM: new Set(),
  };

  on(signal: ShutdownSignal, listener: () => void): this {
    this.listeners[signal].add(listener);
    return this;
  }

  off(signal: ShutdownSignal, listener: () => void): this {
    this.listeners[signal].delete(listener);
    return this;
  }

  emit(signal: ShutdownSignal): void {
    for (const listener of [...this.listeners[signal]]) {
      listener();
    }
  }

  listenerCount(signal: ShutdownSignal): number {
    return this.listeners[signal].size;
  }
}

test('SIGTERM aborts the controller, resolves shutdown and maps to exit code 143', async () => {
  const source = new FakeSignalSource();
  const controller = createShutdownController(source);

  assert.equal(controller.signal.aborted, false);
  assert.equal(controller.receivedSignal(), undefined);
  assert.equal(controller.exitCode(), 0);

  source.emit('SIGTERM');
  await controller.shutdown;

  assert.equal(controller.signal.aborted, true);
  assert.equal(controller.receivedSignal(), 'SIGTERM');
  assert.equal(controller.exitCode(), 143);

  // The first signal wins; a later different signal does not change the result.
  source.emit('SIGINT');
  assert.equal(controller.receivedSignal(), 'SIGTERM');
  assert.equal(controller.exitCode(), 143);

  controller.dispose();
  assert.equal(source.listenerCount('SIGINT'), 0);
  assert.equal(source.listenerCount('SIGTERM'), 0);
});

test('SIGINT maps to exit code 130 and signalExitCode handles no signal', async () => {
  const source = new FakeSignalSource();
  const controller = createShutdownController(source);
  try {
    source.emit('SIGINT');
    await controller.shutdown;
    assert.equal(controller.receivedSignal(), 'SIGINT');
    assert.equal(controller.exitCode(), 130);
  } finally {
    controller.dispose();
  }

  assert.equal(signalExitCode(undefined), 0);
  assert.equal(signalExitCode('SIGINT'), 130);
  assert.equal(signalExitCode('SIGTERM'), 143);
});
