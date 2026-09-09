import type { RunResult } from '@model';
import { reportResult, reportSample } from '@fixtures/report-result';
import type { ComparisonOptions } from '@model/comparison';
import { compareResults } from '@services/comparison/compare';
import { createHistory } from '@services/sampling/history';

const completeRun = (
  durationMs = 1000,
  cpu: number | null = 100,
  rssMiB: number | null = 16,
  maxSamples = 20000,
): RunResult => {
  const history = createHistory(maxSamples);
  for (const index of [0, 1, 2, 3, 4])
    history.add(
      reportSample(
        (index * durationMs) / 4,
        index === 0 ? null : cpu,
        rssMiB,
        index === 0 ? null : durationMs / 4,
      ),
    );
  const collected = history.finish(durationMs);
  const fixture = reportResult();
  return {
    ...fixture,
    durationMs,
    samples: collected.samples,
    summary: collected.summary,
    history: collected.history,
    measurement: {
      ...fixture.measurement,
      maxSamples,
      cpuQuality: collected.cpuQuality,
      rssQuality: collected.rssQuality,
    },
  };
};

describe('structured comparison', () => {
  it('keeps raw units and full precision separately from presentation', () => {
    const comparison = compareResults(completeRun(), completeRun(1000.0001));
    expect(comparison.kind).toBe('comparison');
    expect(comparison.schemaVersion).toBe(1);
    expect(comparison.metrics.find(({ id }) => id === 'durationMs')).toMatchObject({
      unit: 'ms',
      baseline: 1000,
      candidate: 1000.0001,
    });
    expect(comparison.metrics.find(({ id }) => id === 'durationMs')!.delta).toBeGreaterThan(0);
    expect(comparison.check).toMatchObject({ status: 'disabled', exitCode: 0 });
  });

  it('validates input results and copies only public fields', () => {
    const baseline = { ...completeRun(), args: ['private'], env: { TOKEN: 'secret' } };
    const comparison = compareResults(baseline, completeRun());
    expect(JSON.stringify(comparison)).not.toMatch(/private|secret|TOKEN|"samples"/);
    expect(() => compareResults({ ...baseline, durationMs: -1 }, completeRun())).toThrow();
    expect(() => compareResults(baseline, null as unknown as RunResult)).toThrow();
  });

  it('treats history retention differences as descriptive while checking whole-run values', () => {
    const comparison = compareResults(completeRun(), completeRun(1000, 100, 16, 2));
    expect(comparison.compatibility.compatible).toBe(true);
    expect(comparison.compatibility.mismatches).toContainEqual(
      expect.objectContaining({ field: 'maxSamples', affectsCheck: false }),
    );
    expect(comparison.metrics.every(({ delta }) => delta === 0)).toBe(true);
  });

  it('keeps unavailable and zero-baseline changes explicit', () => {
    const comparison = compareResults(completeRun(1000, 0), completeRun());
    expect(comparison.metrics.find(({ id }) => id === 'observedCpuMs')).toMatchObject({
      baseline: 0,
      candidate: 1000,
      delta: 1000,
      changePercent: null,
    });
    const old = reportResult();
    expect(
      compareResults(old, old).metrics.find(({ id }) => id === 'averageRssBytes'),
    ).toMatchObject({ baseline: null, candidate: null, delta: null, changePercent: null });
  });
});

describe('explicit regression checks', () => {
  it('requires a strict unrounded increase and both specified tolerances', () => {
    const baseline = completeRun();
    const check = (duration: number, absolute: number, percent?: number) =>
      compareResults(baseline, completeRun(duration), {
        check: true,
        thresholds: { durationMs: { absolute, ...(percent === undefined ? {} : { percent }) } },
      }).check;
    expect(check(1100, 100)).toMatchObject({ status: 'pass', exitCode: 0 });
    expect(check(1000.0001, 0)).toMatchObject({ status: 'regression', exitCode: 3 });
    expect(check(1150, 100, 20).status).toBe('pass');
    expect(check(1250, 100, 20).status).toBe('regression');
    expect(check(900, 0, 0).status).toBe('pass');
  });

  it('evaluates quality and coverage only for requested metrics', () => {
    const partial = reportResult();
    expect(
      compareResults(partial, partial, { check: true, thresholds: { durationMs: { absolute: 0 } } })
        .check.status,
    ).toBe('pass');
    expect(
      compareResults(partial, partial, {
        check: true,
        thresholds: { observedCpuMs: { absolute: 0 } },
      }).check,
    ).toMatchObject({ status: 'inconclusive', exitCode: 4 });
    const covered = completeRun();
    const shortCoverage = {
      ...covered,
      durationMs: 2000,
      summary: { ...covered.summary, cpuCoverageRatio: 0.5 },
    };
    const options = {
      check: true,
      thresholds: { observedCpuMs: { absolute: 0 }, maxObservedRssBytes: { absolute: 0 } },
    };
    expect(
      compareResults(shortCoverage, shortCoverage, options).check.metrics.every(
        ({ status }) => status === 'inconclusive',
      ),
    ).toBe(true);
    expect(
      compareResults(shortCoverage, shortCoverage, { ...options, minCoverage: 0.5 }).check.status,
    ).toBe('pass');
  });

  it('uses absolute fallback for zero baselines and never invents a percentage', () => {
    const baseline = completeRun(1000, 0);
    const candidate = completeRun();
    const check = (threshold: { percent: number; absolute?: number }) =>
      compareResults(baseline, candidate, {
        check: true,
        thresholds: { observedCpuMs: threshold },
      }).check;
    expect(check({ percent: 1 }).status).toBe('inconclusive');
    expect(check({ absolute: 1000, percent: 1 }).status).toBe('pass');
    expect(check({ absolute: 999, percent: 1 }).status).toBe('regression');
  });

  it('does not let unavailable values or incomplete requested checks produce a pass', () => {
    const baseline = completeRun();
    const unavailable = completeRun(1100, null, null);
    const result = compareResults(baseline, unavailable, {
      check: true,
      thresholds: {
        durationMs: { absolute: 0 },
        observedCpuMs: { absolute: 0 },
        maxObservedRssBytes: { absolute: 0 },
      },
    });
    expect(result.check).toMatchObject({ status: 'inconclusive', exitCode: 4 });
    expect(result.check.metrics[0]!.status).toBe('regression');
    expect(result.check.metrics[1]!.reasons).toContainEqual(
      expect.objectContaining({ code: 'unavailable-metric' }),
    );
  });

  it('rejects failed runs and incompatible conditions while permitting evicted history', () => {
    const baseline = completeRun();
    const options = { check: true, thresholds: { durationMs: { absolute: 0 } } };
    for (const candidate of [
      { ...baseline, platform: 'darwin', backend: 'darwin-ps' as const },
      { ...baseline, arch: 'arm64' },
      { ...baseline, nodeVersion: 'v24.0.0' },
      { ...baseline, toolVersion: '0.2.0' },
      { ...baseline, measurement: { ...baseline.measurement, intervalMs: 100 } },
      { ...baseline, termination: { ...baseline.termination, exitCode: 7 } },
      {
        ...baseline,
        termination: {
          ...baseline.termination,
          interrupted: true,
          requestedSignal: 'SIGTERM' as const,
          timedOut: true,
        },
      },
    ]) {
      expect(compareResults(baseline, candidate, options).check.status).toBe('inconclusive');
      expect(compareResults(candidate, candidate).check.exitCode).toBe(0);
    }
    const failed = { ...baseline, termination: { ...baseline.termination, exitCode: 7 } };
    expect(compareResults(failed, failed, options).check.status).toBe('inconclusive');
    expect(compareResults(baseline, completeRun(1000, 100, 16, 2), options).check.status).toBe(
      'pass',
    );
  });

  it.each([
    null,
    [],
    { check: 1 },
    { check: true },
    { check: true, thresholds: {} },
    { thresholds: { durationMs: { absolute: 0 } } },
    { minCoverage: 0.5 },
    { check: true, unknown: 1 },
    { check: true, thresholds: { typo: { absolute: 0 } } },
    { check: true, thresholds: { durationMs: {} } },
    { check: true, thresholds: { durationMs: { absolute: -1 } } },
    { check: true, thresholds: { durationMs: { absolute: Infinity } } },
    { check: true, thresholds: { durationMs: { absolute: 0, typo: 1 } } },
    { check: true, thresholds: { durationMs: { percent: '5' } } },
    { check: true, minCoverage: NaN, thresholds: { durationMs: { absolute: 0 } } },
    { check: true, minCoverage: 1.1, thresholds: { durationMs: { absolute: 0 } } },
    { check: true, thresholds: { maxObservedRssBytes: { absolute: 0.5 } } },
  ])('rejects invalid check options %j', (options) => {
    expect(() =>
      compareResults(completeRun(), completeRun(), options as ComparisonOptions),
    ).toThrow();
  });
});
