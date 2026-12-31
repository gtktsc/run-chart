import type { ReportOptions } from '@model';
import { safeTerminalText, wrapTerminalText } from '@helpers/terminal-text';
import type { SeriesResult } from '@model/series';
import { reportWidth } from '@services/reporting/render';

import { validateSeries } from './validate';

/**
 * Render descriptive series statistics with attempted counts and explicit metric exclusions.
 * @param {SeriesResult} result Capture evidence to validate or render.
 * @param {Pick<ReportOptions, 'width'>} options Report-width settings.
 * @returns {string} Formatted series report.
 */
export const renderSeries = (
  result: SeriesResult,
  options: Pick<ReportOptions, 'width'> = {},
): string => {
  const width = reportWidth(options);
  const series = validateSeries(result);
  const measured = series.attempts.filter(({ phase }) => phase === 'measured').length;
  const warmup = series.attempts.length - measured;
  const lines = [
    `run-chart series · ${safeTerminalText(series.commandLabel)}`,
    `Attempts: ${measured} measured / ${series.requested.runs} requested; ${warmup} warmup / ${series.requested.warmup} requested`,
    `Result: ${series.completion.reason}; status ${series.completion.exitCode}`,
    ...Object.entries(series.statistics).map(([metric, statistic]) => {
      // Text rounds to three decimals; the series manifest keeps the unrounded values.
      const value = (entry: number | null) =>
        entry === null ? 'unavailable' : `${Number(entry.toFixed(3))} ${statistic.unit}`;
      return `${metric}: median ${value(statistic.median)}, min ${value(statistic.min)}, max ${value(statistic.max)}; ${statistic.count} included, ${statistic.excluded} excluded`;
    }),
    ...(series.completion.error
      ? [
          `Error [${safeTerminalText(series.completion.error.code)}]: ${safeTerminalText(series.completion.error.message, 512)}`,
        ]
      : []),
    'Warmups are excluded. Measured failures and unavailable metrics are excluded.',
    'CPU and RSS require complete quality and at least 90% interval coverage.',
    'Descriptive statistics only; no statistical significance is implied.',
  ];
  return `${lines.map((line) => wrapTerminalText(line, width)).join('\n')}\n`;
};
