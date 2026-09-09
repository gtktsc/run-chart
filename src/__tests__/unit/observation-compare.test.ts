import { reportResult, reportSample } from '@fixtures/report-result';
import type { ObservationResult } from '@model/observation';
import { compareResults } from '@services/comparison/compare';
import { renderComparisonResult } from '@services/reporting/compare';
import { createHistory } from '@services/sampling/history';

const observed = (duration = 1000): ObservationResult => {
  const { termination: _termination, ...base } = reportResult();
  const history = createHistory(20_000);
  for (const elapsed of [0, duration / 4, duration / 2, (duration * 3) / 4, duration])
    history.add(
      reportSample(elapsed, elapsed === 0 ? null : 50, 1, elapsed === 0 ? null : duration / 4),
    );
  const result = history.finish(duration);
  return {
    ...base,
    durationMs: duration,
    kind: 'observation',
    target: { pid: 42, processId: 'a'.repeat(64) },
    observation: { reason: 'duration-elapsed', requestedDurationMs: duration },
    summary: result.summary,
    history: result.history,
    samples: result.samples,
    measurement: {
      ...base.measurement,
      cpuQuality: result.cpuQuality,
      rssQuality: result.rssQuality,
    },
  };
};

describe('observation comparisons', () => {
  it('preserves observation context without invented command termination', () => {
    const comparison = compareResults(observed(), observed());
    expect(comparison.baseline).not.toHaveProperty('termination');
    expect(comparison.baseline).toMatchObject({
      kind: 'observation',
      observation: { reason: 'duration-elapsed' },
    });
    const report = renderComparisonResult(comparison);
    expect(report).toContain('duration-elapsed');
    expect(report).not.toContain('exit 0');
    expect(comparison.check.status).toBe('disabled');
  });

  it('checks resources across completed equal observation windows, not window duration as workload time', () => {
    const options = {
      check: true,
      thresholds: { observedCpuMs: { absolute: 0 }, maxObservedRssBytes: { absolute: 0 } },
    };
    expect(compareResults(observed(), observed(), options).check.status).toBe('pass');
    const duration = compareResults(observed(), observed(), {
      check: true,
      thresholds: { durationMs: { absolute: 0 } },
    });
    expect(duration.check.status).toBe('inconclusive');
    expect(duration.check.metrics[0]?.reasons).toContainEqual(
      expect.objectContaining({ code: 'observation-duration' }),
    );
  });

  it('marks interrupted windows, different requested windows and mixed capture modes inconclusive', () => {
    const baseline = observed();
    const options = { check: true, thresholds: { observedCpuMs: { absolute: 0 } } };
    for (const candidate of [
      { ...baseline, observation: { ...baseline.observation, reason: 'requested-stop' as const } },
      observed(2000),
      reportResult(),
    ]) {
      const result = compareResults(baseline, candidate, options);
      expect(result.check.status).toBe('inconclusive');
    }
  });
});
