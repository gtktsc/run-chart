import { createHash } from 'node:crypto';

import type { ProcessDetail, Sample } from '@model/sample';

import type { ProcessReading } from './types';

/**
 * Stable within and across snapshots without exposing platform start-time text.
 *
 * @param {Pick<ProcessReading, 'pid' | 'startId'>} reading Process record whose PID and start identity identify one lifetime.
 * @returns {string} Stable digest of process identifier and start identity.
 */
export const processIdentity = (reading: Pick<ProcessReading, 'pid' | 'startId'>): string =>
  createHash('sha256').update(`${reading.pid}\0${reading.startId}`).digest('hex');

/**
 * Rank own-process metrics independently, materializing only the requested contributors.
 *
 * @param {readonly ProcessReading[]} readings Simultaneous process records for the selected tree.
 * @param {ReadonlyMap<number, number | null>} cpu Per-process interval CPU percentages, with unavailable values represented by null.
 * @param {number} limit Maximum contributors returned per metric.
 * @returns {object} Independently ranked CPU and RSS contributors.
 */
export const processDetails = (
  readings: readonly ProcessReading[],
  cpu: ReadonlyMap<number, number | null>,
  limit: number,
): NonNullable<Sample['processes']> => {
  const byPid = new Map(readings.map((reading) => [reading.pid, reading]));
  const details = new Map<number, ProcessDetail>();
  const detail = (reading: ProcessReading): ProcessDetail => {
    const existing = details.get(reading.pid);
    if (existing) return existing;
    const parent = byPid.get(reading.ppid);
    const percent = cpu.get(reading.pid);
    const observedCpuPercent =
      percent !== undefined && percent !== null && Number.isFinite(percent) ? percent : null;
    const result: ProcessDetail = {
      processId: processIdentity(reading),
      parentProcessId: parent ? processIdentity(parent) : null,
      pid: reading.pid,
      ppid: reading.ppid,
      observedCpuPercent,
      observedRssBytes: reading.rssBytes,
      cpuQuality: observedCpuPercent === null ? 'unavailable' : 'complete',
      rssQuality: reading.rssBytes === null ? 'unavailable' : 'complete',
    };
    details.set(reading.pid, result);
    return result;
  };
  const rank = (metric: (reading: ProcessReading) => number | null) =>
    readings
      .filter((reading) => {
        const value = metric(reading);
        return value !== null && Number.isFinite(value);
      })
      .sort((a, b) => metric(b)! - metric(a)! || a.pid - b.pid)
      .slice(0, limit)
      .map(detail);
  return {
    cpu: rank((reading) => cpu.get(reading.pid) ?? null),
    rss: rank((reading) => reading.rssBytes),
  };
};
