import type { RunResult, RunSummary } from '@model';
import type { MetricPeak } from '@model/result';
import type { ProcessDetail, Sample } from '@model/sample';

import {
  integer,
  invalid,
  near,
  nullableNumber,
  number,
  quality,
  record,
  text,
} from './result-values';

const identity = (value: unknown, path: string): string => {
  const parsed = text(value, path, 64);
  if (!/^[a-f0-9]{64}$/.test(parsed)) invalid(path, 'must be a SHA-256 process identity');
  return parsed;
};

const processDetail = (value: unknown, path: string): ProcessDetail => {
  const input = record(value, path);
  const result: ProcessDetail = {
    processId: identity(input.processId, `${path}.processId`),
    parentProcessId:
      input.parentProcessId === null
        ? null
        : identity(input.parentProcessId, `${path}.parentProcessId`),
    pid: integer(input.pid, `${path}.pid`, 1),
    ppid: integer(input.ppid, `${path}.ppid`),
    observedCpuPercent: nullableNumber(input.observedCpuPercent, `${path}.observedCpuPercent`),
    observedRssBytes: nullableNumber(input.observedRssBytes, `${path}.observedRssBytes`, true),
    cpuQuality: quality(input.cpuQuality, `${path}.cpuQuality`),
    rssQuality: quality(input.rssQuality, `${path}.rssQuality`),
  };
  if (result.pid === result.ppid || result.processId === result.parentProcessId)
    invalid(path, 'cannot identify itself as its parent');
  if ((result.observedCpuPercent === null) !== (result.cpuQuality === 'unavailable'))
    invalid(`${path}.cpuQuality`, 'must agree with CPU availability');
  if ((result.observedRssBytes === null) !== (result.rssQuality === 'unavailable'))
    invalid(`${path}.rssQuality`, 'must agree with RSS availability');
  return result;
};

const rankedProcesses = (
  value: unknown,
  path: string,
  metric: 'cpu' | 'rss',
): readonly ProcessDetail[] => {
  if (!Array.isArray(value) || value.length > 100)
    invalid(path, 'must contain at most 100 process details');
  const rows = Array.from(value as unknown[], (row, index) =>
    processDetail(row, `${path}[${index}]`),
  );
  const pids = new Set<number>();
  const identities = new Set<string>();
  let previous = Infinity;
  for (const row of rows) {
    const amount = metric === 'cpu' ? row.observedCpuPercent : row.observedRssBytes;
    if (amount === null || amount > previous)
      invalid(path, 'must rank available metrics in descending order');
    if (pids.has(row.pid) || identities.has(row.processId))
      invalid(path, 'must contain distinct process identities');
    pids.add(row.pid);
    identities.add(row.processId);
    previous = amount!;
  }
  return rows;
};

/**
 * Parse optional contributor ranks without retaining unknown process fields.
 * @param {unknown} value Value to validate.
 * @param {string} path Field path used in validation errors.
 * @returns {NonNullable<Sample['processes']>} Validated ranked process contributors.
 */
export const sampleProcessDetails = (
  value: unknown,
  path: string,
): NonNullable<Sample['processes']> => {
  const input = record(value, path);
  return {
    cpu: rankedProcesses(input.cpu, `${path}.cpu`, 'cpu'),
    rss: rankedProcesses(input.rss, `${path}.rss`, 'rss'),
  };
};

const withinTotal = (
  rows: readonly ProcessDetail[],
  metric: 'cpu' | 'rss',
  total: number | null,
  path: string,
): void => {
  const amounts = rows
    .map((row) => (metric === 'cpu' ? row.observedCpuPercent : row.observedRssBytes))
    .filter((value): value is number => value !== null);
  const sum = amounts.reduce((sum, value) => sum + value, 0);
  if (amounts.length > 0 && (total === null || (sum > total && !near(sum, total))))
    invalid(path, 'cannot exceed the observed aggregate');
};

/**
 * Contributor evidence must fit the aggregate and use consistent shared identities.
 * @param {Sample} sample Observation whose contributors are checked.
 * @param {string} path Field path used in validation errors.
 */
export const verifySampleProcesses = (sample: Sample, path: string): void => {
  if (!sample.processes) return;
  const unique = new Map<number, ProcessDetail>();
  const identities = new Map<string, number>();
  for (const row of [...sample.processes.cpu, ...sample.processes.rss]) {
    const previous = unique.get(row.pid);
    if (previous && JSON.stringify(previous) !== JSON.stringify(row))
      invalid(path, 'has inconsistent process details across ranks');
    const knownPid = identities.get(row.processId);
    if (knownPid !== undefined && knownPid !== row.pid)
      invalid(path, 'reuses one identity for different PIDs');
    unique.set(row.pid, row);
    identities.set(row.processId, row.pid);
  }
  const rows = [...unique.values()];
  if (rows.length > sample.observedProcessCount)
    invalid(path, 'cannot contain more identities than observed processes');
  for (const row of rows) {
    const parent = unique.get(row.ppid);
    if (parent && row.parentProcessId !== parent.processId)
      invalid(path, 'has an inconsistent parent identity');
  }
  withinTotal(rows, 'cpu', sample.observedCpuPercent, path);
  withinTotal(rows, 'rss', sample.observedRssBytes, path);
};

/**
 * Optional peak evidence is additive; older summaries remain unchanged.
 * @param {unknown} value Value to validate.
 * @param {number} duration Total capture duration in milliseconds.
 * @returns {NonNullable<RunSummary['peaks']>} Validated peak observations.
 */
export const summaryPeaks = (
  value: unknown,
  duration: number,
): NonNullable<RunSummary['peaks']> => {
  const input = record(value, 'summary.peaks');
  const peak = (value: unknown, metric: 'cpu' | 'rss'): MetricPeak | null => {
    if (value === null) return null;
    const path = `summary.peaks.${metric}`;
    const data = record(value, path);
    const result: MetricPeak = {
      elapsedMs: number(data.elapsedMs, `${path}.elapsedMs`, duration),
      value:
        metric === 'rss'
          ? integer(data.value, `${path}.value`)
          : number(data.value, `${path}.value`),
      ...(data.processes === undefined
        ? {}
        : { processes: rankedProcesses(data.processes, `${path}.processes`, metric) }),
    };
    if (result.processes) withinTotal(result.processes, metric, result.value, `${path}.processes`);
    return result;
  };
  return { cpu: peak(input.cpu, 'cpu'), rss: peak(input.rss, 'rss') };
};

const verifyRetainedPeak = (
  result: Pick<RunResult, 'samples' | 'summary' | 'history'>,
  metric: 'cpu' | 'rss',
  maximum: number | null,
  peak: MetricPeak,
  path: string,
): void => {
  if (result.history.dropped === 0 || peak.elapsedMs >= (result.history.fromElapsedMs ?? 0)) {
    const sample = result.samples.find(
      (sample) =>
        sample.elapsedMs === peak.elapsedMs &&
        (metric === 'cpu' ? sample.observedCpuPercent : sample.observedRssBytes) === maximum,
    );
    if (!sample) invalid(path, 'must match a retained maximum observation');
    if (
      peak.processes &&
      sample?.processes &&
      JSON.stringify(peak.processes) !== JSON.stringify(sample.processes[metric])
    )
      invalid(path, 'must match retained contributor evidence');
  }
};

const verifyMetricPeak = (
  result: Pick<RunResult, 'samples' | 'summary' | 'history'>,
  peaks: NonNullable<RunSummary['peaks']>,
  metric: 'cpu' | 'rss',
): void => {
  const peak = peaks[metric];
  const maximum =
    metric === 'cpu' ? result.summary.maxCpuPercent : result.summary.maxObservedRssBytes;
  const path = `summary.peaks.${metric}`;
  if ((peak === null) !== (maximum === null)) invalid(path, 'must agree with maximum availability');
  if (!peak) return;
  if (peak.value !== maximum) invalid(path, 'must equal the whole-run maximum');
  if (peak.elapsedMs > (result.history.toElapsedMs ?? 0))
    invalid(path, 'cannot occur after the last observation');
  if (metric === 'cpu' && peak.elapsedMs === 0)
    invalid(path, 'requires a comparable positive CPU interval');
  const retainedPeak = result.samples.find(
    (sample) =>
      (metric === 'cpu' ? sample.observedCpuPercent : sample.observedRssBytes) === maximum,
  );
  if (retainedPeak && peak.elapsedMs > retainedPeak.elapsedMs)
    invalid(path, 'must record the earliest maximum');
  verifyRetainedPeak(result, metric, maximum, peak, path);
};

/**
 * Peak timing must agree with retained evidence wherever that evidence remains available.
 * @param {Pick<RunResult, 'samples' | 'summary' | 'history'>} result Capture evidence to validate or render.
 */
export const verifyResultPeaks = (
  result: Pick<RunResult, 'samples' | 'summary' | 'history'>,
): void => {
  const peaks = result.summary.peaks;
  if (!peaks) return;
  for (const metric of ['cpu', 'rss'] as const) verifyMetricPeak(result, peaks, metric);
};
