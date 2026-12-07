import { TOOL_VERSION } from '@constants';
import type { RunResult, Sample } from '@model';

/** Synthetic deterministic report fixture; not a system measurement.
 * @returns {RunResult} Fixed partial-quality run with CPU gaps and varying RSS.
 */
export const reportResult = (): RunResult => ({
  schemaVersion: 1,
  toolVersion: TOOL_VERSION,
  commandLabel: 'example build',
  platform: 'linux',
  arch: 'x64',
  nodeVersion: 'v22.0.0',
  backend: 'linux-proc',
  startedAt: '2026-01-01T00:00:00.000Z',
  durationMs: 1000,
  termination: {
    exitCode: 0,
    signal: null,
    interrupted: false,
    requestedSignal: null,
    escalated: false,
  },
  measurement: {
    intervalMs: 250,
    maxSamples: 20_000,
    cpuQuality: 'partial',
    rssQuality: 'partial',
    diagnostics: [],
  },
  samples: [
    reportSample(0, null, 16, null),
    reportSample(250, 240, 32, 250),
    reportSample(500, null, null, 250),
    reportSample(750, null, 48, 250),
    reportSample(1000, 80, 24, 250, 'partial'),
  ],
  summary: {
    averageCpuPercent: 160,
    maxCpuPercent: 240,
    maxObservedRssBytes: 48 * 1024 * 1024,
    maxObservedProcessCount: 2,
    cpuCoveredMs: 500,
    cpuCoverageRatio: 0.5,
    cpuPartialIntervals: 1,
    rssPartialSamples: 0,
  },
  history: { collected: 5, retained: 5, dropped: 0, fromElapsedMs: 0, toElapsedMs: 1000 },
});

/** One synthetic sample, using MiB only for readable fixture construction.
 * @param {number} elapsedMs - Milliseconds since the synthetic run started.
 * @param {number | null} cpu - CPU percentage or an unavailable interval.
 * @param {number | null} rssMiB - Summed RSS in MiB or an unavailable observation.
 * @param {number | null} intervalMs - Measured interval or the initial baseline.
 * @param {'complete' | 'partial'} [cpuQuality] - Quality of an available CPU interval.
 * @returns {Sample} Portable sample with memory converted to bytes.
 */
export const reportSample = (
  elapsedMs: number,
  cpu: number | null,
  rssMiB: number | null,
  intervalMs: number | null,
  cpuQuality: 'complete' | 'partial' = 'complete',
): Sample => ({
  elapsedMs,
  intervalMs,
  observedCpuPercent: cpu,
  observedRssBytes: rssMiB === null ? null : rssMiB * 1024 * 1024,
  observedProcessCount: rssMiB === null ? 0 : 2,
  collectionDurationMs: 2,
  schedulingDelayMs: 0,
  cpuQuality: cpu === null ? 'unavailable' : cpuQuality,
  rssQuality: rssMiB === null ? 'unavailable' : 'complete',
});
