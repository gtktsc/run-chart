import { sparkline } from 'simple-ascii-chart';

import type { RunResult } from '@model';

import { sparklineTimeBins } from './charts';

/**
 * Produces illustrative CPU/RSS sparklines; the whole-run summary is rendered separately.
 * @param {Pick<RunResult, 'samples'>} result Capture evidence to validate or render.
 * @param {number} width Available terminal columns.
 * @param {boolean} color Whether ANSI colors are enabled.
 * @returns {string[]} Compact CPU and RSS chart lines.
 */
export const renderCompactCharts = (
  result: Pick<RunResult, 'samples'>,
  width: number,
  color: boolean,
): string[] => {
  if (result.samples.length === 0) return ['No retained measurements'];
  return (['cpu', 'rss'] as const).map((metric) => {
    const values = sparklineTimeBins(
      result.samples.map((entry) => [
        entry.elapsedMs,
        metric === 'cpu' ? entry.observedCpuPercent : entry.observedRssBytes,
      ]),
      Math.max(2, width - 6),
    );
    const symbols = { empty: '·' };
    const options = color
      ? { symbols, color: metric === 'cpu' ? ('ansiCyan' as const) : ('ansiMagenta' as const) }
      : { symbols };
    return `${metric.toUpperCase()} ${sparkline(values, options)}`;
  });
};
