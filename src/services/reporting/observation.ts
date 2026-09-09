import type { ReportOptions } from '@model';
import { safeTerminalText, wrapTerminalText } from '@helpers/terminal-text';
import { formatSeconds } from '@helpers/units';
import type { ObservationResult } from '@model/observation';

import { renderMetricChart } from './charts';
import { renderCompactCharts } from './compact';
import { reportWidth } from './render';
import { measurementSummaryLines, warningLines } from './summary';

/**
 * Render observed resources and collection stop reason without inventing target termination.
 * @param {ObservationResult} result Capture evidence to validate or render.
 * @param {ReportOptions} options Width, chart mode and color settings.
 * @returns {string} Formatted observation report.
 */
export const renderObservationReport = (
  result: ObservationResult,
  options: ReportOptions = {},
): string => {
  const width = reportWidth(options);
  const wrap = (line: string) => wrapTerminalText(line, width);
  const lines = [
    `run-chart observation · ${safeTerminalText(result.commandLabel)}`,
    `Target PID: ${result.target.pid} | Observation ended: ${safeTerminalText(result.observation.reason)}`,
    `Observed duration: ${formatSeconds(result.durationMs)}. Target exit status is not recorded.`,
    ...measurementSummaryLines(result),
  ].map(wrap);
  if (result.history.dropped)
    lines.push(
      wrap(`${result.history.dropped} samples dropped; full-observation summary retained`),
    );
  if (
    !options.summary &&
    result.history.fromElapsedMs !== null &&
    result.history.toElapsedMs !== null
  )
    lines.push(
      wrap(
        `Chart window: ${(result.history.fromElapsedMs / 1000).toFixed(3)}–${(result.history.toElapsedMs / 1000).toFixed(3)} s`,
      ),
    );
  if (!options.summary) {
    if (options.compact || width < 48) {
      lines.push(
        '',
        ...renderCompactCharts(result, width, options.color === true),
        wrap('Sparklines: equal time bins; · = missing. CPU and RSS use separate scales.'),
      );
    } else {
      lines.push(
        '',
        `Observed CPU (%) [${result.measurement.cpuQuality}]`,
        renderMetricChart(result, 'cpu', width, options.color === true),
        '',
        `Observed sum RSS (MiB) [${result.measurement.rssQuality}]`,
        renderMetricChart(result, 'rss', width, options.color === true),
      );
    }
  }
  lines.push(
    '',
    ...warningLines(result).map(wrap),
    wrap(
      '100% CPU = one logical CPU. Sampling can miss brief work; summed RSS can count shared pages more than once.',
    ),
  );
  return `${lines.join('\n')}\n`;
};
