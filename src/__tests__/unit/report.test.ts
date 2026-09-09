import { reportResult, reportSample } from '@fixtures/report-result';
import { minMaxTimeBins, sparklineTimeBins } from '@services/reporting/charts';
import { renderReport } from '@services/reporting/render';

describe('report rendering', () => {
  it('renders separate CPU and RSS charts with numeric seconds and full statistics', () => {
    const output = renderReport(reportResult(), { width: 64 });
    expect(output).toMatchSnapshot();
    expect(output).toContain('240.0%');
    expect(output).toContain('Max observed sum RSS: 48.0 MiB');
    expect(output).toContain('Elapsed (s)');
    expect(output).not.toContain('\x1b');
  });

  it('renders deterministic compact sparklines', () => {
    const result = reportResult();
    expect(renderReport(result, { compact: true, width: 64 })).toMatchSnapshot();
    expect(renderReport(result, { compact: true })).toBe(renderReport(result, { compact: true }));
  });

  it('falls back to compact text in narrow terminals', () => {
    const output = renderReport(reportResult(), { width: 20 });
    expect(output).toMatchSnapshot();
    expect(output).not.toContain('Elapsed (s)');
    expect(output.split('\n').every((line) => line.length <= 20)).toBe(true);
  });

  it('sanitizes public labels and diagnostics before display', () => {
    const result = reportResult();
    const output = renderReport({
      ...result,
      commandLabel: '\x1b[2Jbuild\n\x1b]0;evil\x07',
      measurement: {
        ...result.measurement,
        diagnostics: [{ code: 'TEST', message: '\x1b[31mwarn\r\n', count: 1 }],
      },
    });
    expect(output).toContain('build');
    expect(output).not.toContain('\x1b');
    expect(output).not.toContain('evil');
  });

  it('retains whole-run maxima when only the tail is stored', () => {
    const result = reportResult();
    const output = renderReport({
      ...result,
      samples: result.samples.slice(-2),
      measurement: { ...result.measurement, maxSamples: 2 },
      history: { collected: 5, retained: 2, dropped: 3, fromElapsedMs: 750, toElapsedMs: 1000 },
    });
    expect(output).toContain('240.0%');
    expect(output).toContain('3 samples dropped');
    expect(output).toContain('0.750–1.000 s');
  });

  it('handles empty, single, null and constant series without inventing values', () => {
    const result = reportResult();
    for (const samples of [
      [],
      [reportSample(0, null, null, null)],
      [reportSample(0, null, 1, null)],
      [reportSample(0, null, 1, null), reportSample(250, 0, 1, 250)],
    ]) {
      expect(() => renderReport({ ...result, samples })).not.toThrow();
    }
    expect(renderReport({ ...result, samples: [] })).toContain('No retained measurements');
  });

  it('rejects invalid report options', () => {
    expect(() => renderReport(reportResult(), { width: NaN })).toThrow();
    expect(() => renderReport(reportResult(), { width: 241 })).toThrow();
  });

  it('renders a summary without charts while retaining warnings and full-run statistics', () => {
    const result = reportResult();
    const output = renderReport(
      {
        ...result,
        samples: result.samples.slice(-2),
        history: { collected: 5, retained: 2, dropped: 3, fromElapsedMs: 750, toElapsedMs: 1000 },
      },
      { summary: true },
    );
    expect(output).toContain('Observed CPU time estimate: 0.800 s');
    expect(output).toContain('240.0%');
    expect(output).toContain('48.0 MiB');
    expect(output).toContain('Warning: partial observations');
    expect(output).toContain('3 samples dropped; full-run summary retained');
    expect(output).not.toMatch(/Chart window|Elapsed \(s\)|Sparklines|Observed CPU \(%\)/);
  });

  it('keeps summary mode at narrow widths and rejects conflicting or malformed settings', () => {
    const output = renderReport(reportResult(), { summary: true, width: 20 });
    expect(output).not.toContain('Sparklines');
    expect(output.split('\n').every((line) => line.length <= 20)).toBe(true);
    expect(() => renderReport(reportResult(), { summary: true, compact: true })).toThrow(
      'Report summary and compact cannot be combined',
    );
    expect(() =>
      renderReport(reportResult(), { summary: 'yes' } as unknown as { summary: boolean }),
    ).toThrow('Report summary must be boolean');
  });

  it('shows available component, RSS-average and collection metrics with timeout status', () => {
    const result = reportResult();
    const output = renderReport(
      {
        ...result,
        termination: {
          exitCode: null,
          signal: 'SIGKILL',
          interrupted: true,
          requestedSignal: 'SIGTERM',
          escalated: true,
          timedOut: true,
        },
        summary: {
          ...result.summary,
          cpuBreakdown: { userMs: 600, systemMs: 200, coveredMs: 500, quality: 'partial' },
          rssAverage: { bytes: 24 * 1024 ** 2, coveredMs: 500, quality: 'partial' },
          collection: { meanDurationMs: 2, maxDurationMs: 4, maxSchedulingDelayMs: 3 },
        },
      },
      { summary: true, width: 120 },
    );
    expect(output).toContain('timed out');
    expect(output).toContain('escalated to SIGKILL');
    expect(output).toContain('Observed user/system CPU (partial): 0.600 s / 0.200 s');
    expect(output).toContain('Average observed sum RSS: 24.0 MiB (partial)');
    expect(output).toContain('RSS interval coverage: 0.500 s / 1.000 s (50.0%)');
    expect(output).toContain(
      'Collection timing: mean 0.002 s, max 0.004 s; max scheduling delay 0.003 s',
    );
    expect(output).toContain('Collection timing excludes other monitor overhead.');
  });
});

describe('time-based chart reduction', () => {
  it('keeps min/max values and gaps even when many points share a bin', () => {
    const points = [
      [0, 1],
      [1, 99],
      [2, null],
      [3, 8],
      [4, 2],
      [100, 4],
    ] as const;
    const reduced = minMaxTimeBins(points, 2);
    expect(reduced).toContainEqual([1, 99]);
    expect(reduced).toContainEqual([0, 1]);
    expect(reduced).toContainEqual([2, null]);
    expect(reduced.findIndex((point) => point[1] === null)).toBeLessThan(
      reduced.findIndex((point) => point[0] === 4),
    );
  });

  it('uses elapsed time instead of index for compact bins and preserves empty windows', () => {
    expect(
      sparklineTimeBins(
        [
          [0, 2],
          [1, 4],
          [90, 8],
          [100, 10],
        ],
        4,
      ),
    ).toEqual([4, null, null, 10]);
    expect(
      sparklineTimeBins(
        [
          [0, 2],
          [1, null],
          [100, 10],
        ],
        2,
      ),
    ).toEqual([null, 10]);
  });

  it('does not mutate inputs or append a zero', () => {
    const points = [
      [0, 2],
      [100, 4],
    ] as const;
    expect(minMaxTimeBins(points, 10)).toEqual(points);
    expect(sparklineTimeBins(points, 2)).toEqual([2, 4]);
  });
});
