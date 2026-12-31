import { DEFAULT_REPORT_WIDTH, ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import { safeTerminalText, wrapTerminalText } from '@helpers/terminal-text';
import type { ComparisonContext, ComparisonFormat, ComparisonResult } from '@model/comparison';
import { buildComparison } from '@services/comparison/compare';
import { COMPARISON_METRICS } from '@services/comparison/metrics';
import { RunChartError } from '@services/errors';
import { near } from '@services/validation/result-values';

import { coverageText, terminationText, warningLines } from './summary';

const numberText = (value: number | null, precision: number, signed = false): string => {
  if (value === null || !Number.isFinite(value)) return 'unavailable';
  const absolute = Math.abs(value);
  const formatted =
    absolute >= 1e6 || (absolute > 0 && absolute < 10 ** -precision)
      ? absolute.toExponential(2)
      : absolute.toFixed(precision);
  return `${value < 0 ? '-' : signed && value > 0 ? '+' : ''}${formatted}`;
};

const comparisonRows = (result: ComparisonResult): string[][] => [
  ['Metric', 'Baseline', 'Candidate', 'Delta', 'Change'],
  ...COMPARISON_METRICS.map(({ id, label, scale, precision }) => {
    const metric = result.metrics.find((entry) => entry.id === id)!;
    // Values that differ only by accumulated rounding are shown as equal; JSON keeps the raw delta.
    const equal =
      metric.baseline !== null &&
      metric.candidate !== null &&
      near(metric.baseline, metric.candidate);
    const delta = equal ? 0 : metric.delta;
    const changePercent = equal && metric.changePercent !== null ? 0 : metric.changePercent;
    const change = numberText(changePercent, 1, true);
    return [
      label,
      numberText(metric.baseline === null ? null : metric.baseline / scale, precision),
      numberText(metric.candidate === null ? null : metric.candidate / scale, precision),
      numberText(delta === null ? null : delta / scale, precision, true),
      change === 'unavailable' ? change : `${change}%`,
    ];
  }),
];

const comparisonTable = (result: ComparisonResult): string[] => {
  const rows = comparisonRows(result);
  const widths = rows[0]!.map((_, index) => Math.max(...rows.map((row) => row[index]!.length)));
  return rows.map((row) =>
    row
      .map((cell, index) =>
        index === 0 ? cell.padEnd(widths[index]!) : cell.padStart(widths[index]!),
      )
      .join('  '),
  );
};

const contextLines = (name: string, result: ComparisonContext): string[] => {
  const cpu = result.summary.cpuBreakdown;
  const rss = result.summary.rssAverage;
  return [
    `${name}: ${safeTerminalText(result.commandLabel)}`,
    ...('observation' in result
      ? [
          `Observation: ${result.observation.reason}; requested window ${result.observation.requestedDurationMs} ms; target exit status not recorded`,
        ]
      : [`Result: ${terminationText(result)}`]),
    `CPU quality: ${result.measurement.cpuQuality}; RSS quality: ${result.measurement.rssQuality}`,
    `CPU coverage: ${coverageText(result.summary.cpuCoveredMs, result.durationMs)}`,
    `User/system quality: ${cpu?.quality ?? 'unavailable'}; coverage: ${cpu ? coverageText(cpu.coveredMs, result.durationMs) : 'unavailable'}`,
    `RSS average quality: ${rss?.quality ?? 'unavailable'}; coverage: ${rss ? coverageText(rss.coveredMs, result.durationMs) : 'unavailable'}`,
    `History: ${result.history.retained} retained / ${result.history.collected} collected; ${result.history.dropped} dropped`,
    ...warningLines(result),
  ];
};

const mismatchWarnings = (result: ComparisonResult): string[] => {
  const fields = result.compatibility.mismatches.filter(({ field }) => field !== 'termination');
  return [
    ...(fields.length
      ? [`Warning: results differ in ${fields.map(({ label }) => label).join(', ')}.`]
      : []),
    ...(result.compatibility.mismatches.some(({ field }) => field === 'termination')
      ? ['Warning: termination outcomes differ.']
      : []),
  ];
};

const checkLines = (result: ComparisonResult): string[] => {
  if (result.check.status === 'disabled') return [];
  return [
    `Check: ${result.check.status}`,
    `Minimum metric coverage: ${result.check.minCoverage * 100}%`,
    ...result.check.metrics.flatMap(({ metric, threshold, status, reasons }) => {
      const unit = metric === 'maxObservedRssBytes' ? 'bytes' : 'ms';
      const limits = [
        ...(threshold.absolute === undefined ? [] : [`${threshold.absolute} ${unit}`]),
        ...(threshold.percent === undefined ? [] : [`${threshold.percent}%`]),
      ].join(' and ');
      const fallback =
        status !== 'inconclusive' &&
        threshold.percent !== undefined &&
        result.metrics.find(({ id }) => id === metric)?.changePercent === null;
      return [
        `${metric}: ${status}; allowed increase ${limits}${fallback ? '; percentage unavailable, absolute limit used' : ''}`,
        ...reasons.map(({ code, message }) => `Reason [${code}]: ${message}`),
      ];
    }),
    'Regression requires exceeding every available limit; equality passes.',
  ];
};

const notes = [
  "Delta uses each row's units; Change is relative to baseline.",
  'Descriptive comparison only; no statistical significance is implied.',
  '100% CPU = one logical CPU. Summed RSS may count shared pages more than once.',
];

const renderText = (result: ComparisonResult): string => {
  const prose = [
    'run-chart comparison',
    ...contextLines('Baseline', result.baseline),
    '',
    ...contextLines('Candidate', result.candidate),
    '',
  ];
  return `${[
    ...prose.map((line) => wrapTerminalText(line, DEFAULT_REPORT_WIDTH)),
    ...comparisonTable(result),
    '',
    ...[...mismatchWarnings(result), ...checkLines(result), ...notes].map((line) =>
      wrapTerminalText(line, DEFAULT_REPORT_WIDTH),
    ),
  ].join('\n')}\n`;
};

const markdownControls = new Set(Array.from('&<>|\\`*_[]()!#~'));
const markdownText = (value: string): string =>
  Array.from(safeTerminalText(value, 4096))
    .map((character) =>
      markdownControls.has(character) ? `&#${character.codePointAt(0)};` : character,
    )
    .join('');

const renderMarkdown = (result: ComparisonResult): string => {
  const rows = comparisonRows(result);
  const row = (cells: readonly string[]) => `| ${cells.map(markdownText).join(' | ')} |`;
  return [
    '# run-chart comparison',
    '',
    ...contextLines('Baseline', result.baseline).map((line) => `${markdownText(line)}  `),
    '',
    ...contextLines('Candidate', result.candidate).map((line) => `${markdownText(line)}  `),
    '',
    row(rows[0]!),
    '| --- | ---: | ---: | ---: | ---: |',
    ...rows.slice(1).map(row),
    '',
    ...[...mismatchWarnings(result), ...checkLines(result), ...notes].flatMap((line) => [
      markdownText(line),
      '',
    ]),
  ].join('\n');
};

/**
 * Render an already constructed comparison; CLI creates it through compareResults first.
 * @param {ComparisonResult} result Capture evidence to validate or render.
 * @param {ComparisonFormat} format Requested text or structured output format.
 * @returns {string} Comparison rendered in the requested format.
 */
export const renderComparisonResult = (
  result: ComparisonResult,
  format: ComparisonFormat = 'text',
): string => {
  if (format === 'json') return `${JSON.stringify(result, null, 2)}\n`;
  if (format === 'markdown') return renderMarkdown(result);
  if (format === 'text') return renderText(result);
  throw new RunChartError(
    ERROR_CODES.INVALID_ARGUMENT,
    'Comparison format must be text, json or markdown.',
  );
};

/**
 * Preserve descriptive text rendering without rerunning commands or implying significance.
 * @param {RunResult} baseline Reference capture.
 * @param {RunResult} candidate Capture compared with the reference.
 * @returns {string} Formatted comparison report.
 */
export const renderComparison = (baseline: RunResult, candidate: RunResult): string =>
  renderText(buildComparison(baseline, candidate));
