import type { CommandSpec } from './command';
import type { RunOptions } from './options';
import type { RunResult } from './result';
import type { MetricQuality } from './sample';

/** Explicit sequential repetitions; warmups default to zero and outputDir must be new.
 */
export type RepeatOptions = Readonly<{
  runs: number;
  warmup?: number;
  outputDir: string;
  runOptions?: RunOptions;
}>;

/** Compact public evidence for one executed attempt; file is null if saving that run failed.
 */
export type SeriesAttempt = Readonly<{
  phase: 'warmup' | 'measured';
  index: number;
  file: string | null;
  durationMs: number;
  observedCpuMs: number | null;
  maxObservedRssBytes: number | null;
  cpuQuality: MetricQuality;
  rssQuality: MetricQuality;
  cpuCoverageRatio: number;
  rssCoverageRatio: number | null;
  termination: RunResult['termination'];
}>;

/** Descriptive distribution of eligible measured attempts, with exclusions counted explicitly.
 */
export type SeriesMetricStatistics = Readonly<{
  unit: 'ms' | 'bytes';
  count: number;
  excluded: number;
  min: number | null;
  median: number | null;
  max: number | null;
}>;

/** A series can stop normally, on a workload failure, or before any workload could start.
 */
export type SeriesCompletion = Readonly<{
  reason: 'completed' | 'run-failed' | 'timed-out' | 'interrupted' | 'run-error' | 'artifact-error';
  exitCode: number;
  error?: Readonly<{ code: string; message: string }>;
}>;

/** Versioned manifest; filenames are inert references to separate private RunResult artifacts.
 */
export type SeriesResult = Readonly<{
  schemaVersion: 1;
  kind: 'series';
  toolVersion: string;
  commandLabel: string;
  startedAt: string;
  requested: Readonly<{ runs: number; warmup: number }>;
  attempts: readonly SeriesAttempt[];
  completion: SeriesCompletion;
  statisticsMinCoverage: 0.9;
  statistics: Readonly<
    Record<'durationMs' | 'observedCpuMs' | 'maxObservedRssBytes', SeriesMetricStatistics>
  >;
}>;

/** In-memory evidence survives publication failure. manifestSaved records publication; later temporary-file cleanup failure can update result and cliExitCode after that immutable save.
 */
export type RepeatOutcome = Readonly<{
  result: SeriesResult;
  cliExitCode: number;
  manifestSaved: boolean;
}>;

/** Internal invocation seam lets the CLI retain its existing signal and live-display ownership.
 */
export type RepeatRunner = (
  command: CommandSpec,
  options: RunOptions,
  phase: SeriesAttempt['phase'],
  index: number,
) => Promise<RunResult>;
