import { DEFAULT_REPORT_WIDTH, ERROR_CODES } from '@constants';
import type { ReportOptions, RunResult } from '@model';
import { safeTerminalText, wrapTerminalText } from '@helpers/terminal-text';
import { RunChartError } from '@services/errors';

import { renderMetricChart } from './charts';
import { renderCompactCharts } from './compact';
import { summaryLines, warningLines } from './summary';

/**
 * Validate report options and resolve the terminal width.
 * @param {ReportOptions} options Width, chart mode and color settings.
 * @returns {number} Validated report width.
 */
export const reportWidth = (options: ReportOptions): number => {
  if (options === null || typeof options !== 'object' || Array.isArray(options))
    throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, 'Report options must be an object', {
      path: 'options',
    });
  const width = options.width === undefined ? DEFAULT_REPORT_WIDTH : options.width;
  if (!Number.isInteger(width) || width < 20 || width > 240)
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'Report width must be an integer between 20 and 240',
      { path: 'width' },
    );
  for (const key of ['compact', 'summary', 'color'] as const) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean')
      throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, `Report ${key} must be boolean`, {
        path: key,
      });
  }
  if (options.summary && options.compact)
    throw new RunChartError(
      ERROR_CODES.INVALID_ARGUMENT,
      'Report summary and compact cannot be combined',
      { path: 'summary' },
    );
  return width;
};

/**
 * Renders a deterministic report without reading a terminal, environment, clock or system state.
 * @param {RunResult} result Capture evidence to validate or render.
 * @param {ReportOptions} options Width, chart mode and color settings.
 * @returns {string} Deterministic terminal report.
 */
export const renderReport = (result: RunResult, options: ReportOptions = {}): string => {
  const width = reportWidth(options);
  const compact = options.compact === true || width < 48;
  const lines = [
    `run-chart · ${safeTerminalText(result.commandLabel)}`,
    ...summaryLines(result),
  ].map((line) => wrapTerminalText(line, width));
  if (options.summary) {
    if (result.history.dropped)
      lines.push(
        wrapTerminalText(
          `${result.history.dropped} samples dropped; full-run summary retained`,
          width,
        ),
      );
  } else if (result.history.fromElapsedMs !== null && result.history.toElapsedMs !== null) {
    const range = `${(result.history.fromElapsedMs / 1000).toFixed(3)}–${(result.history.toElapsedMs / 1000).toFixed(3)} s`;
    lines.push(
      wrapTerminalText(
        `Chart window: ${range}${result.history.dropped ? `; ${result.history.dropped} samples dropped; full-run summary retained` : ''}`,
        width,
      ),
    );
  }
  if (!options.summary && compact) {
    lines.push(
      '',
      ...renderCompactCharts(result, width, options.color === true),
      wrapTerminalText(
        'Sparklines: equal time bins; · = missing. CPU and RSS use separate scales.',
        width,
      ),
    );
  } else if (!options.summary) {
    lines.push(
      '',
      `Observed CPU (%) [${result.measurement.cpuQuality}]`,
      renderMetricChart(result, 'cpu', width, options.color === true),
      '',
      `Observed sum RSS (MiB) [${result.measurement.rssQuality}]`,
      renderMetricChart(result, 'rss', width, options.color === true),
    );
  }
  lines.push(
    '',
    ...warningLines(result).map((line) => wrapTerminalText(line, width)),
    wrapTerminalText(
      '100% CPU = one logical CPU. Sampling can miss brief work; summed RSS can count shared pages more than once.',
      width,
    ),
  );
  return `${lines.join('\n')}\n`;
};
