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

const COLUMNS = 'pid=,ppid=,pgid=,lstart=,time=,utime=,stime=,rss=,state=';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Apple time is unlimited minutes, seconds, hundredths; it is not elapsed etime.
 *
 * @param {string} text Raw platform field or process record to parse.
 * @returns {number | null} CPU milliseconds, or null when the field is malformed or unsafe.
 */
export const parsePsTime = (text: string): number | null => {
  const match = /^(\d+):([0-5]\d)\.(\d{2})$/.exec(text);
  if (!match) return null;
  const milliseconds = Number(match[1]) * 60000 + Number(match[2]) * 1000 + Number(match[3]) * 10;
  return Number.isSafeInteger(milliseconds) ? milliseconds : null;
};

const integer = (text: string | undefined): number | null => {
  if (!text || !/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) ? value : null;
};

const matchesStartDate = (
  date: Date,
  year: number,
  month: number,
  day: number,
  time: RegExpExecArray,
): boolean =>
  date.getUTCFullYear() === year &&
  date.getUTCMonth() === month &&
  date.getUTCDate() === day &&
  date.getUTCHours() === Number(time[1]) &&
  date.getUTCMinutes() === Number(time[2]) &&
  date.getUTCSeconds() === Number(time[3]);

const residentBytes = (text: string | undefined): number | null => {
  const rssKiB = integer(text);
  const bytes = rssKiB === null ? null : rssKiB * 1024;
  return bytes !== null && Number.isSafeInteger(bytes) ? bytes : null;
};

const startIdentity = (fields: string[]): string | null => {
  const weekday = fields[3];
  const month = MONTHS.indexOf(fields[4] ?? '');
  const day = integer(fields[5]);
  const time = /^(\d{2}):(\d{2}):(\d{2})$/.exec(fields[6] ?? '');
  const year = integer(fields[7]);
  if (
    !weekday ||
    !WEEKDAYS.includes(weekday) ||
    month < 0 ||
    day === null ||
    !time ||
    year === null ||
    year < 1970 ||
    year > 9999
  )
    return null;
  const date = new Date(
    Date.UTC(year, month, day, Number(time[1]), Number(time[2]), Number(time[3])),
  );
  if (!matchesStartDate(date, year, month, day, time)) return null;
  return fields.slice(3, 8).join(' ');
};

/**
 * C locale with fixed columns; no command lines or environment are requested.
 *
 * @param {string} output Fixed-column process table from macOS ps.
 * @returns {ProcessSnapshot} Parsed process readings and normalized parse issues.
 */
export const parsePsOutput = (output: string): ProcessSnapshot => {
  const processes: ProcessReading[] = [];
  const issues: SnapshotIssue[] = [];
  const seen = new Set<number>();
  for (const line of output.split('\n')) {
    if (!line.trim()) continue;
    const fields = line.trim().split(/\s+/);
    const pid = integer(fields[0]);
    const ppid = integer(fields[1]);
    const pgid = integer(fields[2]);
    const startId = startIdentity(fields);
    const state = fields[12];
    if (
      fields.length !== 13 ||
      !pid ||
      ppid === null ||
      pgid === null ||
      !startId ||
      !state ||
      !/^[A-Za-z][A-Za-z0-9<+-]*$/.test(state) ||
      seen.has(pid)
    ) {
      issues.push({ pid, kind: 'parse' });
      continue;
    }
    seen.add(pid);
    const cpuTimeMs = parsePsTime(fields[8]!);
    const cpuUserTimeMs = parsePsTime(fields[9]!);
    const cpuSystemTimeMs = parsePsTime(fields[10]!);
    const rssBytes = residentBytes(fields[11]);
    if (
      cpuTimeMs === null ||
      cpuUserTimeMs === null ||
      cpuSystemTimeMs === null ||
      rssBytes === null
    )
      issues.push({ pid, kind: 'parse' });
    processes.push({
      pid,
      ppid,
      pgid,
      startId,
      state,
      cpuTimeMs,
      cpuUserTimeMs,
      cpuSystemTimeMs,
      rssBytes,
    });
  }
  return { processes, issues };
};

/**
 * Apple source: https://github.com/apple-oss-distributions/adv_cmds/blob/main/ps/print.c
 * @returns {SamplingBackend} macOS ps sampler with preflight and helper cleanup.
 */
export const createDarwinBackend = (): SamplingBackend => {
  const helpers = createHelperCommands();
  return {
    name: 'darwin-ps',
    preflight: async (signal) => {
      try {
        const result = await helpers.run(
          '/bin/ps',
          ['-p', String(process.pid), '-o', COLUMNS],
          signal,
        );
        const own = parsePsOutput(result.stdout).processes.find(({ pid }) => pid === process.pid);
        if (!own || own.cpuTimeMs === null || own.rssBytes === null)
          throw new Error('Own process metrics are unavailable.');
      } catch (cause) {
        if (signal?.aborted) throw samplingAbortError();
        throw new RunChartError(
          ERROR_CODES.PREFLIGHT,
          `Cannot read macOS process metrics with /bin/ps. ${backendFailureReason(cause)}`,
          { cause },
        );
      }
    },
    snapshot: async (signal) => {
      const result = await helpers.run('/bin/ps', ['-A', '-o', COLUMNS], signal);
      const snapshot = parsePsOutput(result.stdout);
      return {
        processes: snapshot.processes.filter(
          ({ pid }) => pid !== result.pid && pid !== process.pid,
        ),
        issues: snapshot.issues.filter(({ pid }) => pid !== result.pid && pid !== process.pid),
      };
    },
    dispose: helpers.dispose,
  };
};
