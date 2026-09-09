import type { Sample } from '@model';
import { formatBytes, formatCpu, formatSeconds } from '@helpers/units';

import type { LiveStream } from './types';

/** Keep one progress write pending; guard final terminal I/O until callbacks or close finish.
 * @param {LiveStream} stream - Destination stream and its terminal capabilities.
 * @param {boolean} enabled - Whether live progress updates are requested.
 * @returns {object} Progress update and terminal cleanup callbacks.
 */
export const createLiveDisplay = (stream: LiveStream, enabled: boolean) => {
  let latest: Sample | undefined;
  let pending = 0;
  let failed = false;
  let visible = false;
  let stopped = false;
  let cleanup: ReturnType<typeof setImmediate> | undefined;
  const active = enabled && stream.isTTY === true && process.env.TERM !== 'dumb';
  const release = () => {
    if (cleanup) clearImmediate(cleanup);
    cleanup = undefined;
    stream.removeListener('error', fail);
    stream.removeListener('close', close);
  };
  const releaseAfterWrite = () => {
    if (stopped && pending === 0 && cleanup === undefined) {
      // Writable emits write errors after the callback; retain the guard through that turn.
      cleanup = setImmediate(release);
    }
  };
  const fail = () => {
    failed = true;
    releaseAfterWrite();
  };
  const close = () => {
    failed = true;
    pending = 0;
    release();
  };
  const write = (text: string) => {
    pending++;
    try {
      stream.write(text, (error?: Error | null) => {
        pending = Math.max(0, pending - 1);
        if (error) failed = true;
        releaseAfterWrite();
      });
    } catch {
      pending = Math.max(0, pending - 1);
      failed = true;
      releaseAfterWrite();
    }
  };
  if (active) {
    stream.on('error', fail);
    stream.once('close', close);
  }
  const timer = active
    ? setInterval(() => {
        if (!latest || pending > 0 || failed || stream.writableNeedDrain || stream.destroyed)
          return;
        const sample = latest;
        latest = undefined;
        const line = `${formatSeconds(sample.elapsedMs)} | CPU ${formatCpu(sample.observedCpuPercent)} | RSS ${formatBytes(sample.observedRssBytes)} | ${sample.observedProcessCount} processes | ${sample.cpuQuality}/${sample.rssQuality}`;
        visible = true;
        write(`\r\x1b[2K${line.slice(0, Math.max(1, (stream.columns ?? 80) - 1))}`);
      }, 200)
    : undefined;
  timer?.unref();
  return {
    update: (sample: Sample) => {
      if (active && !stopped) latest = sample;
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      if (timer) clearInterval(timer);
      latest = undefined;
      if (!active) return;
      // Queue only this bounded final clear before the caller starts writing its report.
      if (visible && !failed && !stream.destroyed) write('\r\x1b[2K');
      if (pending === 0 && cleanup === undefined) release();
    },
  };
};
