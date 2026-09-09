import { readdir, readFile } from 'node:fs/promises';

import { ERROR_CODES } from '@constants';
import { backendFailureReason } from '@helpers/backend-error';
import { RunChartError } from '@services/errors';
import type {
  ProcessReading,
  ProcessSnapshot,
  SamplingBackend,
  SnapshotIssue,
} from '@services/sampling/types';

import { createHelperCommands, samplingAbortError } from './helpers';

import type { LinuxIo } from './types';

const unsigned = (text: string | undefined): number | null => {
  if (text === undefined || !/^\d+$/.test(text)) return null;
  const number = Number(text);
  return Number.isSafeInteger(number) ? number : null;
};

const cpuMilliseconds = (ticks: number | null, clockTicks: number): number | null => {
  if (ticks === null || !Number.isSafeInteger(ticks)) return null;
  const milliseconds = (ticks / clockTicks) * 1000;
  return Number.isFinite(milliseconds) && milliseconds <= Number.MAX_SAFE_INTEGER
    ? milliseconds
    : null;
};

const residentBytes = (pages: number | null, pageSize: number): number | null => {
  const bytes = pages === null ? null : pages * pageSize;
  return bytes !== null && Number.isSafeInteger(bytes) ? bytes : null;
};

/**
 * Linux fields and units: https://man7.org/linux/man-pages/man5/proc_pid_stat.5.html
 *
 * @param {string} text Raw platform field or process record to parse.
 * @param {number} clockTicks Host clock ticks per second.
 * @param {number} pageSize Host memory page size, in bytes.
 * @returns {ProcessReading} Process identity and available CPU and resident-memory metrics.
 */
export const parseProcStat = (
  text: string,
  clockTicks: number,
  pageSize: number,
): ProcessReading => {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 1 || close <= open) throw new Error('Malformed process stat record.');
  const pid = unsigned(text.slice(0, open).trim());
  const fields = text
    .slice(close + 1)
    .trim()
    .split(/\s+/);
  const ppid = unsigned(fields[1]);
  const pgid = unsigned(fields[2]);
  const startId = fields[19];
  const state = fields[0];
  if (
    !pid ||
    ppid === null ||
    pgid === null ||
    !state ||
    !/^[A-Za-z]$/.test(state) ||
    !startId ||
    !/^\d+$/.test(startId) ||
    fields.length < 22
  ) {
    throw new Error('Malformed process stat identity.');
  }
  const userTicks = unsigned(fields[11]);
  const systemTicks = unsigned(fields[12]);
  const rssPages = unsigned(fields[21]);
  const totalTicks = userTicks !== null && systemTicks !== null ? userTicks + systemTicks : null;
  const rss = residentBytes(rssPages, pageSize);
  return {
    pid,
    ppid,
    pgid,
    startId,
    state,
    cpuTimeMs: cpuMilliseconds(totalTicks, clockTicks),
    cpuUserTimeMs: cpuMilliseconds(userTicks, clockTicks),
    cpuSystemTimeMs: cpuMilliseconds(systemTicks, clockTicks),
    rssBytes: rss,
  };
};

const systemIo = (): LinuxIo => {
  const helpers = createHelperCommands();
  return {
    listPids: () => readdir('/proc'),
    readStat: (pid, signal) => readFile(`/proc/${pid}/stat`, { encoding: 'utf8', signal }),
    getconf: async (name, signal) => (await helpers.run('/usr/bin/getconf', [name], signal)).stdout,
    dispose: helpers.dispose,
  };
};

/**
 * Only preflight reads host configuration; every later snapshot uses the same units.
 *
 * @param {LinuxIo} [io] Linux filesystem and host-unit operations.
 * @returns {SamplingBackend} Linux proc sampler using preflight-verified host units.
 */
export const createLinuxBackend = (io: LinuxIo = systemIo()): SamplingBackend => {
  const cancellation = new AbortController();
  const pending = new Set<Promise<ProcessSnapshot>>();
  let clockTicks = 0;
  let pageSize = 0;

  const snapshot = async (signal: AbortSignal): Promise<ProcessSnapshot> => {
    if (signal.aborted) throw samplingAbortError();
    if (!clockTicks || !pageSize) throw new Error('Linux backend requires preflight.');
    const names = (await io.listPids()).filter((name) => /^\d+$/.test(name));
    const processes: ProcessReading[] = [];
    const issues: SnapshotIssue[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < names.length) {
        if (signal.aborted) throw samplingAbortError();
        const pid = Number(names[next++]);
        if (pid === process.pid) continue;
        let raw: string;
        try {
          raw = await io.readStat(pid, signal);
        } catch (error) {
          if (signal.aborted) throw samplingAbortError();
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== 'ENOENT' && code !== 'ESRCH')
            issues.push({
              pid,
              kind: code === 'EACCES' || code === 'EPERM' ? 'permission' : 'read',
            });
          continue;
        }
        try {
          const reading = parseProcStat(raw, clockTicks, pageSize);
          if (reading.pid !== pid) throw new Error('Process stat identity mismatch.');
          processes.push(reading);
          if (reading.cpuTimeMs === null || reading.rssBytes === null)
            issues.push({ pid, kind: 'parse' });
        } catch {
          issues.push({ pid, kind: 'parse' });
        }
      }
    };
    const workers = await Promise.allSettled(
      Array.from({ length: Math.min(32, names.length) }, worker),
    );
    const failure = workers.find((result) => result.status === 'rejected');
    if (failure?.status === 'rejected') throw failure.reason;
    if (signal.aborted) throw samplingAbortError();
    return {
      processes: processes.sort((a, b) => a.pid - b.pid),
      issues: issues.sort((a, b) => (a.pid ?? 0) - (b.pid ?? 0)),
    };
  };

  return {
    name: 'linux-proc',
    preflight: async (signal) => {
      const combined = signal
        ? AbortSignal.any([signal, cancellation.signal])
        : cancellation.signal;
      if (combined.aborted) throw samplingAbortError();
      try {
        const values = await Promise.all([
          io.getconf('CLK_TCK', combined),
          io.getconf('PAGESIZE', combined),
        ]);
        clockTicks = unsigned(values[0].trim()) ?? 0;
        pageSize = unsigned(values[1].trim()) ?? 0;
        if (!clockTicks || !pageSize) throw new Error('Invalid getconf result.');
        const own = parseProcStat(await io.readStat(process.pid, combined), clockTicks, pageSize);
        if (own.pid !== process.pid || own.cpuTimeMs === null || own.rssBytes === null)
          throw new Error('Own process metrics are unavailable.');
      } catch (cause) {
        if (combined.aborted) throw samplingAbortError();
        throw new RunChartError(
          ERROR_CODES.PREFLIGHT,
          `Cannot read Linux process metrics or getconf units. ${backendFailureReason(cause)}`,
          { cause },
        );
      }
    },
    snapshot: (signal) => {
      const combined = signal
        ? AbortSignal.any([signal, cancellation.signal])
        : cancellation.signal;
      const operation = snapshot(combined);
      pending.add(operation);
      void operation.then(
        () => pending.delete(operation),
        () => pending.delete(operation),
      );
      return operation;
    },
    dispose: async () => {
      cancellation.abort();
      await io.dispose();
      await Promise.allSettled([...pending]);
    },
  };
};
