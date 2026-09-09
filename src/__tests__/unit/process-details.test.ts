import { reportResult } from '@fixtures/report-result';
import { createAggregator } from '@services/sampling/aggregate';
import { createHistory } from '@services/sampling/history';
import type { ProcessReading } from '@services/sampling/types';
import { normalizeRunOptions } from '@services/validation/options';
import { validateResult } from '@services/validation/result';

const reading = (
  pid: number,
  cpuTimeMs: number,
  rssBytes: number,
  startId = 'original',
): ProcessReading => ({
  pid,
  ppid: pid === 10 ? 1 : 10,
  pgid: 10,
  startId,
  cpuTimeMs,
  rssBytes,
  state: 'S',
});

describe('process contributors and peak evidence', () => {
  it('returns separate bounded CPU/RSS contributors with stable parent identities', () => {
    const aggregate = createAggregator(1);
    aggregate.sample(
      { processes: [reading(10, 0, 10), reading(11, 0, 100)], partial: false },
      0,
      0,
      0,
    );
    const next = aggregate.sample(
      { processes: [reading(10, 90, 10), reading(11, 10, 100)], partial: false },
      100,
      0,
      0,
    );
    expect(next.processes?.cpu).toHaveLength(1);
    expect(next.processes?.rss).toHaveLength(1);
    expect(next.processes?.cpu[0]).toMatchObject({ pid: 10, observedCpuPercent: 90 });
    expect(next.processes?.rss[0]).toMatchObject({ pid: 11, observedRssBytes: 100 });
    expect(next.processes?.rss[0]?.parentProcessId).toBe(next.processes?.cpu[0]?.processId);
    expect(next.processes?.cpu[0]?.processId).toMatch(/^[a-f0-9]{64}$/);
    const replaced = aggregate.sample(
      { processes: [reading(10, 900, 10, 'reused')], partial: false },
      200,
      0,
      0,
    );
    expect(replaced.processes?.rss[0]?.processId).not.toBe(next.processes?.cpu[0]?.processId);
    expect(replaced.processes?.cpu).toEqual([]);
  });

  it('keeps contributor collection opt-in and does not synthesize missing metrics', () => {
    expect(
      createAggregator().sample({ processes: [reading(10, 0, 10)], partial: false }, 0, 0, 0)
        .processes,
    ).toBeUndefined();
    const initial = createAggregator(2).sample(
      { processes: [reading(10, 0, 10)], partial: false },
      0,
      0,
      0,
    );
    expect(initial.processes?.cpu).toEqual([]);
    expect(initial.processes?.rss[0]).toMatchObject({
      observedCpuPercent: null,
      cpuQuality: 'unavailable',
    });
  });

  it('retains earliest peak time and contributors after history eviction', () => {
    const aggregate = createAggregator(1);
    const history = createHistory(2);
    for (const [elapsed, cpu, rss] of [
      [0, 0, 100],
      [100, 100, 200],
      [200, 200, 20],
      [300, 210, 10],
    ])
      history.add(
        aggregate.sample({ processes: [reading(10, cpu!, rss!)], partial: false }, elapsed!, 0, 0),
      );
    const result = history.finish(300);
    expect(result.history.dropped).toBe(2);
    expect(result.summary.peaks).toMatchObject({
      cpu: { elapsedMs: 100, value: 100, processes: [{ pid: 10 }] },
      rss: { elapsedMs: 100, value: 200, processes: [{ pid: 10 }] },
    });
  });

  it('bounds retained detail rows independently from numeric history', () => {
    const aggregate = createAggregator(1);
    const history = createHistory(20000);
    for (let index = 0; index < 10002; index++)
      history.add(
        aggregate.sample(
          { processes: [reading(10, index, 10)], partial: false },
          index * 100,
          0,
          0,
        ),
      );
    const result = history.finish(1000200);
    expect(result.samples).toHaveLength(10002);
    expect(result.samples[0]?.processes).toBeUndefined();
    expect(result.samples.at(-1)?.processes?.cpu).toHaveLength(1);
    expect(result.history.processDetailsDropped).toBeGreaterThan(0);
    expect(result.summary.peaks?.rss?.processes?.[0]?.pid).toBe(10);
  });

  it('bounds the explicit option and preserves its default absence', () => {
    expect(normalizeRunOptions({}).topProcesses).toBeUndefined();
    expect(normalizeRunOptions({ topProcesses: 100 }).topProcesses).toBe(100);
    for (const topProcesses of [0, 101, 1.5, NaN])
      expect(() => normalizeRunOptions({ topProcesses })).toThrow();
  });

  it('validates peak chronology and maximum consistency without inventing older fields', () => {
    const original = reportResult();
    expect(validateResult(original).summary.peaks).toBeUndefined();
    const withPeaks = {
      ...original,
      summary: {
        ...original.summary,
        peaks: {
          cpu: { elapsedMs: 250, value: 240 },
          rss: { elapsedMs: 750, value: 48 * 1024 * 1024 },
        },
      },
    };
    expect(validateResult(withPeaks).summary.peaks).toEqual(withPeaks.summary.peaks);
    expect(() =>
      validateResult({
        ...withPeaks,
        summary: {
          ...withPeaks.summary,
          peaks: { ...withPeaks.summary.peaks, cpu: { elapsedMs: 500, value: 240 } },
        },
      }),
    ).toThrow();
    expect(() =>
      validateResult({
        ...withPeaks,
        summary: {
          ...withPeaks.summary,
          peaks: { ...withPeaks.summary.peaks, cpu: { elapsedMs: 250, value: 241 } },
        },
      }),
    ).toThrow();
  });
});
