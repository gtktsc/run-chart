import type { HistoryEntry, HistoryReference } from '@model/history';
import type { ObservationResult } from '@model/observation';
import type { RunResult } from '@model/result';
import { observedCpuMs } from '@services/reporting/summary';
import { isObservationResult } from '@services/serialization/saved';

const outcome = (
  result: RunResult | ObservationResult,
): Pick<
  HistoryEntry,
  'kind' | 'exitCode' | 'signal' | 'timedOut' | 'interrupted' | 'observationReason'
> =>
  isObservationResult(result)
    ? {
        kind: 'observation',
        exitCode: null,
        signal: null,
        timedOut: null,
        interrupted: result.observation.reason === 'requested-stop',
        observationReason: result.observation.reason,
      }
    : {
        kind: 'run',
        exitCode: result.termination.exitCode,
        signal: result.termination.signal,
        timedOut: result.termination.timedOut ?? null,
        interrupted: result.termination.interrupted,
        observationReason: null,
      };

/** Project full-capture evidence without recalculating metrics from retained samples.
 * @param {RunResult | ObservationResult} result - Validated saved measurement.
 * @param {HistoryReference} reference - Catalog identity and related artifact paths.
 * @returns {HistoryEntry} Flat evidence retaining unavailable and discarded measurements.
 */
export const projectHistoryEntry = (
  result: RunResult | ObservationResult,
  reference: HistoryReference,
): HistoryEntry => {
  const rssAverage = result.summary.rssAverage;
  return {
    schemaVersion: 1,
    id: reference.id,
    artifact: reference.artifact,
    sha256: reference.sha256,
    timeline: reference.timeline ?? null,
    commandLabel: result.commandLabel,
    startedAt: result.startedAt,
    toolVersion: result.toolVersion,
    platform: result.platform,
    arch: result.arch,
    nodeVersion: result.nodeVersion,
    backend: result.backend,
    durationMs: result.durationMs,
    observedCpuMs: observedCpuMs(result),
    averageCpuPercent: result.summary.averageCpuPercent,
    maxCpuPercent: result.summary.maxCpuPercent,
    averageRssBytes: rssAverage?.bytes ?? null,
    maxObservedRssBytes: result.summary.maxObservedRssBytes,
    cpuQuality: result.measurement.cpuQuality,
    rssQuality: result.measurement.rssQuality,
    cpuCoverageRatio: result.summary.cpuCoverageRatio,
    rssCoverageRatio:
      rssAverage === undefined || result.durationMs === 0
        ? null
        : rssAverage.coveredMs / result.durationMs,
    ...outcome(result),
    samplesCollected: result.history.collected,
    samplesRetained: result.history.retained,
    samplesDropped: result.history.dropped,
    seriesId: reference.seriesId ?? null,
    phase: reference.phase ?? null,
    attempt: reference.attempt ?? null,
  };
};
