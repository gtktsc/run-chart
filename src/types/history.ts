import type { ObservationResult } from './observation';
import type { RunResult } from './result';
import type { MetricQuality } from './sample';

/** Flat catalog evidence projected from an immutable saved result. */
export type HistoryEntry = Readonly<{
  schemaVersion: 1;
  id: string;
  kind: 'run' | 'observation';
  artifact: string;
  sha256: string;
  timeline: string | null;
  commandLabel: string;
  startedAt: string;
  toolVersion: string;
  platform: string;
  arch: string;
  nodeVersion: string;
  backend: RunResult['backend'];
  durationMs: number;
  observedCpuMs: number | null;
  averageCpuPercent: number | null;
  maxCpuPercent: number | null;
  averageRssBytes: number | null;
  maxObservedRssBytes: number | null;
  cpuQuality: MetricQuality;
  rssQuality: MetricQuality;
  cpuCoverageRatio: number;
  rssCoverageRatio: number | null;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean | null;
  interrupted: boolean;
  observationReason: ObservationResult['observation']['reason'] | null;
  samplesCollected: number;
  samplesRetained: number;
  samplesDropped: number;
  seriesId: string | null;
  phase: 'warmup' | 'measured' | null;
  attempt: number | null;
}>;

/** Artifact identity and optional related files within one history directory. */
export type HistoryReference = Readonly<{
  id: string;
  artifact: string;
  sha256: string;
  timeline?: string | null;
  seriesId?: string | null;
  phase?: HistoryEntry['phase'];
  attempt?: number | null;
}>;

/** Exact label and inclusive date filters followed by stable sorting and pagination. */
export type HistoryQueryOptions = Readonly<{
  label?: string;
  kind?: HistoryEntry['kind'];
  since?: string;
  until?: string;
  phase?: Exclude<HistoryEntry['phase'], null>;
  sortBy?: 'startedAt' | 'durationMs' | 'averageCpuPercent' | 'maxObservedRssBytes';
  descending?: boolean;
  limit?: number;
  offset?: number;
}>;

/** Optional completed timeline to retain alongside a saved result. */
export type HistorySaveOptions = Readonly<{ timeline?: string }>;
