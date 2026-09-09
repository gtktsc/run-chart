import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import { reportResult, reportSample } from '@fixtures/report-result';
import { createHistory } from '@services/sampling/history';
import { parseResult } from '@services/serialization/parse';
import { serializeResult } from '@services/serialization/serialize';

const extendedResult = (): RunResult => {
  const original = reportResult();
  return {
    ...original,
    measurement: { ...original.measurement, cpuQuality: 'complete', rssQuality: 'complete' },
    samples: [
      {
        ...reportSample(0, null, 0, null),
        observedRssBytes: 100,
        cpuBreakdown: { userPercent: null, systemPercent: null, quality: 'unavailable' },
      },
      {
        ...reportSample(250, 100, 0, 250),
        observedRssBytes: 101,
        collectionDurationMs: 4,
        schedulingDelayMs: 3,
        cpuBreakdown: { userPercent: 50, systemPercent: 25, quality: 'complete' },
      },
      {
        ...reportSample(1000, 200, 0, 750),
        observedRssBytes: 103,
        collectionDurationMs: 6,
        schedulingDelayMs: 5,
        cpuBreakdown: { userPercent: 75, systemPercent: 25, quality: 'complete' },
      },
    ],
    summary: {
      averageCpuPercent: 175,
      maxCpuPercent: 200,
      maxObservedRssBytes: 103,
      maxObservedProcessCount: 2,
      cpuCoveredMs: 1000,
      cpuCoverageRatio: 1,
      cpuPartialIntervals: 0,
      rssPartialSamples: 0,
      cpuBreakdown: { userMs: 687.5, systemMs: 250, coveredMs: 1000, quality: 'complete' },
      rssAverage: { bytes: 101.625, coveredMs: 1000, quality: 'complete' },
      collection: { meanDurationMs: 4, maxDurationMs: 6, maxSchedulingDelayMs: 5 },
    },
    history: { collected: 3, retained: 3, dropped: 0, fromElapsedMs: 0, toElapsedMs: 1000 },
  };
};

const evictedResult = (): RunResult => {
  const result = extendedResult();
  return {
    ...result,
    measurement: { ...result.measurement, maxSamples: 2 },
    samples: result.samples.slice(1),
    history: { collected: 3, retained: 2, dropped: 1, fromElapsedMs: 250, toElapsedMs: 1000 },
  };
};

const evictedLegacyResult = (): RunResult => {
  const result = reportResult();
  return {
    ...result,
    measurement: { ...result.measurement, maxSamples: 2 },
    samples: result.samples.slice(-2),
    history: { collected: 5, retained: 2, dropped: 3, fromElapsedMs: 750, toElapsedMs: 1000 },
  };
};

const rejected = (value: unknown) => {
  expect(() => serializeResult(value as RunResult)).toThrow(
    expect.objectContaining({ code: ERROR_CODES.INVALID_RESULT }),
  );
};

describe('optional version-one measurements', () => {
  it('preserves old omissions without synthesizing unavailable blocks', () => {
    const result = reportResult();
    expect(parseResult(serializeResult(result))).toEqual(result);
  });

  it('round trips fractional RSS averages and independently observed CPU components', () => {
    const result = extendedResult();
    expect(parseResult(serializeResult(result))).toEqual(result);
  });

  it('drops unknown nested fields and hooks in new metric blocks', () => {
    const result = extendedResult();
    const hook = jest.fn(() => 'secret');
    const input = {
      ...result,
      samples: result.samples.map((sample) => ({
        ...sample,
        cpuBreakdown: { ...sample.cpuBreakdown!, args: ['secret'], toJSON: hook },
      })),
      summary: {
        ...result.summary,
        cpuBreakdown: { ...result.summary.cpuBreakdown!, toJSON: hook },
        rssAverage: { ...result.summary.rssAverage!, toJSON: hook },
        collection: { ...result.summary.collection!, toJSON: hook },
      },
    };
    expect(parseResult(serializeResult(input))).toEqual(result);
    expect(hook).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { userPercent: null, systemPercent: 1, quality: 'partial' },
    { userPercent: 1, systemPercent: 2, quality: 'unavailable' },
    { userPercent: -1, systemPercent: 2, quality: 'complete' },
    { userPercent: Infinity, systemPercent: 2, quality: 'complete' },
  ])('rejects malformed sample CPU breakdown %j', (cpuBreakdown) => {
    const result = extendedResult();
    rejected({
      ...result,
      samples: result.samples.map((sample, index) =>
        index === 1 ? { ...sample, cpuBreakdown } : sample,
      ),
    });
  });

  it('rejects available components on the initial baseline', () => {
    const result = extendedResult();
    rejected({
      ...result,
      samples: result.samples.map((sample, index) =>
        index === 0
          ? { ...sample, cpuBreakdown: { userPercent: 0, systemPercent: 0, quality: 'complete' } }
          : sample,
      ),
    });
  });

  it.each([
    { cpuBreakdown: { userMs: 687, systemMs: 250, coveredMs: 1000, quality: 'complete' } },
    { cpuBreakdown: { userMs: null, systemMs: 250, coveredMs: 1000, quality: 'partial' } },
    { cpuBreakdown: { userMs: 0, systemMs: 0, coveredMs: 0, quality: 'complete' } },
    { cpuBreakdown: { userMs: 687.5, systemMs: 250, coveredMs: 1001, quality: 'complete' } },
    { rssAverage: { bytes: 101, coveredMs: 1000, quality: 'complete' } },
    { rssAverage: { bytes: null, coveredMs: 1000, quality: 'unavailable' } },
    { collection: { meanDurationMs: 3, maxDurationMs: 6, maxSchedulingDelayMs: 5 } },
    { collection: { meanDurationMs: 4, maxDurationMs: null, maxSchedulingDelayMs: 5 } },
  ])('checks complete-history summary against observations %j', (summary) => {
    const result = extendedResult();
    rejected({ ...result, summary: { ...result.summary, ...summary } });
  });

  it('preserves whole-run statistics after eviction without extrapolating the RSS tail', () => {
    const result = evictedResult();
    expect(parseResult(serializeResult(result))).toEqual(result);
  });

  it.each([0, 200])(
    'rejects an impossible whole-run CPU average of %s after eviction',
    (averageCpuPercent) => {
      const result = evictedLegacyResult();
      rejected({ ...result, summary: { ...result.summary, averageCpuPercent } });
    },
  );

  it('allows a whole-run CPU average below the retained average when its integral is sufficient', () => {
    const result = evictedLegacyResult();
    const input = {
      ...result,
      summary: { ...result.summary, averageCpuPercent: 40, maxCpuPercent: 80 },
    };
    expect(parseResult(serializeResult(input))).toEqual(input);
  });

  it('does not allow total CPU coverage to include the unsampled final tail', () => {
    const result = evictedLegacyResult();
    rejected({
      ...result,
      durationMs: 2000,
      summary: {
        ...result.summary,
        averageCpuPercent: 10,
        cpuCoveredMs: 2000,
        cpuCoverageRatio: 1,
      },
    });
  });

  it.each(['userMs', 'systemMs'] as const)(
    'rejects additional %s without additional component coverage',
    (component) => {
      const result = evictedResult();
      rejected({
        ...result,
        summary: {
          ...result.summary,
          cpuBreakdown: { ...result.summary.cpuBreakdown!, [component]: 999999 },
        },
      });
    },
  );

  it.each([
    { bytes: 103, coveredMs: 750, quality: 'complete' as const },
    { bytes: 102.75, coveredMs: 1000, quality: 'complete' as const },
  ])('rejects an RSS integral above the possible unretained contribution %j', (rssAverage) => {
    const result = evictedResult();
    rejected({ ...result, summary: { ...result.summary, rssAverage } });
  });

  it.each([
    { meanDurationMs: 6, maxDurationMs: 6, maxSchedulingDelayMs: 5 },
    { meanDurationMs: 34, maxDurationMs: 100, maxSchedulingDelayMs: 5 },
  ])('rejects impossible collection totals after eviction %j', (collection) => {
    const result = evictedResult();
    rejected({ ...result, summary: { ...result.summary, collection } });
  });

  it('tolerates floating-point rounding at feasible integral bounds', () => {
    const legacy = evictedLegacyResult();
    const result = evictedResult();
    const inputs = [
      { ...legacy, summary: { ...legacy.summary, averageCpuPercent: 160 + 1e-8 } },
      {
        ...result,
        summary: {
          ...result.summary,
          cpuBreakdown: { ...result.summary.cpuBreakdown!, systemMs: 250 + 1e-8 },
          rssAverage: { ...result.summary.rssAverage!, bytes: 102.25 + 1e-8 },
          collection: { ...result.summary.collection!, meanDurationMs: 16 / 3 + 1e-9 },
        },
      },
    ];
    for (const input of inputs) expect(parseResult(serializeResult(input))).toEqual(input);
  });

  it('preserves producer summaries with tiny positive unretained component coverage', () => {
    const result = extendedResult();
    const tiny = 1e-7;
    const history = createHistory(2);
    history.add(result.samples[0]!);
    history.add({
      ...reportSample(tiny, 100, 0, tiny),
      observedRssBytes: 100,
      collectionDurationMs: 0,
      cpuBreakdown: { userPercent: 1e9, systemPercent: 0, quality: 'complete' },
    });
    history.add({ ...result.samples[1]!, intervalMs: 250 - tiny });
    history.add(result.samples[2]!);
    const collected = history.finish(result.durationMs);
    const input: RunResult = {
      ...result,
      samples: collected.samples,
      summary: collected.summary,
      history: collected.history,
      measurement: {
        ...result.measurement,
        maxSamples: 2,
        cpuQuality: collected.cpuQuality,
        rssQuality: collected.rssQuality,
      },
    };
    expect(parseResult(serializeResult(input))).toEqual(input);
  });

  it('preserves producer partial and unavailable summaries after eviction', () => {
    const result = reportResult();
    const history = createHistory(2);
    for (const sample of result.samples) history.add(sample);
    const collected = history.finish(result.durationMs);
    const input: RunResult = {
      ...result,
      samples: collected.samples,
      summary: collected.summary,
      history: collected.history,
      measurement: {
        ...result.measurement,
        maxSamples: 2,
        cpuQuality: collected.cpuQuality,
        rssQuality: collected.rssQuality,
      },
    };
    expect(parseResult(serializeResult(input))).toEqual(input);
  });

  it('preserves unavailable additions for an empty run', () => {
    const result = reportResult();
    const empty: RunResult = {
      ...result,
      durationMs: 0,
      samples: [],
      measurement: { ...result.measurement, cpuQuality: 'unavailable', rssQuality: 'unavailable' },
      summary: {
        averageCpuPercent: null,
        maxCpuPercent: null,
        maxObservedRssBytes: null,
        maxObservedProcessCount: 0,
        cpuCoveredMs: 0,
        cpuCoverageRatio: 0,
        cpuPartialIntervals: 0,
        rssPartialSamples: 0,
        cpuBreakdown: { userMs: null, systemMs: null, coveredMs: 0, quality: 'unavailable' },
        rssAverage: { bytes: null, coveredMs: 0, quality: 'unavailable' },
        collection: { meanDurationMs: null, maxDurationMs: null, maxSchedulingDelayMs: null },
      },
      history: { collected: 0, retained: 0, dropped: 0, fromElapsedMs: null, toElapsedMs: null },
    };
    expect(parseResult(serializeResult(empty))).toEqual(empty);
    rejected({
      ...empty,
      summary: {
        ...empty.summary,
        collection: { meanDurationMs: 0, maxDurationMs: 0, maxSchedulingDelayMs: 0 },
      },
    });
  });

  it('allows partial component coverage independently of total CPU', () => {
    const result = extendedResult();
    const samples = result.samples.map((sample, index) =>
      index === 1
        ? {
            ...sample,
            cpuBreakdown: {
              userPercent: null,
              systemPercent: null,
              quality: 'unavailable' as const,
            },
          }
        : sample,
    );
    const cpuBreakdown = {
      userMs: 562.5,
      systemMs: 187.5,
      coveredMs: 750,
      quality: 'partial' as const,
    };
    const partial = { ...result, samples, summary: { ...result.summary, cpuBreakdown } };
    expect(parseResult(serializeResult(partial))).toEqual(partial);
    rejected({
      ...partial,
      summary: { ...partial.summary, cpuBreakdown: { ...cpuBreakdown, quality: 'complete' } },
    });
  });

  it('requires partial quality for retained missing intervals after eviction', () => {
    const result = evictedResult();
    const samples = result.samples.map((sample, index) =>
      index === 0
        ? {
            ...sample,
            cpuBreakdown: {
              userPercent: null,
              systemPercent: null,
              quality: 'unavailable' as const,
            },
          }
        : sample,
    );
    rejected({ ...result, samples });
    const partial = {
      ...result,
      samples,
      summary: {
        ...result.summary,
        cpuBreakdown: { ...result.summary.cpuBreakdown!, quality: 'partial' as const },
      },
    };
    expect(parseResult(serializeResult(partial))).toEqual(partial);
  });

  it.each([
    { cpuBreakdown: { userMs: 500, systemMs: 250, coveredMs: 1000, quality: 'complete' } },
    { cpuBreakdown: { userMs: 687.5, systemMs: 250, coveredMs: 900, quality: 'complete' } },
    { rssAverage: { bytes: 60, coveredMs: 1000, quality: 'complete' } },
    { rssAverage: { bytes: 102, coveredMs: 700, quality: 'complete' } },
    { rssAverage: { bytes: 104, coveredMs: 1000, quality: 'complete' } },
    { collection: { meanDurationMs: 2, maxDurationMs: 6, maxSchedulingDelayMs: 5 } },
    { collection: { meanDurationMs: 4, maxDurationMs: 5, maxSchedulingDelayMs: 5 } },
    { collection: { meanDurationMs: 4, maxDurationMs: 6, maxSchedulingDelayMs: 4 } },
    { collection: { meanDurationMs: 4, maxDurationMs: 100, maxSchedulingDelayMs: 5 } },
  ])('checks provable retained bounds after eviction %j', (summary) => {
    const result = evictedResult();
    rejected({ ...result, summary: { ...result.summary, ...summary } });
  });

  it('does not allow new coverage to include the unsampled final tail', () => {
    const result = evictedResult();
    const input = {
      ...result,
      durationMs: 2000,
      summary: { ...result.summary, cpuCoverageRatio: 0.5 },
    };
    rejected({
      ...input,
      summary: {
        ...input.summary,
        cpuBreakdown: { ...input.summary.cpuBreakdown!, coveredMs: 1500 },
      },
    });
    rejected({
      ...input,
      summary: { ...input.summary, rssAverage: { ...input.summary.rssAverage!, coveredMs: 1500 } },
    });
  });

  it('requires partial summary quality for missing component intervals and RSS gaps', () => {
    const result = reportResult();
    const summary = {
      ...result.summary,
      cpuBreakdown: { userMs: null, systemMs: null, coveredMs: 0, quality: 'unavailable' as const },
      rssAverage: { bytes: 30 * 1024 * 1024, coveredMs: 500, quality: 'partial' as const },
      collection: { meanDurationMs: 2, maxDurationMs: 2, maxSchedulingDelayMs: 0 },
    };
    expect(parseResult(serializeResult({ ...result, summary }))).toEqual({ ...result, summary });
    rejected({
      ...result,
      summary: { ...summary, rssAverage: { ...summary.rssAverage, quality: 'complete' } },
    });
  });

  it('accepts timeout cause only with an interrupted SIGTERM request', () => {
    const result = extendedResult();
    const termination = {
      ...result.termination,
      interrupted: true,
      requestedSignal: 'SIGTERM' as const,
      timedOut: true,
    };
    expect(parseResult(serializeResult({ ...result, termination })).termination).toEqual(
      termination,
    );
    rejected({ ...result, termination: { ...result.termination, timedOut: true } });
    rejected({ ...result, termination: { ...termination, requestedSignal: 'SIGINT' } });
    rejected({ ...result, termination: { ...termination, timedOut: 'true' } });
    expect(
      parseResult(
        serializeResult({ ...result, termination: { ...result.termination, timedOut: false } }),
      ).termination.timedOut,
    ).toBe(false);
  });
});
