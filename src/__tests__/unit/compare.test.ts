import { reportResult } from '@fixtures/report-result';
import { compareResults } from '@services/comparison/compare';
import { renderComparison, renderComparisonResult } from '@services/reporting/compare';

const row = (output: string, metric: string): string =>
  output.split('\n').find((line) => line.startsWith(metric)) ?? '';

describe('saved result comparison', () => {
  it('compares whole-run values with signed absolute and percentage changes', () => {
    const baseline = reportResult();
    const candidate = {
      ...baseline,
      commandLabel: 'candidate',
      durationMs: 1500,
      summary: {
        ...baseline.summary,
        averageCpuPercent: 80,
        maxCpuPercent: 120,
        maxObservedRssBytes: 24 * 1024 ** 2,
        maxObservedProcessCount: 3,
        rssAverage: { bytes: 16 * 1024 ** 2, coveredMs: 250, quality: 'partial' as const },
      },
    };
    const output = renderComparison(baseline, candidate);
    expect(row(output, 'Duration (s)')).toMatch(/1\.000\s+1\.500\s+\+0\.500\s+\+50\.0%/);
    expect(row(output, 'Observed CPU time (s)')).toMatch(/0\.800\s+0\.400\s+-0\.400\s+-50\.0%/);
    expect(row(output, 'Average CPU (%)')).toMatch(/160\.0\s+80\.0\s+-80\.0\s+-50\.0%/);
    expect(row(output, 'Max sum RSS (MiB)')).toMatch(/48\.000\s+24\.000\s+-24\.000\s+-50\.0%/);
    expect(row(output, 'Max processes')).toMatch(/2\s+3\s+\+1\s+\+50\.0%/);
    expect(row(output, 'Average sum RSS (MiB)')).toContain('unavailable');
    expect(output).toContain(
      'Descriptive comparison only; no statistical significance is implied.',
    );
    expect(output).toContain('CPU coverage: 0.500 s / 1.000 s (50.0%)');
  });

  it('does not invent deltas for unavailable metrics or percentages for zero baselines', () => {
    const result = reportResult();
    const baseline = {
      ...result,
      durationMs: 0,
      summary: {
        ...result.summary,
        averageCpuPercent: null,
        maxCpuPercent: null,
        cpuCoveredMs: 0,
        maxObservedProcessCount: 0,
      },
    };
    const output = renderComparison(baseline, result);
    expect(row(output, 'Duration (s)')).toMatch(/0\.000\s+1\.000\s+\+1\.000\s+unavailable/);
    expect(row(output, 'Average CPU (%)')).toMatch(
      /unavailable\s+160\.0\s+unavailable\s+unavailable/,
    );
    expect(output).not.toMatch(/NaN|Infinity|undefined/);
  });

  it('shows termination and compatibility warnings without executing or leaking unknown fields', () => {
    const baseline = reportResult();
    const candidate = {
      ...baseline,
      commandLabel: '\x1b]52;c;secret\x07candidate\n',
      platform: 'darwin',
      arch: 'arm64',
      backend: 'darwin-ps' as const,
      toolVersion: '0.2.0',
      nodeVersion: 'v24.0.0',
      measurement: { ...baseline.measurement, intervalMs: 100, maxSamples: 2 },
      termination: { ...baseline.termination, exitCode: 1 },
      args: ['private argument'],
    };
    const original = JSON.stringify(candidate);
    const output = renderComparison(baseline, candidate);
    expect(output).toContain('Candidate: candidate');
    expect(output).toContain('Result: exit 1');
    for (const field of [
      'platform',
      'architecture',
      'backend',
      'tool version',
      'Node version',
      'sampling interval',
      'history limit',
    ])
      expect(output.replace(/\s+/g, ' ')).toContain(field);
    expect(output).toContain('Warning: termination outcomes differ.');
    expect(output).toContain('Warning: partial observations');
    expect(output).not.toMatch(/\x1b|secret|private argument/);
    expect(JSON.stringify(candidate)).toBe(original);
  });

  it('shows values that differ only by floating-point rounding as equal', () => {
    const baseline = reportResult();
    const candidate = {
      ...baseline,
      summary: { ...baseline.summary, averageCpuPercent: 160 + 2 ** -45 },
    };
    const comparison = compareResults(baseline, candidate);
    const cpuTime = comparison.metrics.find(({ id }) => id === 'observedCpuMs')!;
    expect(cpuTime.delta).toBeGreaterThan(0);
    expect(cpuTime.delta).toBeLessThan(1e-9);
    const text = renderComparisonResult(comparison);
    expect(row(text, 'Observed CPU time (s)')).toMatch(/0\.800\s+0\.800\s+0\.000\s+0\.0%/);
    expect(row(text, 'Average CPU (%)')).toMatch(/160\.0\s+160\.0\s+0\.0\s+0\.0%/);
    const markdown = renderComparisonResult(comparison, 'markdown');
    expect(markdown).toContain('| 0.800 | 0.800 | 0.000 | 0.0% |');
    for (const output of [text, markdown]) expect(output).not.toMatch(/\de-\d/);
    expect(JSON.parse(renderComparisonResult(comparison, 'json')).metrics).toEqual(
      comparison.metrics,
    );
  });

  it('still shows a real difference smaller than the displayed precision', () => {
    const baseline = reportResult();
    const candidate = {
      ...baseline,
      summary: { ...baseline.summary, maxCpuPercent: baseline.summary.maxCpuPercent! + 0.0007 },
    };
    expect(row(renderComparison(baseline, candidate), 'Max CPU (%)')).toMatch(
      /240\.0\s+240\.0\s+\+7\.00e-4\s+\+2\.92e-4%/,
    );
  });

  it('keeps finite extreme values readable and bounds terminal lines', () => {
    const result = reportResult();
    const baseline = {
      ...result,
      commandLabel: '界'.repeat(256),
      durationMs: Number.MAX_SAFE_INTEGER,
      summary: { ...result.summary, averageCpuPercent: Number.MIN_VALUE },
    };
    const candidate = {
      ...result,
      summary: { ...result.summary, averageCpuPercent: Number.MAX_SAFE_INTEGER },
    };
    const output = renderComparison(baseline, candidate);
    expect(output).not.toMatch(/NaN|Infinity|undefined/);
    expect(output.split('\n').every((line) => line.length <= 80)).toBe(true);
    expect(row(output, 'Average CPU (%)')).toContain('unavailable');
  });
  it('keeps large fixed-point values within the default report width', () => {
    const result = reportResult();
    const baseline = {
      ...result,
      durationMs: 999999999999,
      summary: { ...result.summary, averageCpuPercent: 1 },
    };
    const candidate = {
      ...result,
      durationMs: 999999998999,
      summary: {
        ...result.summary,
        averageCpuPercent: 10000000,
        maxObservedRssBytes: 999999999.999 * 1024 ** 2,
      },
    };
    expect(
      renderComparison(baseline, candidate)
        .split('\n')
        .every((line) => line.length <= 80),
    ).toBe(true);
  });
});

describe('comparison output formats', () => {
  it('renders the same model as text, JSON and Markdown', () => {
    const baseline = reportResult();
    const comparison = compareResults(baseline, baseline);
    expect(renderComparisonResult(comparison)).toBe(renderComparison(baseline, baseline));
    expect(JSON.parse(renderComparisonResult(comparison, 'json'))).toEqual(comparison);
    const markdown = renderComparisonResult(comparison, 'markdown');
    expect(markdown).toContain('| Metric | Baseline | Candidate | Delta | Change |');
    expect(markdown).toContain(
      'Descriptive comparison only; no statistical significance is implied.',
    );
    expect(markdown).toContain('partial');
  });

  it('escapes public labels and diagnostics so they cannot inject Markdown or HTML', () => {
    const result = reportResult();
    const hostile = {
      ...result,
      commandLabel: 'build|<script>alert(1)</script> [click](https://example.test)',
      measurement: {
        ...result.measurement,
        diagnostics: [
          { code: 'LABEL|', message: '![image](https://example.test)\n# injected', count: 1 },
        ],
      },
    };
    const markdown = renderComparisonResult(compareResults(hostile, result), 'markdown');
    expect(markdown).not.toContain('<script>');
    expect(markdown).not.toContain('[click](');
    expect(markdown).not.toContain('![image](');
    expect(markdown).toContain('&#124;');
    expect(markdown).toContain('&#60;script&#62;');
  });

  it('exposes budgets and inconclusive reasons in human and structured output', () => {
    const result = reportResult();
    const comparison = compareResults(result, result, {
      check: true,
      thresholds: { observedCpuMs: { absolute: 5, percent: 1 } },
    });
    for (const format of ['text', 'markdown'] as const) {
      const output = renderComparisonResult(comparison, format);
      expect(output).toContain('Check: inconclusive');
      expect(output).toContain('5 ms and 1%');
      expect(output).toContain('incomplete-quality');
    }
    expect(JSON.parse(renderComparisonResult(comparison, 'json')).check.exitCode).toBe(4);
    expect(() => renderComparisonResult(comparison, 'yaml' as 'text')).toThrow();
  });
});
