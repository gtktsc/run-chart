import { EventEmitter } from 'node:events';

import { reportSample } from '@fixtures/report-result';
import type { RunDependencies } from '@services/command/types';
import { createLiveChannel } from '@services/observation/channel';
import { observeCommandWithDependencies } from '@services/observation/command';

import type { ChildProcess } from 'node:child_process';

const settle = () =>
  new Promise<void>((resolve) => {
    setImmediate(resolve);
  });

const commandHarness = (onSample?: RunDependencies['onSample']) => {
  const child = Object.assign(new EventEmitter(), {
    pid: 100001,
    exitCode: null,
    signalCode: null,
  }) as ChildProcess;
  let clock = 0;
  const timers = new Map<object, () => void>();
  const spawn = jest.fn(() => {
    queueMicrotask(() => child.emit('spawn'));
    return child;
  });
  const dependencies: RunDependencies = {
    backend: {
      name: 'linux-proc',
      preflight: async () => {},
      dispose: async () => {},
      snapshot: async () => ({
        processes: [
          {
            pid: 100001,
            ppid: process.pid,
            pgid: 100001,
            startId: 'original',
            cpuTimeMs: clock,
            rssBytes: 100,
            state: 'S',
          },
        ],
        issues: [],
      }),
    },
    spawn,
    now: () => clock,
    stdio: ['inherit', 7, 8],
    onSample,
    scheduler: {
      set: (callback) => {
        const key = {};
        timers.set(key, callback);
        return key;
      },
      clear: (key) => {
        timers.delete(key as object);
      },
    },
  };
  return {
    observation: observeCommandWithDependencies(
      { program: 'workload', args: [] },
      { intervalMs: 100 },
      dependencies,
    ),
    spawn,
    timers,
    tick: async () => {
      const [key, callback] = timers.entries().next().value!;
      timers.delete(key);
      clock += 100;
      callback();
      await settle();
    },
    exit: () => {
      Object.assign(child, { exitCode: 0 });
      child.emit('exit', 0, null);
    },
  };
};

describe('bounded live observations', () => {
  it('retains only the latest undelivered sample and counts skipped updates', async () => {
    const channel = createLiveChannel();
    for (let sequence = 1; sequence <= 10000; sequence++)
      channel.publish(reportSample(sequence, sequence, 1, 1), sequence);
    const iterator = channel.samples[Symbol.asyncIterator]();
    expect(await iterator.next()).toMatchObject({
      done: false,
      value: { sequence: 10000, skippedSinceLast: 9999, sample: { elapsedMs: 10000 } },
    });
    channel.publish(reportSample(10001, 0, 1, 1), 10001);
    expect(await iterator.next()).toMatchObject({ value: { skippedSinceLast: 0 } });
    channel.close();
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
  });

  it('delivers to a pending subscriber and retains the final sample after completion', async () => {
    const channel = createLiveChannel();
    const iterator = channel.samples[Symbol.asyncIterator]();
    const pending = iterator.next();
    channel.publish(reportSample(1, null, 1, null), 1);
    expect(await pending).toMatchObject({ value: { sequence: 1, skippedSinceLast: 0 } });
    channel.publish(reportSample(2, 0, 1, 1), 2);
    channel.close();
    expect(await iterator.next()).toMatchObject({ value: { sequence: 2 } });
    expect(await iterator.next()).toMatchObject({ done: true });
  });

  it('subscriber return closes only the channel and wakes a pending read', async () => {
    const channel = createLiveChannel();
    const iterator = channel.samples[Symbol.asyncIterator]();
    const pending = iterator.next();
    await iterator.return?.();
    expect(await pending).toMatchObject({ done: true });
    channel.publish(reportSample(1, null, 1, null), 1);
    expect(await iterator.next()).toMatchObject({ done: true });
  });

  it('rejects a second subscriber and concurrent pending reads without unbounded queues', async () => {
    const channel = createLiveChannel();
    const iterator = channel.samples[Symbol.asyncIterator]();
    expect(() => channel.samples[Symbol.asyncIterator]()).toThrow(/one subscriber/);
    const pending = iterator.next();
    await expect(iterator.next()).rejects.toThrow(/pending read/);
    channel.close();
    await pending;
  });

  it('does not expose a mutable sampling object to the subscriber', async () => {
    const channel = createLiveChannel();
    const sample = reportSample(1, null, 1, null);
    channel.publish(sample, 1);
    const result = await channel.samples[Symbol.asyncIterator]().next();
    expect(result.value.sample).not.toBe(sample);
    expect(Object.isFrozen(result.value.sample)).toBe(true);
    channel.close();
  });

  it('continues a command after subscriber return and a throwing artifact sink', async () => {
    const sequences: number[] = [];
    const test = commandHarness((sample, sequence) => {
      sequences.push(sequence);
      Object.assign(sample, { observedRssBytes: 999999 });
      throw new Error('sink failed');
    });
    await settle();
    const iterator = test.observation.samples[Symbol.asyncIterator]();
    expect(await iterator.next()).toMatchObject({
      value: { sequence: 1, sample: { observedRssBytes: 100 } },
    });
    await iterator.return?.();
    await test.tick();
    await test.tick();
    test.exit();
    const result = await test.observation.result;
    expect(sequences).toEqual([1, 2, 3]);
    expect(result.history.collected).toBe(3);
    expect(result.summary.maxObservedRssBytes).toBe(100);
    expect(result.measurement.diagnostics).toContainEqual({
      code: 'SAMPLE_SINK_FAILED',
      message: expect.any(String),
      count: 3,
    });
    expect(test.spawn).toHaveBeenCalledWith(
      'workload',
      [],
      expect.objectContaining({ stdio: ['inherit', 7, 8] }),
    );
    expect(test.timers.size).toBe(0);
  });

  it('never awaits an artifact observer and reports preflight failure via result', async () => {
    const test = commandHarness(() => new Promise<void>(() => {}));
    await settle();
    await test.tick();
    test.exit();
    expect((await test.observation.result).history.collected).toBe(2);
    const failed = observeCommandWithDependencies({ program: '', args: [] });
    await expect(failed.result).rejects.toMatchObject({ code: 'ERR_RUN_CHART_INVALID_ARGUMENT' });
    expect(await failed.samples[Symbol.asyncIterator]().next()).toMatchObject({ done: true });
  });
});
