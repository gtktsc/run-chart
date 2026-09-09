import type { RunResult } from '@model';
import { safeTerminalText } from '@helpers/terminal-text';
import { formatBytes, formatCpu, formatSeconds } from '@helpers/units';
import type { ProcessDetail } from '@model/sample';

const contributor = (entry: ProcessDetail): string =>
  `  PID ${entry.pid} [${safeTerminalText(entry.processId, 12)}], parent ${entry.ppid}${entry.parentProcessId === null ? ' (outside observation)' : ''}: CPU ${formatCpu(entry.observedCpuPercent)}; RSS ${formatBytes(entry.observedRssBytes)}; ${entry.cpuQuality}/${entry.rssQuality}`;

/**
 * Show peak timing and bounded contributors without inferring lifetime rankings.
 * @param {Pick<RunResult, 'summary' | 'history'>} result Capture evidence to validate or render.
 * @returns {string[]} Peak contributor summary lines.
 */
export const processSummaryLines = (result: Pick<RunResult, 'summary' | 'history'>): string[] => {
  const lines: string[] = [];
  const peaks = result.summary.peaks;
  if (peaks) {
    for (const metric of ['cpu', 'rss'] as const) {
      const peak = peaks[metric];
      if (!peak) continue;
      lines.push(
        `${metric === 'cpu' ? 'CPU' : 'RSS'} peak observed at ${formatSeconds(peak.elapsedMs)}`,
      );
      if (peak.processes?.length) {
        lines.push(`${metric.toUpperCase()} contributors at that peak (snapshot ranking):`);
        lines.push(...peak.processes.map(contributor));
      }
    }
  }
  if (result.history.processDetailsDropped)
    lines.push(
      `${result.history.processDetailsDropped} retained sample detail blocks pruned; numeric samples and peak details retained.`,
    );
  return lines;
};
