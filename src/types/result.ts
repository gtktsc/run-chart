import type { MetricQuality, ProcessDetail, Sample } from './sample';

/** Earliest observation of a whole-run maximum, retained independently from history.
 */
export type MetricPeak = Readonly<{
  elapsedMs: number;
  value: number;
  processes?: readonly ProcessDetail[];
}>;

/** A bounded, deduplicated diagnostic without process execution details.
 */
export type Diagnostic = Readonly<{ code: string; message: string; count: number }>;

/** Incremental statistics over all samples, including discarded history.
 */
export type RunSummary = Readonly<{
  averageCpuPercent: number | null;
  maxCpuPercent: number | null;
  maxObservedRssBytes: number | null;
  maxObservedProcessCount: number;
  cpuCoveredMs: number;
  cpuCoverageRatio: number;
  cpuPartialIntervals: number;
  rssPartialSamples: number;
  peaks?: Readonly<{ cpu: MetricPeak | null; rss: MetricPeak | null }>;
  /** Observed component time over comparable intervals, never lifetime child counters. */
  cpuBreakdown?: Readonly<{
    userMs: number | null;
    systemMs: number | null;
    coveredMs: number;
    quality: MetricQuality;
  }>;
  /** Trapezoidal average across adjacent available RSS observations. */
  rssAverage?: Readonly<{
    bytes: number | null;
    coveredMs: number;
    quality: MetricQuality;
  }>;
  /** Whole-run collection timing; not a measurement of total monitor overhead. */
  collection?: Readonly<{
    meanDurationMs: number | null;
    maxDurationMs: number | null;
    maxSchedulingDelayMs: number | null;
  }>;
}>;

/** Versioned, portable result. Only the explicitly public label identifies the command.
 */
export type RunResult = Readonly<{
  schemaVersion: 1;
  toolVersion: string;
  commandLabel: string;
  platform: string;
  arch: string;
  nodeVersion: string;
  backend: 'linux-proc' | 'darwin-ps';
  startedAt: string;
  durationMs: number;
  termination: Readonly<{
    exitCode: number | null;
    signal: string | null;
    interrupted: boolean;
    requestedSignal: 'SIGINT' | 'SIGTERM' | null;
    escalated: boolean;
    timedOut?: boolean;
  }>;
  measurement: Readonly<{
    intervalMs: number;
    maxSamples: number;
    topProcesses?: number;
    cpuQuality: MetricQuality;
    rssQuality: MetricQuality;
    diagnostics: readonly Diagnostic[];
  }>;
  samples: readonly Sample[];
  summary: RunSummary;
  history: Readonly<{
    collected: number;
    retained: number;
    dropped: number;
    /** Detail blocks removed to keep their independent memory budget; numeric samples remain. */
    processDetailsDropped?: number;
    fromElapsedMs: number | null;
    toElapsedMs: number | null;
  }>;
}>;
