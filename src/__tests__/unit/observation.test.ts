import { getEventListeners } from 'node:events';

import type { ObservationOptions } from '@model/observation';
import { observeProcessWithDependencies } from '@services/observation/process';
import { renderObservationReport } from '@services/reporting/observation';
import type { ProcessSnapshot } from '@services/sampling/types';
import {
  parseObservationResult,
  serializeObservationResult,
} from '@services/serialization/observation';

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
const snapshot = (cpu = 0, startId = 'original'): ProcessSnapshot => ({
  processes: [
    { pid: 100001, ppid: 1, pgid: 100001, startId, cpuTimeMs: cpu, rssBytes: 100, state: 'S' },
    {
      pid: 100002,
      ppid: 100001,
      pgid: 100001,
      startId: 'child',
      cpuTimeMs: cpu,
      rssBytes: 200,
      state: 'S',
    },
    {
      pid: 100003,
      ppid: 1,
      pgid: 100001,
      startId: 'unrelated',
      cpuTimeMs: cpu,
      rssBytes: 9000,
      state: 'S',
    },
  ],
  issues: [],
});
const harness = (options: ObservationOptions = {}) => {
  let clock = 0;
  let current = snapshot();
  const timers = new Map<object, { callback: () => void; delay: number }>();
  const backend = {
    name: 'linux-proc' as const,
    preflight: jest.fn(async () => {}),
    snapshot: jest.fn(async () => current),
    dispose: jest.fn(async () => {}),
  };
  const observation = observeProcessWithDependencies(
    { pid: 100001, durationMs: 500 },
    { intervalMs: 100, topProcesses: 2, ...options },
    {
      backend,
      now: () => clock,
      wallNow: () => new Date('2026-01-01T00:00:00.000Z'),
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
    },
  );
  return {
    observation,
    timers,
    backend,
    next: (value: ProcessSnapshot) => {
      current = value;
    },
    fire: async (delay: number, elapsed = delay) => {
      const [key, timer] = [...timers].find(([, timer]) => timer.delay === delay)!;
      timers.delete(key);
      clock += elapsed;
      timer.callback();
      await settle();
    },
  };
};

describe('non-owning process observation', () => {
  it('samples the target tree, excludes unrelated group peers, and stops only observation at its deadline', async () => {
    const kill = jest.spyOn(process, 'kill');
    try {
      const test = harness();
      await settle();
      test.next(snapshot(50));
      await test.fire(100);
      await test.fire(500);
      const result = await test.observation.result;
      expect(result.kind).toBe('observation');
      expect(result).not.toHaveProperty('termination');
      expect(result.observation.reason).toBe('duration-elapsed');
      expect(result.summary.maxObservedProcessCount).toBe(2);
      expect(result.summary.maxObservedRssBytes).toBe(300);
      expect(result.summary.maxCpuPercent).toBe(100);
      expect(result.target.processId).toMatch(/^[a-f0-9]{64}$/);
      expect(test.timers.size).toBe(0);
      expect(test.backend.dispose).toHaveBeenCalledTimes(1);
      expect(kill).not.toHaveBeenCalled();
      expect(parseObservationResult(serializeObservationResult(result))).toEqual(result);
      const report = renderObservationReport(result, { summary: true });
      expect(report).toContain('duration-elapsed');
      expect(report).not.toMatch(/exit 0|SIGKILL|interrupted by/);
    } finally {
      kill.mockRestore();
    }
  });

  it('rechecks early deadline callbacks and preserves the actual elapsed duration', async () => {
    const test = harness();
    let completed = false;
    void test.observation.result.then(() => {
      completed = true;
    });
    await settle();
    await test.fire(500, 498.25);
    expect(completed).toBe(false);
    expect([...test.timers.values()].map((timer) => timer.delay)).toContain(2);
    await test.fire(2, 1);
    expect(completed).toBe(false);
    expect([...test.timers.values()].map((timer) => timer.delay)).toContain(1);
    expect(test.backend.dispose).not.toHaveBeenCalled();
    await test.fire(1);
    const result = await test.observation.result;
    expect(result.observation.reason).toBe('duration-elapsed');
    expect(result.durationMs).toBe(500.25);
    expect(parseObservationResult(serializeObservationResult(result))).toEqual(result);
    expect(test.backend.dispose).toHaveBeenCalledTimes(1);
    expect(test.timers.size).toBe(0);
  });

  it('cancels a rescheduled deadline without signaling the target or restarting observation', async () => {
    const kill = jest.spyOn(process, 'kill');
    try {
      const controller = new AbortController();
      const test = harness({ signal: controller.signal });
      await settle();
      await test.fire(500, 499.25);
      const deadline = [...test.timers.values()].find((timer) => timer.delay === 1);
      expect(deadline).toBeDefined();
      controller.abort('SIGINT');
      deadline!.callback();
      const result = await test.observation.result;
      expect(result.observation.reason).toBe('requested-stop');
      expect(result.durationMs).toBe(499.25);
      expect(getEventListeners(controller.signal, 'abort')).toEqual([]);
      expect(test.backend.dispose).toHaveBeenCalledTimes(1);
      expect(test.timers.size).toBe(0);
      expect(kill).not.toHaveBeenCalled();
    } finally {
      kill.mockRestore();
    }
  });

  it('closes live consumption without stopping observation, and cancellation removes listeners', async () => {
    const controller = new AbortController();
    const test = harness({ signal: controller.signal });
    await settle();
    const iterator = test.observation.samples[Symbol.asyncIterator]();
    expect(await iterator.next()).toMatchObject({ value: { sequence: 1 } });
    await iterator.return?.();
    await test.fire(100);
    controller.abort('SIGINT');
    const result = await test.observation.result;
    expect(result.observation.reason).toBe('requested-stop');
    expect(result.history.collected).toBe(2);
    expect(getEventListeners(controller.signal, 'abort')).toEqual([]);
    expect(test.timers.size).toBe(0);
  });

  it.each(['target-exited', 'identity-changed'] as const)(
    'stops with %s without observing a replacement',
    async (reason) => {
      const test = harness();
      await settle();
      test.next(
        reason === 'target-exited' ? { processes: [], issues: [] } : snapshot(99999, 'reused'),
      );
      await test.fire(100);
      const result = await test.observation.result;
      expect(result.observation.reason).toBe(reason);
      expect(result.history.collected).toBe(1);
      expect(result.summary.maxCpuPercent).toBeNull();
    },
  );

  it('does not infer target exit from a read gap', async () => {
    const test = harness();
    await settle();
    test.next({ processes: [], issues: [{ pid: 100001, kind: 'permission' }] });
    await test.fire(100);
    test.next(snapshot(20));
    await test.fire(100);
    await test.fire(500);
    expect((await test.observation.result).observation.reason).toBe('duration-elapsed');
  });

  it('returns an unavailable observation if no initial target identity can be read', async () => {
    const test = harness();
    test.next({ processes: [], issues: [{ pid: 100001, kind: 'permission' }] });
    const result = await test.observation.result;
    expect(result.target.processId).toBeNull();
    expect(result.observation.reason).toBe('target-unavailable');
    expect(result.history.collected).toBe(0);
    expect(parseObservationResult(serializeObservationResult(result))).toEqual(result);
  });

  it('rejects invalid PID, duration, and pre-start cancellation without backend work', async () => {
    for (const target of [
      { pid: 0, durationMs: 100 },
      { pid: 42, durationMs: 0 },
      { pid: process.pid, durationMs: 100 },
    ]) {
      const observation = observeProcessWithDependencies(target);
      await expect(observation.result).rejects.toMatchObject({
        code: 'ERR_RUN_CHART_INVALID_ARGUMENT',
      });
      expect(await observation.samples[Symbol.asyncIterator]().next()).toMatchObject({
        done: true,
      });
    }
    const controller = new AbortController();
    controller.abort();
    const test = harness({ signal: controller.signal });
    await expect(test.observation.result).rejects.toMatchObject({ code: 'ERR_RUN_CHART_ABORTED' });
    expect(test.backend.preflight).not.toHaveBeenCalled();
  });

  it('rejects forged observation state instead of accepting a run termination', async () => {
    const test = harness();
    await settle();
    await test.fire(500);
    const result = await test.observation.result;
    expect(() =>
      parseObservationResult(JSON.stringify({ ...result, observation: { reason: 'exit 0' } })),
    ).toThrow();
    expect(() => parseObservationResult(JSON.stringify({ ...result, kind: 'run' }))).toThrow();
    expect(() =>
      parseObservationResult(
        JSON.stringify({
          ...result,
          target: { ...result.target, processId: null },
          observation: { reason: 'identity-changed' },
        }),
      ),
    ).toThrow();
  });
});
