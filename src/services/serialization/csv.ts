import type { RunResult, Sample } from '@model';

/** Fixed numeric and quality columns shared by bounded results and streamed timelines.
 */
export const SAMPLES_CSV_HEADER = [
  'elapsed_ms',
  'interval_ms',
  'cpu_percent',
  'user_cpu_percent',
  'system_cpu_percent',
  'rss_bytes',
  'process_count',
  'collection_duration_ms',
  'scheduling_delay_ms',
  'cpu_quality',
  'cpu_breakdown_quality',
  'rss_quality',
].join(',');

/** Serializes one sanitized public sample without free-form cells.
 * @param {Sample} sample - Observed resource sample.
 * @returns {string} CSV text preserving unavailable metrics as empty fields.
 */
export const serializeSampleCsv = (sample: Sample): string =>
  [
    sample.elapsedMs,
    sample.intervalMs,
    sample.observedCpuPercent,
    sample.cpuBreakdown?.userPercent ?? null,
    sample.cpuBreakdown?.systemPercent ?? null,
    sample.observedRssBytes,
    sample.observedProcessCount,
    sample.collectionDurationMs,
    sample.schedulingDelayMs,
    sample.cpuQuality,
    sample.cpuBreakdown?.quality ?? 'unavailable',
    sample.rssQuality,
  ].join(',');

/** Exports retained samples as numeric and fixed-enum cells, excluding free-form execution data.
 * @param {Pick<RunResult, 'samples'>} result - Validated measurement or saved artifact.
 * @returns {string} CSV text preserving unavailable metrics as empty fields.
 */
export const serializeSamplesCsv = (result: Pick<RunResult, 'samples'>): string =>
  `${[SAMPLES_CSV_HEADER, ...result.samples.map(serializeSampleCsv)].join('\n')}\n`;
