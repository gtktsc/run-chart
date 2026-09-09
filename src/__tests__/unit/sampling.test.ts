import { MAX_TRACKED_PROCESSES } from '@constants';
import type { Sample } from '@model';
import { createAggregator } from '@services/sampling/aggregate';
import { createDiagnostics } from '@services/sampling/diagnostics';
import { createHistory } from '@services/sampling/history';
import { createProcessTree } from '@services/sampling/process-tree';
import type { ProcessReading, SelectedTree } from '@services/sampling/types';

const reading = (
  pid: number,
  cpuTimeMs: number | null,
  options: Partial<ProcessReading> = {},
): ProcessReading => ({
  pid,
  ppid: 1,
  pgid: 10,
  startId: `${pid}:start`,
  cpuTimeMs,
  rssBytes: 1024,
  state: 'S',
  ...options,
});
const tree = (...processes: ProcessReading[]): SelectedTree => ({ processes, partial: false });
const sample = (
  elapsedMs: number,
  cpu: number | null,
  intervalMs: number | null,
  rss = 1024,
): Sample => ({
  elapsedMs,
  intervalMs,
  observedCpuPercent: cpu,
  observedRssBytes: rss,
  observedProcessCount: 1,
  collectionDurationMs: 2,
  schedulingDelayMs: 0,
  cpuQuality: cpu === null ? 'unavailable' : 'complete',
  rssQuality: 'complete',
});

describe('CPU and RSS aggregation', () => {
  it('measures paired CPU components independently from rounded total CPU', () => {
    const aggregate = createAggregator();
    expect(
      aggregate.sample(tree(reading(10, 100, { cpuUserTimeMs: 70, cpuSystemTimeMs: 20 })), 0, 0, 0)
        .cpuBreakdown,
    ).toEqual({ userPercent: null, systemPercent: null, quality: 'unavailable' });
    const next = aggregate.sample(
      tree(reading(10, 220, { cpuUserTimeMs: 140, cpuSystemTimeMs: 60 })),
      200,
      0,
      0,
    );
    expect(next.observedCpuPercent).toBe(60);
    expect(next.cpuBreakdown).toEqual({ userPercent: 35, systemPercent: 20, quality: 'complete' });
  });

  it('rebaselines both CPU components after a missing or regressing component', () => {
    const aggregate = createAggregator();
    const observe = (elapsed: number, user: number, system: number | null) =>
      aggregate.sample(
        tree(reading(10, elapsed, { cpuUserTimeMs: user, cpuSystemTimeMs: system })),
        elapsed,
        0,
        0,
      );
    observe(0, 0, 0);
    expect(observe(100, 60, null)).toMatchObject({
      observedCpuPercent: 100,
      cpuBreakdown: { userPercent: null, systemPercent: null, quality: 'unavailable' },
    });
    expect(observe(200, 120, 80).cpuBreakdown?.quality).toBe('unavailable');
    expect(observe(300, 180, 70).cpuBreakdown?.quality).toBe('unavailable');
    expect(observe(400, 180, 70).cpuBreakdown).toEqual({
      userPercent: 0,
      systemPercent: 0,
      quality: 'complete',
    });
  });

  it('keeps comparable CPU components partial when another identity cannot compare', () => {
    const aggregate = createAggregator();
    aggregate.sample(tree(reading(10, 0, { cpuUserTimeMs: 0, cpuSystemTimeMs: 0 })), 0, 0, 0);
    const next = aggregate.sample(
      tree(
        reading(10, 100, { cpuUserTimeMs: 60, cpuSystemTimeMs: 40 }),
        reading(11, 9000, { cpuUserTimeMs: 8000, cpuSystemTimeMs: 1000 }),
      ),
      100,
      0,
      0,
    );
    expect(next.cpuBreakdown).toEqual({ userPercent: 60, systemPercent: 40, quality: 'partial' });
  });

  it('establishes baseline then reports multi-core CPU and real idle', () => {
    const aggregate = createAggregator();
    expect(aggregate.sample(tree(reading(10, 100)), 10, 1, 0).observedCpuPercent).toBeNull();
    expect(aggregate.sample(tree(reading(10, 600)), 260, 1, 0).observedCpuPercent).toBe(200);
    expect(aggregate.sample(tree(reading(10, 600)), 510, 1, 0).observedCpuPercent).toBe(0);
  });

  it('never charges new process cumulative CPU to current interval', () => {
    const aggregate = createAggregator();
    aggregate.sample(tree(reading(10, 0)), 0, 0, 0);
    const next = aggregate.sample(tree(reading(10, 100), reading(11, 9000)), 100, 0, 0);
    expect(next.observedCpuPercent).toBe(100);
    expect(next.cpuQuality).toBe('partial');
  });

  it('marks disappearing processes partial without subtracting whole trees', () => {
    const aggregate = createAggregator();
    aggregate.sample(tree(reading(10, 0), reading(11, 9000)), 0, 0, 0);
    const next = aggregate.sample(tree(reading(10, 100)), 100, 0, 0);
    expect(next.observedCpuPercent).toBe(100);
    expect(next.cpuQuality).toBe('partial');
  });

  it('resets baseline on PID reuse and negative counters', () => {
    const aggregate = createAggregator();
    aggregate.sample(tree(reading(10, 100)), 0, 0, 0);
    expect(
      aggregate.sample(tree(reading(10, 5000, { startId: 'replacement' })), 100, 0, 0)
        .observedCpuPercent,
    ).toBeNull();
    expect(
      aggregate.sample(tree(reading(10, 20, { startId: 'replacement' })), 200, 0, 0)
        .observedCpuPercent,
    ).toBeNull();
    expect(
      aggregate.sample(tree(reading(10, 70, { startId: 'replacement' })), 300, 0, 0)
        .observedCpuPercent,
    ).toBe(50);
  });

  it('requires another baseline after missing process metric or backend reset', () => {
    const aggregate = createAggregator();
    aggregate.sample(tree(reading(10, 10)), 0, 0, 0);
    aggregate.sample(tree(reading(10, null)), 100, 0, 0);
    expect(aggregate.sample(tree(reading(10, 500)), 200, 0, 0).observedCpuPercent).toBeNull();
    aggregate.reset();
    expect(aggregate.sample(tree(reading(10, 900)), 300, 0, 0).observedCpuPercent).toBeNull();
  });

  it('sums simultaneously observed RSS and preserves missing data', () => {
    const aggregate = createAggregator();
    expect(
      aggregate.sample(tree(reading(10, 0), reading(11, 0, { rssBytes: 2048 })), 0, 0, 0)
        .observedRssBytes,
    ).toBe(3072);
    const partial = aggregate.sample(
      tree(reading(10, 0), reading(11, 0, { rssBytes: null })),
      100,
      0,
      0,
    );
    expect(partial.observedRssBytes).toBe(1024);
    expect(partial.rssQuality).toBe('partial');
    expect(aggregate.sample(tree(), 200, 0, 0).observedRssBytes).toBeNull();
  });

  it('carries target visibility and collection timing into metric quality', () => {
    const aggregate = createAggregator();
    aggregate.sample(tree(reading(10, 0)), 0, 0, 0);
    const result = aggregate.sample({ processes: [reading(10, 10)], partial: true }, 100, 17, 6);
    expect(result).toMatchObject({
      observedCpuPercent: 10,
      cpuQuality: 'partial',
      rssQuality: 'partial',
      collectionDurationMs: 17,
      schedulingDelayMs: 6,
    });
  });
});

describe('process selection', () => {
  it('preserves known identities across an unattributed unreadable record', () => {
    const tracker = createProcessTree(10);
    const root = reading(10, 0);
    const child = reading(11, 0, { ppid: 10, pgid: 11 });
    tracker.select({ processes: [root, child], issues: [] });
    expect(
      tracker.select({ processes: [root], issues: [{ pid: null, kind: 'parse' }] }).partial,
    ).toBe(true);
    expect(
      tracker.select({ processes: [root, { ...child, ppid: 1 }], issues: [] }).processes,
    ).toHaveLength(2);
  });

  it('bounds readable and unreadable identities together', () => {
    const tracker = createProcessTree(10);
    const root = reading(10, 0);
    tracker.select({ processes: [root, reading(11, 0, { ppid: 10, pgid: 11 })], issues: [] });
    const selected = tracker.select({
      processes: [
        root,
        ...Array.from({ length: MAX_TRACKED_PROCESSES }, (_, index) => reading(1000000 + index, 0)),
      ],
      issues: [{ pid: 11, kind: 'permission' }],
    });
    expect(selected.partial).toBe(true);
    expect(selected.processes).toHaveLength(MAX_TRACKED_PROCESSES);
    expect(tracker.aliveCount()).toBeLessThanOrEqual(MAX_TRACKED_PROCESSES);
  });

  it('retains unreadable descendants until recovery without charging their missed CPU', () => {
    const tracker = createProcessTree(10);
    const aggregate = createAggregator();
    const root = reading(10, 0);
    const child = reading(11, 0, { ppid: 10, pgid: 11 });
    aggregate.sample(tracker.select({ processes: [root, child], issues: [] }), 0, 0, 0);
    for (const elapsed of [100, 200]) {
      const selected = tracker.select({
        processes: [root],
        issues: [{ pid: 11, kind: 'permission' }],
      });
      expect(selected.partial).toBe(true);
      expect(selected.processes).toHaveLength(1);
      aggregate.sample(selected, elapsed, 0, 0);
    }
    const recovered = tracker.select({
      processes: [root, { ...child, ppid: 1, cpuTimeMs: 9000 }],
      issues: [],
    });
    expect(recovered.processes.map(({ pid }) => pid)).toEqual([10, 11]);
    expect(aggregate.sample(recovered, 300, 0, 0)).toMatchObject({
      observedCpuPercent: 0,
      cpuQuality: 'partial',
    });
  });

  it.each(['absent', 'zombie', 'replacement'] as const)(
    'drops unreadable descendant identity after confirmed %s',
    (outcome) => {
      const tracker = createProcessTree(10);
      const root = reading(10, 0);
      const child = reading(11, 0, { ppid: 10, pgid: 11 });
      tracker.select({ processes: [root, child], issues: [] });
      tracker.select({ processes: [root], issues: [{ pid: 11, kind: 'read' }] });
      const returned = { ...child, ppid: 1 };
      tracker.select({
        processes: [
          root,
          ...(outcome === 'absent'
            ? []
            : [{ ...returned, ...(outcome === 'zombie' ? { state: 'Z' } : { startId: 'new' }) }]),
        ],
        issues: [],
      });
      expect(tracker.select({ processes: [root, returned], issues: [] }).processes).toEqual([root]);
    },
  );

  it('finds descendants, grandchildren and group members regardless of row order', () => {
    const tracker = createProcessTree(10);
    const selected = tracker.select({
      processes: [
        reading(12, 0, { ppid: 11, pgid: 12 }),
        reading(11, 0, { ppid: 10, pgid: 11 }),
        reading(20, 0),
        reading(10, 0),
        reading(99, 0, { pgid: 99 }),
      ],
      issues: [],
    });
    expect(selected.processes.map(({ pid }) => pid).sort((a, b) => a - b)).toEqual([
      10, 11, 12, 20,
    ]);
    expect(selected.partial).toBe(false);
  });

  it('retains observed live descendants across reparenting; drops stale identities', () => {
    const tracker = createProcessTree(10);
    tracker.select({
      processes: [reading(10, 0), reading(11, 0, { ppid: 10, pgid: 11 })],
      issues: [],
    });
    const reparented = tracker.select({
      processes: [reading(10, 1), reading(11, 1, { ppid: 1, pgid: 11 })],
      issues: [],
    });
    expect(reparented.processes).toHaveLength(2);
    const reused = tracker.select({
      processes: [reading(10, 2), reading(11, 0, { pgid: 11, startId: 'reused' })],
      issues: [],
    });
    expect(reused.processes.map(({ pid }) => pid)).toEqual([10]);
    expect(tracker.aliveCount()).toBe(1);
  });

  it('does not reacquire a reused root PID as the command', () => {
    const tracker = createProcessTree(10);
    tracker.select({ processes: [reading(10, 0)], issues: [] });
    const reused = tracker.select({
      processes: [reading(10, 0, { startId: 'reused' })],
      issues: [],
    });
    expect(reused.processes).toHaveLength(0);
    expect(reused.partial).toBe(true);
  });

  it('ignores zombies, monitor, helpers, and excluded descendant branches', () => {
    const tracker = createProcessTree(10, [77]);
    const result = tracker.select({
      processes: [
        reading(10, 0),
        reading(11, 0, { state: 'Z' }),
        reading(process.pid, 0),
        reading(77, 0),
        reading(78, 0, { ppid: 77 }),
      ],
      issues: [],
    });
    expect(result.processes.map(({ pid }) => pid)).toEqual([10]);
  });

  it('distinguishes unreadable known targets from unrelated permission failures', () => {
    const tracker = createProcessTree(10);
    tracker.select({
      processes: [reading(10, 0), reading(11, 0, { ppid: 10, pgid: 11 })],
      issues: [],
    });
    expect(
      tracker.select({ processes: [reading(10, 1)], issues: [{ pid: 11, kind: 'permission' }] })
        .partial,
    ).toBe(true);
    expect(
      tracker.select({ processes: [reading(10, 2)], issues: [{ pid: 99, kind: 'permission' }] })
        .partial,
    ).toBe(false);
  });

  it('keeps valid RSS complete when only the target CPU field is malformed', () => {
    const tracker = createProcessTree(10);
    const selected = tracker.select({
      processes: [reading(10, null)],
      issues: [{ pid: 10, kind: 'parse' }],
    });
    const result = createAggregator().sample(selected, 0, 0, 0);
    expect(result.cpuQuality).toBe('unavailable');
    expect(result.rssQuality).toBe('complete');
  });
});

describe('bounded run history', () => {
  it('retains component CPU, RSS integral, and collection statistics after eviction', () => {
    const history = createHistory(2);
    history.add({ ...sample(10, null, null, 100), collectionDurationMs: 10 });
    history.add({
      ...sample(110, 100, 100, 300),
      cpuBreakdown: { userPercent: 60, systemPercent: 30, quality: 'complete' },
      collectionDurationMs: 20,
      schedulingDelayMs: 5,
    });
    history.add({
      ...sample(410, 100, 300, 500),
      cpuBreakdown: { userPercent: 20, systemPercent: 10, quality: 'partial' },
      collectionDurationMs: 30,
      schedulingDelayMs: 15,
    });
    const result = history.finish(500);
    expect(result.summary.cpuBreakdown).toEqual({
      userMs: 120,
      systemMs: 60,
      coveredMs: 400,
      quality: 'partial',
    });
    expect(result.summary.rssAverage).toEqual({ bytes: 350, coveredMs: 400, quality: 'complete' });
    expect(result.summary.collection).toEqual({
      meanDurationMs: 20,
      maxDurationMs: 30,
      maxSchedulingDelayMs: 15,
    });
  });

  it('does not bridge unavailable RSS or CPU breakdown intervals', () => {
    const history = createHistory(10);
    history.add(sample(10, null, null, 1));
    history.add({ ...sample(110, 0, 100), observedRssBytes: null, rssQuality: 'unavailable' });
    history.add({
      ...sample(210, 0, 100, 2),
      cpuBreakdown: { userPercent: 0, systemPercent: 0, quality: 'complete' },
    });
    history.add({
      ...sample(310, 0, 100, 3),
      rssQuality: 'partial',
      cpuBreakdown: { userPercent: 0, systemPercent: 0, quality: 'complete' },
    });
    const result = history.finish(410);
    expect(result.summary.rssAverage).toEqual({ bytes: 2.5, coveredMs: 100, quality: 'partial' });
    expect(result.summary.cpuBreakdown).toEqual({
      userMs: 0,
      systemMs: 0,
      coveredMs: 200,
      quality: 'partial',
    });
  });

  it('keeps new averages and totals unavailable without comparable observations', () => {
    const history = createHistory(2);
    expect(history.finish(0).summary.collection).toEqual({
      meanDurationMs: null,
      maxDurationMs: null,
      maxSchedulingDelayMs: null,
    });
    history.add(sample(10, null, null, 100));
    expect(history.finish(100).summary).toMatchObject({
      cpuBreakdown: { userMs: null, systemMs: null, coveredMs: 0, quality: 'unavailable' },
      rssAverage: { bytes: null, coveredMs: 0, quality: 'unavailable' },
    });
  });

  it('keeps recent samples while statistics cover the full run', () => {
    const history = createHistory(2);
    history.add(sample(0, null, null, 10000));
    history.add(sample(100, 100, 100, 1000));
    history.add(sample(400, 200, 300, 2000));
    history.add(sample(500, 0, 100, 500));
    const result = history.finish(600);
    expect(result.samples.map(({ elapsedMs }) => elapsedMs)).toEqual([400, 500]);
    expect(result.summary).toMatchObject({
      averageCpuPercent: 140,
      maxCpuPercent: 200,
      maxObservedRssBytes: 10000,
      cpuCoveredMs: 500,
      cpuCoverageRatio: 500 / 600,
    });
    expect(result.history).toEqual({
      collected: 4,
      retained: 2,
      dropped: 2,
      fromElapsedMs: 400,
      toElapsedMs: 500,
    });
  });

  it('handles empty and unavailable runs without invented zero metrics', () => {
    const result = createHistory(2).finish(0);
    expect(result.summary.averageCpuPercent).toBeNull();
    expect(result.summary.maxObservedRssBytes).toBeNull();
    expect(result.cpuQuality).toBe('unavailable');
    expect(result.rssQuality).toBe('unavailable');
    expect(result.history.fromElapsedMs).toBeNull();
  });

  it('takes maximum simultaneous sum RSS rather than adding individual process maxima', () => {
    const history = createHistory(2);
    const aggregate = createAggregator();
    history.add(
      aggregate.sample(
        tree(reading(10, 0, { rssBytes: 100 }), reading(11, 0, { rssBytes: 1 })),
        0,
        0,
        0,
      ),
    );
    history.add(
      aggregate.sample(
        tree(reading(10, 0, { rssBytes: 1 }), reading(11, 0, { rssBytes: 100 })),
        100,
        0,
        0,
      ),
    );
    expect(history.finish(100).summary.maxObservedRssBytes).toBe(101);
  });

  it('reports partial intervals and data gaps independently of the first baseline', () => {
    const history = createHistory(2);
    history.add(sample(0, null, null));
    history.add({ ...sample(100, 100, 100), cpuQuality: 'partial', rssQuality: 'partial' });
    history.add(sample(200, null, 100));
    const result = history.finish(200);
    expect(result.summary.cpuPartialIntervals).toBe(1);
    expect(result.summary.rssPartialSamples).toBe(1);
    expect(result.cpuQuality).toBe('partial');
    expect(result.rssQuality).toBe('partial');
  });
});

it('deduplicates and bounds diagnostics', () => {
  const diagnostics = createDiagnostics();
  diagnostics.add('TARGET', 'Target unavailable.');
  diagnostics.add('TARGET', 'Target unavailable.');
  for (let index = 0; index < 100; index += 1) diagnostics.add(`OTHER_${index}`, 'Read failed.');
  expect(diagnostics.values().length).toBeLessThanOrEqual(32);
  expect(diagnostics.values()[0]?.count).toBe(2);
});
