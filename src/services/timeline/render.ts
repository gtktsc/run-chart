import { sparkline } from 'simple-ascii-chart';

import { DEFAULT_REPORT_WIDTH } from '@constants';
import type { ReportOptions } from '@model';
import { wrapTerminalText } from '@helpers/terminal-text';
import { renderMetricPoints } from '@services/reporting/charts';
import { renderReport } from '@services/reporting/render';
import { SAMPLES_CSV_HEADER, serializeSampleCsv } from '@services/serialization/csv';

import { createTimelineBins } from './bins';
import { timelineError } from './format';
import { openTimeline, scanTimeline, validateOpenTimeline } from './read';

/** Validates the complete file before emitting a header or any CSV rows.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {AsyncGenerator<string>} CSV header and validated sample rows.
 */
export async function* iterateTimelineCsv(path: string): AsyncGenerator<string> {
  const file = await openTimeline(path);
  try {
    await validateOpenTimeline(file);
    yield `${SAMPLES_CSV_HEADER}\n`;
    for await (const sample of scanTimeline(file)) yield `${serializeSampleCsv(sample)}\n`;
  } catch (cause) {
    throw timelineError(path, cause);
  } finally {
    await file.close();
  }
}

/** Renders the original summary with full-history charts from bounded time bins.
 * @param {string} path - Filesystem path for the artifact.
 * @param {ReportOptions} [options] - Options controlling the operation.
 * @returns {Promise<string>} Report built from the complete timeline and bounded display bins.
 */
export const renderTimelineReport = async (
  path: string,
  options: ReportOptions = {},
): Promise<string> => {
  const file = await openTimeline(path);
  try {
    const result = await validateOpenTimeline(file);
    // The existing renderer owns option validation and complete-run explanatory text.
    renderReport(result, options);
    const summary = renderReport(result, { ...options, compact: false, summary: true });
    if (options.summary) return summary;
    const width = options.width ?? DEFAULT_REPORT_WIDTH;
    const compact = options.compact === true || width < 48;
    const bins = createTimelineBins(result.durationMs, Math.max(2, width - (compact ? 6 : 12)));
    for await (const sample of scanTimeline(file)) bins.add(sample);
    const lines = [
      summary.trimEnd(),
      '',
      wrapTerminalText(
        `Timeline: ${result.history.collected} samples; entire observation window`,
        width,
      ),
    ];
    for (const metric of ['cpu', 'rss'] as const) {
      if (compact) {
        lines.push(
          `${metric.toUpperCase()} ${sparkline(bins.compact(metric), {
            symbols: { empty: '·' },
            ...(options.color
              ? { color: metric === 'cpu' ? ('ansiCyan' as const) : ('ansiMagenta' as const) }
              : {}),
          })}`,
        );
      } else {
        lines.push(
          '',
          metric === 'cpu'
            ? `Observed CPU (%) [${result.measurement.cpuQuality}]`
            : `Observed sum RSS (MiB) [${result.measurement.rssQuality}]`,
          renderMetricPoints(
            bins.points(metric),
            metric,
            width,
            options.color === true,
            result.durationMs,
          ),
        );
      }
    }
    lines.push(
      wrapTerminalText(
        'Timeline charts retain time-bin peaks and gaps; no interpolation across missing observations.',
        width,
      ),
    );
    return `${lines.join('\n')}\n`;
  } catch (cause) {
    throw timelineError(path, cause);
  } finally {
    await file.close();
  }
};
