import type { Diagnostic, MetricQuality, RunResult, RunSummary, Sample } from '@model';
import type { MetricPeak } from '@model/result';

/**
 * Internal OS observation; never serialized. CPU includes only this process's user/system time.
 */
export type ProcessReading = Readonly<{
  pid: number;
  ppid: number;
  pgid: number;
  startId: string;
  cpuTimeMs: number | null;
  cpuUserTimeMs?: number | null;
  cpuSystemTimeMs?: number | null;
  rssBytes: number | null;
  state: string;
}>;
/**
 * An unreadable process or snapshot-wide issue with a normalized category.
 */
export type SnapshotIssue = Readonly<{ pid: number | null; kind: 'permission' | 'parse' | 'read' }>;
/**
 * Observed process records and normalized collection issues.
 */
export type ProcessSnapshot = Readonly<{
  processes: readonly ProcessReading[];
  issues: readonly SnapshotIssue[];
}>;
/**
 * Observed original group identities retained for post-leader shutdown checks.
 */
export type GroupIdentity = Readonly<{
  rootIdentity: string | undefined;
  members: ReadonlyMap<number, string>;
}>;
/**
 * Platform resource sampler with explicit setup and cleanup.
 */
export type SamplingBackend = {
  name: RunResult['backend'];
  preflight: (signal?: AbortSignal) => Promise<void>;
  snapshot: (signal?: AbortSignal) => Promise<ProcessSnapshot>;
  dispose: () => Promise<void>;
};
/**
 * Visible target processes and whether tree membership is incomplete.
 */
export type SelectedTree = Readonly<{ processes: readonly ProcessReading[]; partial: boolean }>;
/**
 * Bounded retained observations and statistics covering every collected sample.
 */
export type HistoryState = {
  add: (sample: Sample) => void;
  finish: (durationMs: number) => {
    samples: Sample[];
    history: RunResult['history'];
    summary: RunSummary;
    cpuQuality: MetricQuality;
    rssQuality: MetricQuality;
  };
};
/**
 * Bounded diagnostic categories with repeat counts.
 */
export type DiagnosticStore = {
  add: (code: string, message: string) => void;
  values: () => Diagnostic[];
};

/**
 * Mutable retained copy, allowing old process-detail rows to be discarded.
 */
export type RetainedSample = { -readonly [Key in keyof Sample]: Sample[Key] };

/**
 * Per-snapshot sums and comparability flags for CPU and RSS observations.
 */
export type AggregateTotals = {
  cpuDelta: number;
  pairs: number;
  userDelta: number;
  systemDelta: number;
  breakdownPairs: number;
  rssSum: number;
  rssReadings: number;
  cpuPartial: boolean;
  breakdownPartial: boolean;
  processCpu: Map<number, number | null> | undefined;
};

/**
 * Full-run metric totals, peaks, availability, and collection timing.
 */
export type HistoryStatistics = {
  cpuPeak: MetricPeak | null;
  rssPeak: MetricPeak | null;
  collected: number;
  weightedCpu: number;
  coveredMs: number;
  maxCpu: number | null;
  maxRss: number | null;
  maxProcesses: number;
  cpuPartialIntervals: number;
  rssPartialSamples: number;
  cpuIncomplete: boolean;
  rssIncomplete: boolean;
  userMs: number;
  systemMs: number;
  breakdownCoveredMs: number;
  breakdownIncomplete: boolean;
  rssIntegral: number;
  rssCoveredMs: number;
  rssAverageIncomplete: boolean;
  previous: Sample | undefined;
  meanCollectionMs: number;
  maxCollectionMs: number;
  maxSchedulingDelayMs: number;
};

/**
 * Live process indexes and visibility sets for one tree selection.
 */
export type TreeIndex = {
  byPid: Map<number, ProcessReading>;
  children: Map<number, ProcessReading[]>;
  present: Set<number>;
  unreadable: Set<number | null>;
};
