import { EventEmitter } from 'node:events';

import { MAX_TRACKED_PROCESSES } from '@constants';
import { createLifecycle, signalOwnedGroup } from '@services/command/lifecycle';
import type { Scheduler } from '@services/command/types';
import { startCollection } from '@services/sampling/collect';
import { createDiagnostics } from '@services/sampling/diagnostics';
import { createHistory } from '@services/sampling/history';
import type { ProcessSnapshot, SamplingBackend } from '@services/sampling/types';

import type { ChildProcess } from 'node:child_process';

const scheduler: Scheduler = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (timer) => clearTimeout(timer as NodeJS.Timeout),
};
const snapshot = (cpuTimeMs: number): ProcessSnapshot => ({
  processes: [
    {
      pid: 100001,
      ppid: process.pid,
      pgid: 100001,
      startId: 'start',
      cpuTimeMs,
      rssBytes: 100,
      state: 'R',
    },
  ],
  issues: [],
});

describe('controlled process lifecycle', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  it('keeps escalation alive after leader exit and preserves requested signal', async () => {
    const child = Object.assign(new EventEmitter(), { pid: 100001 }) as ChildProcess;
    const sent: string[] = [];
    const lifecycle = createLifecycle(
      child,
      scheduler,
      (_pid, signal) => {
        sent.push(String(signal));
      },
      () => {},
    );
    lifecycle.interrupt('SIGTERM');
    child.emit('exit', 0, null);
    await jest.advanceTimersByTimeAsync(1999);
    expect(sent).toEqual(['SIGTERM']);
    await jest.advanceTimersByTimeAsync(1);
    await lifecycle.waitForStop();
    expect(sent).toEqual(['SIGTERM', 'SIGKILL']);
    expect(lifecycle.termination()).toEqual({
      interrupted: true,
      requestedSignal: 'SIGTERM',
      escalated: true,
    });
    lifecycle.dispose();
    lifecycle.dispose();
    expect(jest.getTimerCount()).toBe(0);
  });
  it('accelerates repeated interrupts and disposes idempotently', async () => {
    const child = Object.assign(new EventEmitter(), { pid: 100001 }) as ChildProcess;
    const sent: string[] = [];
    const lifecycle = createLifecycle(
      child,
      scheduler,
      (_pid, signal) => {
        sent.push(String(signal));
      },
      () => {},
    );
    lifecycle.interrupt('SIGINT');
    lifecycle.interrupt('SIGTERM');
    lifecycle.interrupt('SIGINT');
    await lifecycle.waitForStop();
    expect(sent).toEqual(['SIGINT', 'SIGKILL']);
    expect(lifecycle.termination().requestedSignal).toBe('SIGINT');
    lifecycle.dispose();
    expect(jest.getTimerCount()).toBe(0);
  });
  it.each([0, 1, -10, process.pid, 1.5, NaN])('rejects unsafe group %s', (pid) => {
    expect(() => signalOwnedGroup(pid, 'SIGTERM')).toThrow('Unsafe');
  });
  it('revokes group authority on ESRCH and never signals it again', async () => {
    const child = Object.assign(new EventEmitter(), { pid: 100001 }) as ChildProcess;
    const send = jest.fn(() => false);
    const lifecycle = createLifecycle(child, scheduler, send, () => {});
    lifecycle.interrupt('SIGINT');
    await lifecycle.waitForStop();
    lifecycle.interrupt('SIGTERM');
    await jest.advanceTimersByTimeAsync(3000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(lifecycle.termination().escalated).toBe(false);
    lifecycle.dispose();
    expect(jest.getTimerCount()).toBe(0);
  });
  it('suppresses signals if an exited leader has a replacement group identity', async () => {
    const child = Object.assign(new EventEmitter(), { pid: 100001 }) as ChildProcess;
    const send = jest.fn();
    const lifecycle = createLifecycle(
      child,
      scheduler,
      send,
      () => {},
      async () => false,
    );
    lifecycle.interrupt('SIGTERM');
    await lifecycle.waitForStop();
    await jest.advanceTimersByTimeAsync(3000);
    expect(send).not.toHaveBeenCalled();
    expect(lifecycle.termination().escalated).toBe(false);
    lifecycle.dispose();
  });
});

describe('serial resource collection', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
  it('prioritizes readable group identities over read gaps within the tracking bound', async () => {
    const root = snapshot(0).processes[0]!;
    let current: ProcessSnapshot = {
      processes: [root, { ...root, pid: 100002 }, { ...root, pid: 100003 }],
      issues: [],
    };
    const collection = startCollection({
      backend: {
        name: 'linux-proc',
        preflight: async () => {},
        dispose: async () => {},
        snapshot: async () => current,
      },
      pid: root.pid,
      started: 0,
      intervalMs: 100,
      now: () => Date.now(),
      scheduler,
      history: createHistory(2),
      diagnostics: createDiagnostics(),
    });
    await jest.advanceTimersByTimeAsync(0);
    expect(collection.groupIdentity().members.get(100003)).toBe('start');
    current = {
      processes: [
        root,
        { ...root, pid: 100002, startId: 'replacement' },
        ...Array.from({ length: MAX_TRACKED_PROCESSES - 2 }, (_, index) => ({
          ...root,
          pid: 200000 + index,
        })),
      ],
      issues: [{ pid: 100003, kind: 'read' }],
    };
    await jest.advanceTimersByTimeAsync(100);
    await collection.stop();
    const members = collection.groupIdentity().members;
    expect(members.size).toBe(MAX_TRACKED_PROCESSES);
    expect(members.get(100002)).toBe('replacement');
    expect(members.has(100003)).toBe(false);
    expect(members.has(200000 + MAX_TRACKED_PROCESSES - 3)).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });
  it('never overlaps snapshots and discards a snapshot completing after stop', async () => {
    let finish!: (value: ProcessSnapshot) => void;
    let active = 0;
    let calls = 0;
    const backend: SamplingBackend = {
      name: 'darwin-ps',
      preflight: async () => {},
      dispose: async () => {},
      snapshot: async () => {
        calls += 1;
        active += 1;
        expect(active).toBe(1);
        const result = await new Promise<ProcessSnapshot>((resolve) => {
          finish = resolve;
        });
        active -= 1;
        return result;
      },
    };
    const history = createHistory(2);
    const collection = startCollection({
      backend,
      pid: 100001,
      started: 0,
      intervalMs: 100,
      now: () => Date.now(),
      scheduler,
      history,
      diagnostics: createDiagnostics(),
    });
    await jest.advanceTimersByTimeAsync(500);
    expect(calls).toBe(1);
    const stopped = collection.stop();
    finish(snapshot(1));
    await stopped;
    expect(history.finish(500).history.collected).toBe(0);
    expect(collection.groupIdentity().rootIdentity).toBeUndefined();
    expect(collection.groupIdentity().members.size).toBe(0);
    expect(jest.getTimerCount()).toBe(0);
  });
  describe('a snapshot in flight when the target ends', () => {
    const inFlight = () => {
      let settleRead!: {
        resolve: (value: ProcessSnapshot) => void;
        reject: (cause: Error) => void;
      };
      let calls = 0;
      const backend: SamplingBackend = {
        name: 'darwin-ps',
        preflight: async () => {},
        dispose: async () => {},
        snapshot: () => {
          calls += 1;
          if (calls === 1) return Promise.resolve(snapshot(0));
          return new Promise<ProcessSnapshot>((resolve, reject) => {
            settleRead = { resolve, reject };
          });
        },
      };
      const history = createHistory(10);
      const diagnostics = createDiagnostics();
      const collection = startCollection({
        backend,
        pid: 100001,
        started: 0,
        intervalMs: 100,
        now: () => Date.now(),
        scheduler,
        history,
        diagnostics,
      });
      return { collection, history, diagnostics, read: () => settleRead };
    };
    beforeEach(() => jest.setSystemTime(0));

    it('is kept when it still saw the live root, counting collection only until the end', async () => {
      const { collection, history, diagnostics, read } = inFlight();
      await jest.advanceTimersByTimeAsync(115);
      const finished = collection.finish(115);
      await jest.advanceTimersByTimeAsync(5);
      read().resolve(snapshot(100));
      await finished;
      const result = history.finish(115);
      expect(result.samples).toHaveLength(2);
      expect(result.samples[1]).toMatchObject({
        elapsedMs: 100,
        intervalMs: 100,
        observedCpuPercent: 100,
        observedRssBytes: 100,
        collectionDurationMs: 15,
        cpuQuality: 'complete',
      });
      expect(result.summary.cpuCoveredMs).toBe(100);
      expect(result.summary.cpuCoverageRatio).toBeCloseTo(100 / 115);
      expect(diagnostics.values()).toEqual([]);
      await collection.stop();
      expect(jest.getTimerCount()).toBe(0);
    });

    it.each([
      ['gone', { processes: [], issues: [] }],
      ['a zombie', { processes: [{ ...snapshot(100).processes[0]!, state: 'Z' }], issues: [] }],
      [
        'another process reusing its PID',
        { processes: [{ ...snapshot(100).processes[0]!, startId: 'replacement' }], issues: [] },
      ],
    ] satisfies [string, ProcessSnapshot][])(
      'is dropped without lowering quality when the root is %s',
      async (_state, late) => {
        const { collection, history, diagnostics, read } = inFlight();
        await jest.advanceTimersByTimeAsync(115);
        const finished = collection.finish(115);
        read().resolve(late);
        await finished;
        const result = history.finish(115);
        expect(result.samples).toHaveLength(1);
        expect(result.summary.cpuCoveredMs).toBe(0);
        expect(result.rssQuality).toBe('complete');
        expect(diagnostics.values()).toEqual([]);
        expect(jest.getTimerCount()).toBe(0);
      },
    );

    it('is dropped silently when the read fails', async () => {
      const { collection, history, diagnostics, read } = inFlight();
      await jest.advanceTimersByTimeAsync(115);
      const finished = collection.finish(115);
      read().reject(new Error('backend failure'));
      await finished;
      expect(history.finish(115).samples).toHaveLength(1);
      expect(diagnostics.values()).toEqual([]);
      expect(jest.getTimerCount()).toBe(0);
    });

    it('is still canceled by a later stop', async () => {
      const { collection, history, read } = inFlight();
      await jest.advanceTimersByTimeAsync(115);
      void collection.finish(115);
      const stopped = collection.stop();
      read().resolve(snapshot(100));
      await stopped;
      expect(history.finish(115).samples).toHaveLength(1);
    });
  });
  it('degrades snapshot failure and establishes CPU baseline again', async () => {
    let calls = 0;
    jest.setSystemTime(0);
    const backend: SamplingBackend = {
      name: 'darwin-ps',
      preflight: async () => {},
      dispose: async () => {},
      snapshot: async () => {
        calls += 1;
        if (calls === 2) throw new Error('backend failure');
        return snapshot(calls * 100);
      },
    };
    const history = createHistory(10);
    const diagnostics = createDiagnostics();
    const collection = startCollection({
      backend,
      pid: 100001,
      started: 0,
      intervalMs: 100,
      now: () => Date.now(),
      scheduler,
      history,
      diagnostics,
    });
    await jest.advanceTimersByTimeAsync(300);
    await collection.stop();
    const result = history.finish(300);
    expect(result.samples.map((sample) => sample.observedCpuPercent)).toEqual([
      null,
      null,
      null,
      100,
    ]);
    expect(result.samples[1]?.observedRssBytes).toBeNull();
    expect(diagnostics.values().some((item) => item.code === 'SNAPSHOT_FAILED')).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });
});
