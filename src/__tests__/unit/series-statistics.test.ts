import { reportResult } from '@fixtures/report-result';
import type { SeriesAttempt } from '@model/series';
import { seriesStatistics } from '@services/series/statistics';

const attempt = (durationMs: number, index: number): SeriesAttempt => ({
  phase: 'measured',
  index,
  file: `run-${String(index).padStart(4, '0')}.json`,
  durationMs,
  observedCpuMs: durationMs / 2,
  maxObservedRssBytes: durationMs * 100,
  cpuQuality: 'complete',
  rssQuality: 'complete',
  cpuCoverageRatio: 0.9,
  rssCoverageRatio: 0.9,
  termination: reportResult().termination,
});

describe('descriptive series statistics', () => {
  it('reports sorted min, median and max without changing attempt order', () => {
    const attempts = [attempt(300, 1), attempt(100, 2), attempt(200, 3)];
    const before = structuredClone(attempts);
    expect(seriesStatistics(attempts).durationMs).toEqual({
      unit: 'ms',
      count: 3,
      excluded: 0,
      min: 100,
      median: 200,
      max: 300,
    });
    expect(attempts).toEqual(before);
    expect(seriesStatistics([attempt(300, 1), attempt(100, 2)]).durationMs.median).toBe(200);
  });

  it('excludes warmups and failures while evaluating metric quality independently', () => {
    const good = attempt(100, 1);
    const warmup = { ...attempt(1000, 1), phase: 'warmup' as const };
    const failed = { ...attempt(300, 2), termination: { ...good.termination, exitCode: 7 } };
    const partial = { ...attempt(200, 3), cpuQuality: 'partial' as const };
    const result = seriesStatistics([warmup, good, failed, partial]);
    expect(result.durationMs).toMatchObject({ count: 2, excluded: 1, median: 150 });
    expect(result.observedCpuMs).toMatchObject({ count: 1, excluded: 2, median: 50 });
    expect(result.maxObservedRssBytes).toMatchObject({ count: 2, excluded: 1, median: 15000 });
  });

  it('treats insufficient or unknown coverage as excluded, without inventing zeros', () => {
    const result = seriesStatistics([
      { ...attempt(100, 1), cpuCoverageRatio: 0.8999, rssCoverageRatio: null },
    ]);
    expect(result.durationMs.count).toBe(1);
    expect(result.observedCpuMs).toMatchObject({
      count: 0,
      excluded: 1,
      min: null,
      median: null,
      max: null,
    });
    expect(result.maxObservedRssBytes.count).toBe(0);
    expect(seriesStatistics([]).durationMs).toMatchObject({ count: 0, excluded: 0, median: null });
  });
});
