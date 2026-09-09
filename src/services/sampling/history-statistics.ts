import type { MetricQuality, Sample } from '@model';

import type { HistoryStatistics } from './types';

const updatePeaks = (state: HistoryStatistics, sample: Sample): void => {
  const { observedCpuPercent: cpu, observedRssBytes: rss } = sample;
  if (cpu !== null && (state.cpuPeak === null || cpu > state.cpuPeak.value))
    state.cpuPeak = {
      elapsedMs: sample.elapsedMs,
      value: cpu,
      ...(sample.processes ? { processes: structuredClone(sample.processes.cpu) } : {}),
    };
  if (rss !== null && (state.rssPeak === null || rss > state.rssPeak.value))
    state.rssPeak = {
      elapsedMs: sample.elapsedMs,
      value: rss,
      ...(sample.processes ? { processes: structuredClone(sample.processes.rss) } : {}),
    };
};

const updateBreakdown = (state: HistoryStatistics, sample: Sample): void => {
  const { intervalMs } = sample;
  const breakdown = sample.cpuBreakdown;
  if (
    breakdown &&
    breakdown.userPercent !== null &&
    breakdown.systemPercent !== null &&
    intervalMs !== null &&
    intervalMs > 0
  ) {
    state.userMs += (breakdown.userPercent * intervalMs) / 100;
    state.systemMs += (breakdown.systemPercent * intervalMs) / 100;
    state.breakdownCoveredMs += intervalMs;
    if (breakdown.quality === 'partial') state.breakdownIncomplete = true;
  } else if (state.collected > 0) state.breakdownIncomplete = true;
};

const updateRssAverage = (state: HistoryStatistics, sample: Sample): void => {
  const { observedRssBytes: rss } = sample;
  if (state.previous && sample.elapsedMs > state.previous.elapsedMs) {
    if (state.previous.observedRssBytes !== null && rss !== null) {
      const elapsed = sample.elapsedMs - state.previous.elapsedMs;
      state.rssIntegral += ((state.previous.observedRssBytes + rss) / 2) * elapsed;
      state.rssCoveredMs += elapsed;
      if (state.previous.rssQuality === 'partial' || sample.rssQuality === 'partial')
        state.rssAverageIncomplete = true;
    } else state.rssAverageIncomplete = true;
  }
};

const updateTiming = (state: HistoryStatistics, sample: Sample): void => {
  state.previous = { ...sample };
  state.meanCollectionMs +=
    (sample.collectionDurationMs - state.meanCollectionMs) / (state.collected + 1);
  state.maxCollectionMs = Math.max(state.maxCollectionMs, sample.collectionDurationMs);
  state.maxSchedulingDelayMs = Math.max(state.maxSchedulingDelayMs, sample.schedulingDelayMs);
};

const updateMetricTotals = (state: HistoryStatistics, sample: Sample): void => {
  const { observedCpuPercent: cpu, observedRssBytes: rss, intervalMs } = sample;
  if (cpu !== null && intervalMs !== null && intervalMs > 0) {
    state.weightedCpu += cpu * intervalMs;
    state.coveredMs += intervalMs;
    state.maxCpu = state.maxCpu === null ? cpu : Math.max(state.maxCpu, cpu);
  } else if (state.collected > 0) state.cpuIncomplete = true;
  if (rss !== null) state.maxRss = state.maxRss === null ? rss : Math.max(state.maxRss, rss);
  else state.rssIncomplete = true;
};

const updateQuality = (state: HistoryStatistics, sample: Sample): void => {
  if (sample.cpuQuality === 'partial') {
    state.cpuPartialIntervals += 1;
    state.cpuIncomplete = true;
  }
  if (sample.rssQuality === 'partial') {
    state.rssPartialSamples += 1;
    state.rssIncomplete = true;
  }
  state.maxProcesses = Math.max(state.maxProcesses, sample.observedProcessCount);
  state.collected += 1;
};

const finishStatistics = (state: HistoryStatistics, durationMs: number) => {
  const quality = (available: boolean, incomplete: boolean): MetricQuality =>
    !available ? 'unavailable' : incomplete ? 'partial' : 'complete';
  return {
    summary: {
      averageCpuPercent: state.coveredMs > 0 ? state.weightedCpu / state.coveredMs : null,
      maxCpuPercent: state.maxCpu,
      maxObservedRssBytes: state.maxRss,
      maxObservedProcessCount: state.maxProcesses,
      cpuCoveredMs: state.coveredMs,
      cpuCoverageRatio: durationMs > 0 ? Math.min(1, state.coveredMs / durationMs) : 0,
      cpuPartialIntervals: state.cpuPartialIntervals,
      rssPartialSamples: state.rssPartialSamples,
      peaks: {
        cpu: state.cpuPeak === null ? null : structuredClone(state.cpuPeak),
        rss: state.rssPeak === null ? null : structuredClone(state.rssPeak),
      },
      cpuBreakdown: {
        userMs: state.breakdownCoveredMs > 0 ? state.userMs : null,
        systemMs: state.breakdownCoveredMs > 0 ? state.systemMs : null,
        coveredMs: state.breakdownCoveredMs,
        quality: quality(state.breakdownCoveredMs > 0, state.breakdownIncomplete),
      },
      rssAverage: {
        bytes: state.rssCoveredMs > 0 ? state.rssIntegral / state.rssCoveredMs : null,
        coveredMs: state.rssCoveredMs,
        quality: quality(state.rssCoveredMs > 0, state.rssAverageIncomplete),
      },
      collection: {
        meanDurationMs: state.collected > 0 ? state.meanCollectionMs : null,
        maxDurationMs: state.collected > 0 ? state.maxCollectionMs : null,
        maxSchedulingDelayMs: state.collected > 0 ? state.maxSchedulingDelayMs : null,
      },
    },
    cpuQuality: quality(state.maxCpu !== null, state.cpuIncomplete),
    rssQuality: quality(state.maxRss !== null, state.rssIncomplete),
  };
};

/**
 * Accumulate full-run metrics independently from retained history.
 * @returns {object} Full-run metric accumulation, summary, and sample-count operations.
 */
export const createHistoryStatistics = () => {
  const state: HistoryStatistics = {
    cpuPeak: null,
    rssPeak: null,
    collected: 0,
    weightedCpu: 0,
    coveredMs: 0,
    maxCpu: null,
    maxRss: null,
    maxProcesses: 0,
    cpuPartialIntervals: 0,
    rssPartialSamples: 0,
    cpuIncomplete: false,
    rssIncomplete: false,
    userMs: 0,
    systemMs: 0,
    breakdownCoveredMs: 0,
    breakdownIncomplete: false,
    rssIntegral: 0,
    rssCoveredMs: 0,
    rssAverageIncomplete: false,
    previous: undefined,
    meanCollectionMs: 0,
    maxCollectionMs: 0,
    maxSchedulingDelayMs: 0,
  };
  return {
    add: (sample: Sample) => {
      updatePeaks(state, sample);
      updateBreakdown(state, sample);
      updateRssAverage(state, sample);
      updateTiming(state, sample);
      updateMetricTotals(state, sample);
      updateQuality(state, sample);
    },
    finish: (durationMs: number) => finishStatistics(state, durationMs),
    collected: () => state.collected,
  };
};
