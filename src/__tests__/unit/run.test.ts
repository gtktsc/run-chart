import { EventEmitter, getEventListeners } from 'node:events';

import { runCommandWithDependencies } from '@services/command/run';
import type { RunDependencies } from '@services/command/types';
import type { ProcessSnapshot, SamplingBackend } from '@services/sampling/types';
import { parseResult } from '@services/serialization/parse';
import { serializeResult } from '@services/serialization/serialize';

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
  describe('a command that exits while a snapshot is in flight', () => {
    const live = (cpuTimeMs: number): ProcessSnapshot => ({
      processes: [
        {
          pid: 100001,
          ppid: process.pid,
          pgid: 100001,
          startId: 'start',
          cpuTimeMs,
          rssBytes: 4096,
          state: 'R',
        },
      ],
      issues: [],
    });
    const settle = () =>
      new Promise<void>((resolve) => {
        setImmediate(resolve);
      });
    const harness = (snapshot: SamplingBackend['snapshot']) => {
      const os = { ...backend(), snapshot };
      const timers: (() => void)[] = [];
      const child = Object.assign(new EventEmitter(), {
        pid: 100001,
        exitCode: null,
        signalCode: null,
      }) as ChildProcess;
      let clock = 0;
      const result = runCommandWithDependencies(
        { program: 'node', args: [] },
        { intervalMs: 100 },
        {
          backend: os,
          spawn: () => {
            queueMicrotask(() => child.emit('spawn'));
            return child;
          },
          now: () => clock,
          scheduler: { set: (callback) => timers.push(callback), clear: () => {} },
        },
      );
      return {
        os,
        result,
        at: (time: number) => {
          clock = time;
        },
        fire: () => timers.shift()!(),
        exit: () => {
          Object.assign(child, { exitCode: 0 });
          child.emit('exit', 0, null);
        },
      };
    };

    it('keeps the snapshot when it still saw the live command', async () => {
      let release!: (snapshot: ProcessSnapshot) => void;
      const test = harness(
        jest
          .fn()
          .mockResolvedValueOnce(live(0))
          .mockImplementationOnce(
            () =>
              new Promise<ProcessSnapshot>((resolve) => {
                release = resolve;
              }),
          ),
      );
      await settle();
      test.at(100);
      test.fire();
      await settle();
      test.at(115);
      test.exit();
      await settle();
      test.at(120);
      release(live(100));
      const result = await test.result;
      expect(result.durationMs).toBe(115);
      expect(result.samples).toHaveLength(2);
      expect(result.samples[1]).toMatchObject({
        elapsedMs: 100,
        observedCpuPercent: 100,
        collectionDurationMs: 15,
      });
      expect(result.summary.cpuCoveredMs).toBe(100);
      expect(result.summary.cpuCoverageRatio).toBeCloseTo(100 / 115);
      expect(result.measurement).toMatchObject({ cpuQuality: 'complete', rssQuality: 'complete' });
      expect(parseResult(serializeResult(result))).toEqual(result);
      expect(test.os.dispose).toHaveBeenCalledTimes(1);
    });

    it('does not count the snapshot when the command was already gone', async () => {
      let release!: (snapshot: ProcessSnapshot) => void;
      const test = harness(
        jest
          .fn()
          .mockResolvedValueOnce(live(0))
          .mockImplementationOnce(
            () =>
              new Promise<ProcessSnapshot>((resolve) => {
                release = resolve;
              }),
          ),
      );
      await settle();
      test.at(100);
      test.fire();
      await settle();
      test.at(115);
      test.exit();
      await settle();
      release({ processes: [], issues: [] });
      const result = await test.result;
      expect(result.samples).toHaveLength(1);
      expect(result.summary.cpuCoveredMs).toBe(0);
      expect(result.summary.cpuCoverageRatio).toBe(0);
      expect(result.measurement.rssQuality).toBe('complete');
      expect(result.measurement.diagnostics.map(({ code }) => code)).toEqual(['CPU_UNAVAILABLE']);
    });

    it('saves a valid result when the only snapshot outlives a short command', async () => {
      let release!: (snapshot: ProcessSnapshot) => void;
      const test = harness(
        () =>
          new Promise<ProcessSnapshot>((resolve) => {
            release = resolve;
          }),
      );
      await settle();
      test.at(5);
      test.exit();
      await settle();
      test.at(20);
      release(live(0));
      const result = await test.result;
      expect(result.durationMs).toBe(5);
      expect(result.samples).toHaveLength(1);
      expect(result.samples[0]).toMatchObject({
        elapsedMs: 0,
        observedRssBytes: 4096,
        collectionDurationMs: 5,
      });
      expect(parseResult(serializeResult(result))).toEqual(result);
    });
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
