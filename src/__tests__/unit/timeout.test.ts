import { EventEmitter } from 'node:events';

import { runCommandWithDependencies } from '@services/command/run';
import type { RunDependencies } from '@services/command/types';

import type { ChildProcess } from 'node:child_process';

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

const harness = () => {
  const timers = new Map<object, { callback: () => void; delay: number }>();
  const child = Object.assign(new EventEmitter(), {
    pid: 100001,
    exitCode: null,
    signalCode: null,
  }) as ChildProcess;
  let interrupt: ((signal: 'SIGINT' | 'SIGTERM') => void) | undefined;
  let clock = 0;
  const dependencies: RunDependencies = {
    backend: {
      name: 'darwin-ps',
      preflight: async () => {},
      snapshot: async () => ({ processes: [], issues: [] }),
      dispose: async () => {},
    },
    now: () => clock,
    spawn: () => {
      queueMicrotask(() => child.emit('spawn'));
      return child;
    },
    scheduler: {
      set: (callback, delay) => {
        const key = {};
        timers.set(key, { callback, delay });
        return key;
      },
      clear: (key) => {
        timers.delete(key as object);
      },
    },
    signalGroup: jest.fn(() => true),
    subscribeInterrupt: (listener) => {
      interrupt = listener;
      return () => {
        interrupt = undefined;
      };
    },
  };
  return {
    child,
    timers,
    dependencies,
    signal: (signal: 'SIGINT' | 'SIGTERM') => interrupt?.(signal),
    exit: (code = 0) => {
      Object.assign(child, { exitCode: code });
      child.emit('exit', code, null);
    },
    fire: (delay: number) => {
      const entry = [...timers].find(([, timer]) => timer.delay === delay);
      expect(entry).toBeDefined();
      timers.delete(entry![0]);
      clock += delay;
      entry![1].callback();
    },
  };
};

describe('run timeout lifecycle', () => {
  it('times out through controlled SIGTERM cleanup and keeps actual leader exit', async () => {
    const test = harness();
    const result = runCommandWithDependencies(
      { program: 'node', args: [] },
      { timeoutMs: 40 },
      test.dependencies,
    );
    await settle();
    test.fire(40);
    await settle();
    expect(test.dependencies.signalGroup).toHaveBeenCalledWith(100001, 'SIGTERM');
    test.exit(0);
    await settle();
    test.fire(2000);
    expect((await result).termination).toMatchObject({
      timedOut: true,
      requestedSignal: 'SIGTERM',
      exitCode: 0,
      interrupted: true,
    });
    expect(test.timers.size).toBe(0);
  });
  it('clears timeout on natural leader exit without signaling', async () => {
    const test = harness();
    const result = runCommandWithDependencies(
      { program: 'node', args: [] },
      { timeoutMs: 40 },
      test.dependencies,
    );
    await settle();
    test.exit(7);
    expect((await result).termination).toMatchObject({ timedOut: false, exitCode: 7 });
    expect(test.timers.size).toBe(0);
    expect(test.dependencies.signalGroup).not.toHaveBeenCalled();
  });
  it('preserves an earlier external interrupt and cancels the run deadline', async () => {
    const test = harness();
    const result = runCommandWithDependencies(
      { program: 'node', args: [] },
      { timeoutMs: 40 },
      test.dependencies,
    );
    await settle();
    test.signal('SIGINT');
    await settle();
    expect([...test.timers.values()].some(({ delay }) => delay === 40)).toBe(false);
    test.exit();
    await settle();
    test.fire(2000);
    expect((await result).termination).toMatchObject({
      timedOut: false,
      requestedSignal: 'SIGINT',
    });
  });
  it('does not start a deadline during backend preflight', async () => {
    const test = harness();
    let release!: () => void;
    test.dependencies.backend!.preflight = () =>
      new Promise<void>((resolve) => {
        release = resolve;
      });
    const result = runCommandWithDependencies(
      { program: 'node', args: [] },
      { timeoutMs: 40 },
      test.dependencies,
    );
    await settle();
    expect(test.timers.size).toBe(0);
    release();
    await settle();
    test.exit();
    await result;
    expect(test.timers.size).toBe(0);
  });
  it('keeps timeout as first reason when a later SIGINT accelerates escalation', async () => {
    const test = harness();
    const result = runCommandWithDependencies(
      { program: 'node', args: [] },
      { timeoutMs: 40 },
      test.dependencies,
    );
    await settle();
    test.fire(40);
    await settle();
    test.signal('SIGINT');
    await settle();
    expect(test.dependencies.signalGroup).toHaveBeenCalledWith(100001, 'SIGKILL');
    test.exit();
    expect((await result).termination).toMatchObject({
      timedOut: true,
      requestedSignal: 'SIGTERM',
      escalated: true,
    });
    expect(test.timers.size).toBe(0);
  });
  it('cancels an armed deadline through the public AbortSignal option', async () => {
    const test = harness();
    const controller = new AbortController();
    const result = runCommandWithDependencies(
      { program: 'node', args: [] },
      { timeoutMs: 40, signal: controller.signal },
      test.dependencies,
    );
    await settle();
    controller.abort('SIGINT');
    await settle();
    expect([...test.timers.values()].some(({ delay }) => delay === 40)).toBe(false);
    test.exit();
    await settle();
    test.fire(2000);
    expect((await result).termination).toMatchObject({
      timedOut: false,
      requestedSignal: 'SIGINT',
    });
  });
});
