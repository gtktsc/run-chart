import type { RunResult } from '@model';
import { safeTerminalText } from '@helpers/terminal-text';
import { formatBytes, formatCpu, formatSeconds } from '@helpers/units';

import { processSummaryLines } from './processes';

/**
 * Integrates the full-run average over its valid observed intervals.
 * @param {Pick<RunResult, 'summary'>} result Capture evidence to validate or render.
 * @returns {number | null} Observed CPU time, or null when unavailable.
 */
export const observedCpuMs = (result: Pick<RunResult, 'summary'>): number | null =>
  result.summary.averageCpuPercent === null
    ? null
    : (result.summary.averageCpuPercent / 100) * result.summary.cpuCoveredMs;

/**
 * Describes actual termination separately from a requested interruption or timeout.
 * @param {Pick<RunResult, 'termination'>} result Capture evidence to validate or render.
 * @returns {string} Readable command termination status.
 */
export const terminationText = (result: Pick<RunResult, 'termination'>): string => {
  const end = result.termination;
  const actual = end.signal === null ? `exit ${end.exitCode}` : safeTerminalText(end.signal, 32);
  const reason = end.timedOut
    ? `timed out; requested ${safeTerminalText(end.requestedSignal ?? '', 32)}`
    : `interrupted by ${safeTerminalText(end.requestedSignal ?? '', 32)}`;
  return end.interrupted
    ? `${actual}; ${reason}${end.escalated ? ', escalated to SIGKILL' : ''}`
    : actual;
};

/**
 * Formats explicit observed coverage without treating missing time as idle.
 * @param {number} coveredMs Observed interval coverage in milliseconds.
 * @param {number} durationMs Total capture duration in milliseconds.
 * @returns {string} Formatted interval coverage.
 */
export const coverageText = (coveredMs: number, durationMs: number): string =>
  `${formatSeconds(coveredMs)} / ${formatSeconds(durationMs)} (${(durationMs === 0 ? 0 : (coveredMs / durationMs) * 100).toFixed(1)}%)`;

const nullableSeconds = (value: number | null): string =>
  value === null ? 'unavailable' : formatSeconds(value);

/**
 * Builds full-run summary prose independently of retained chart history.
 * @param {Pick<RunResult, 'summary' | 'history' | 'durationMs' | 'measurement'>} result Capture evidence to validate or render.
 * @returns {string[]} Whole-capture measurement summary lines.
 */
export const measurementSummaryLines = (
  result: Pick<RunResult, 'summary' | 'history' | 'durationMs' | 'measurement'>,
): string[] => {
  const summary = result.summary;
  const lines = [
    `Observed CPU estimate (${result.measurement.cpuQuality}): avg ${formatCpu(summary.averageCpuPercent)}, max ${formatCpu(summary.maxCpuPercent)}`,
    `Observed CPU time estimate: ${nullableSeconds(observedCpuMs(result))}`,
    `CPU interval coverage: ${coverageText(summary.cpuCoveredMs, result.durationMs)}`,
    `Max observed sum RSS: ${formatBytes(summary.maxObservedRssBytes)} (${result.measurement.rssQuality})`,
    `Max observed concurrent processes: ${summary.maxObservedProcessCount}`,
  ];
  const cpu = summary.cpuBreakdown;
  if (cpu)
    lines.push(
      `Observed user/system CPU (${cpu.quality}): ${nullableSeconds(cpu.userMs)} / ${nullableSeconds(cpu.systemMs)}`,
      `User/system interval coverage: ${coverageText(cpu.coveredMs, result.durationMs)}`,
    );
  const rss = summary.rssAverage;
  if (rss)
    lines.push(
      `Average observed sum RSS: ${formatBytes(rss.bytes)} (${rss.quality})`,
      `RSS interval coverage: ${coverageText(rss.coveredMs, result.durationMs)}`,
    );
  const collection = summary.collection;
  if (collection)
    lines.push(
      `Collection timing: mean ${nullableSeconds(collection.meanDurationMs)}, max ${nullableSeconds(collection.maxDurationMs)}; max scheduling delay ${nullableSeconds(collection.maxSchedulingDelayMs)}`,
      'Collection timing excludes other monitor overhead.',
    );
  lines.push(...processSummaryLines(result));
  return lines;
};

/**
 * Add owned-command termination to the shared measurement summary.
 * @param {RunResult} result Capture evidence to validate or render.
 * @returns {string[]} Command, termination and measurement summary lines.
 */
export const summaryLines = (result: RunResult): string[] => [
  `Duration: ${formatSeconds(result.durationMs)} | Result: ${terminationText(result)}`,
  ...measurementSummaryLines(result),
];

/**
 * Preserves bounded diagnostics and per-metric availability in every report mode.
 * @param {Pick<RunResult, 'measurement'>} result Capture evidence to validate or render.
 * @returns {string[]} Human-readable sampling diagnostic lines.
 */
export const warningLines = (result: Pick<RunResult, 'measurement'>): string[] => {
  const warnings: string[] = [];
  if (result.measurement.cpuQuality === 'unavailable')
    warnings.push('Warning: CPU unavailable; command may have ended before a valid interval.');
  if (result.measurement.rssQuality === 'unavailable')
    warnings.push('Warning: RSS unavailable; no successful observation.');
  if (result.measurement.cpuQuality === 'partial' || result.measurement.rssQuality === 'partial')
    warnings.push('Warning: partial observations or missing measurements; gaps stay empty.');
  for (const diagnostic of result.measurement.diagnostics)
    warnings.push(
      `Warning [${safeTerminalText(diagnostic.code, 64)}]: ${safeTerminalText(diagnostic.message, 512)}${diagnostic.count > 1 ? ` (${diagnostic.count} occurrences)` : ''}`,
    );
  return warnings;
};
