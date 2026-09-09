import { EventEmitter, getEventListeners } from 'node:events';

import { runCommandWithDependencies } from '@services/command/run';
import type { RunDependencies } from '@services/command/types';
import type { SamplingBackend } from '@services/sampling/types';

import type { ChildProcess } from 'node:child_process';

const backend = (): SamplingBackend => ({
  name: 'darwin-ps',
  preflight: jest.fn(async () => {}),
  snapshot: jest.fn(async () => ({ processes: [], issues: [] })),
  dispose: jest.fn(async () => {}),
});

describe('injected command boundary', () => {
  it('fails preflight before starting command or clock', async () => {
    const os = backend();
    os.preflight = async () => {
      throw new Error('no ps');
    };
    const spawn = jest.fn();
    const now = jest.fn();
    await expect(
      runCommandWithDependencies({ program: 'node', args: [] }, {}, { backend: os, spawn, now }),
    ).rejects.toMatchObject({ code: 'ERR_RUN_CHART_PREFLIGHT' });
    expect(spawn).not.toHaveBeenCalled();
    expect(now).not.toHaveBeenCalled();
    expect(os.dispose).toHaveBeenCalledTimes(1);
  });
  it('aborts after preflight without spawning', async () => {
    const os = backend();
    const controller = new AbortController();
    os.preflight = async () => {
      controller.abort();
    };
    const spawn = jest.fn();
    await expect(
      runCommandWithDependencies(
        { program: 'node', args: [] },
        { signal: controller.signal },
        { backend: os, spawn },
      ),
    ).rejects.toMatchObject({ code: 'ERR_RUN_CHART_ABORTED' });
    expect(spawn).not.toHaveBeenCalled();
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    expect(os.dispose).toHaveBeenCalledTimes(1);
  });
  it('returns quick exit without invented samples and removes owned listeners', async () => {
    const os = backend();
    const controller = new AbortController();
    let clock = 0;
    const child = Object.assign(new EventEmitter(), {
      pid: 100001,
      exitCode: null,
      signalCode: null,
    }) as ChildProcess;
    const spawn: NonNullable<RunDependencies['spawn']> = (_program, args, options) => {
      expect(args).toEqual(['a b', '$(no shell)']);
      expect(options).toMatchObject({ detached: true, shell: false, stdio: 'inherit' });
      queueMicrotask(() => {
        child.emit('spawn');
        clock = 5;
        Object.assign(child, { exitCode: 7 });
        child.emit('exit', 7, null);
      });
      return child;
    };
    const result = await runCommandWithDependencies(
      { program: '/private/secret/node', args: ['a b', '$(no shell)'] },
      { signal: controller.signal },
      { backend: os, spawn, now: () => clock, wallNow: () => new Date('2026-01-01T00:00:00.000Z') },
    );
    expect(result.durationMs).toBe(5);
    expect(result.startedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(result.termination.exitCode).toBe(7);
    expect(result.samples).toEqual([]);
    expect(result.summary.averageCpuPercent).toBeNull();
    expect(result.commandLabel).toBe('node');
    expect(JSON.stringify(result)).not.toContain('secret');
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
    expect(child.eventNames()).toEqual([]);
    expect(os.dispose).toHaveBeenCalledTimes(1);
  });
  it.each([
    ['ENOENT', 'ERR_RUN_CHART_NOT_FOUND'],
    ['EACCES', 'ERR_RUN_CHART_NOT_EXECUTABLE'],
    ['EIO', 'ERR_RUN_CHART_SPAWN'],
  ])('maps spawn error %s and disposes resources', async (code, expected) => {
    const os = backend();
    const child = new EventEmitter() as ChildProcess;
    const spawn: NonNullable<RunDependencies['spawn']> = () => {
      queueMicrotask(() => child.emit('error', Object.assign(new Error('SECRET ARGS'), { code })));
      return child;
    };
    await expect(
      runCommandWithDependencies({ program: 'missing', args: [] }, {}, { backend: os, spawn }),
    ).rejects.toMatchObject({ code: expected });
    expect(child.eventNames()).toEqual([]);
    expect(os.dispose).toHaveBeenCalledTimes(1);
  });
});
