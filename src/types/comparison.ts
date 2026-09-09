import type { ObservationResult } from './observation';
import type { RunResult } from './result';
import type { MetricQuality } from './sample';

/** Whole-run metrics that support explicit regression budgets.
 */
export type CheckedMetric = 'durationMs' | 'observedCpuMs' | 'maxObservedRssBytes';

/** Display metrics use raw milliseconds, bytes, CPU percent or process counts.
 */
export type ComparisonMetricId =
  CheckedMetric | 'averageCpuPercent' | 'maxCpuPercent' | 'averageRssBytes' | 'maxProcesses';

/** Allowed increases; when both are available, regression must exceed both limits.
 */
export type RegressionThreshold = Readonly<{ absolute?: number; percent?: number }>;

/** Checks are opt-in, require a threshold, and default to 90% metric coverage.
 */
export type ComparisonOptions = Readonly<{
  check?: boolean;
  minCoverage?: number;
  thresholds?: Readonly<Partial<Record<CheckedMetric, RegressionThreshold>>>;
}>;

/** Public run metadata and whole-run summaries, without retained samples or execution details.
 */
export type ComparisonRun = Pick<
  RunResult,
  | 'commandLabel'
  | 'platform'
  | 'arch'
  | 'nodeVersion'
  | 'toolVersion'
  | 'backend'
  | 'startedAt'
  | 'durationMs'
  | 'termination'
  | 'measurement'
  | 'summary'
  | 'history'
>;

/** Observation contexts retain their stop reason and never contain a target exit status.
 */
export type ComparisonObservation = Omit<ComparisonRun, 'termination'> &
  Pick<ObservationResult, 'kind' | 'target' | 'observation'>;
/** Comparable command or observation metadata.
 */
export type ComparisonContext = ComparisonRun | ComparisonObservation;

/** Numeric values remain unrounded; null means unavailable, including undefined percentages.
 */
export type ComparisonMetric = Readonly<{
  id: ComparisonMetricId;
  unit: 'ms' | 'bytes' | 'percent' | 'count';
  baseline: number | null;
  candidate: number | null;
  delta: number | null;
  changePercent: number | null;
  baselineQuality: MetricQuality;
  candidateQuality: MetricQuality;
  baselineCoverageRatio: number | null;
  candidateCoverageRatio: number | null;
}>;

/** Retention limits are descriptive differences and do not invalidate whole-run checks.
 */
export type ComparisonMismatch = Readonly<{
  field:
    | 'platform'
    | 'arch'
    | 'backend'
    | 'toolVersion'
    | 'nodeVersion'
    | 'intervalMs'
    | 'maxSamples'
    | 'termination'
    | 'kind'
    | 'observationWindow';
  label: string;
  baseline: string | number;
  candidate: string | number;
  affectsCheck: boolean;
}>;

/** Machine-readable explanation for a check that cannot reach a reliable conclusion.
 */
export type ComparisonCheckReason = Readonly<{
  code:
    | 'incompatible-results'
    | 'unsuccessful-run'
    | 'unavailable-metric'
    | 'incomplete-quality'
    | 'insufficient-coverage'
    | 'percentage-unavailable'
    | 'unsuccessful-observation'
    | 'observation-duration';
  message: string;
}>;

/** One requested metric budget, evaluated independently of unrelated measurements.
 */
export type ComparisonMetricCheck = Readonly<{
  metric: CheckedMetric;
  threshold: RegressionThreshold;
  status: 'pass' | 'regression' | 'inconclusive';
  reasons: readonly ComparisonCheckReason[];
}>;

/** Inconclusive requested metrics take precedence over regressions in the combined status.
 */
export type ComparisonCheck = Readonly<{
  status: 'disabled' | 'pass' | 'regression' | 'inconclusive';
  exitCode: 0 | 3 | 4;
  minCoverage: number;
  metrics: readonly ComparisonMetricCheck[];
}>;

/** Versioned descriptive comparison; it is distinct from a saved RunResult.
 */
export type ComparisonResult = Readonly<{
  schemaVersion: 1;
  kind: 'comparison';
  baseline: ComparisonContext;
  candidate: ComparisonContext;
  metrics: readonly ComparisonMetric[];
  compatibility: Readonly<{ compatible: boolean; mismatches: readonly ComparisonMismatch[] }>;
  check: ComparisonCheck;
}>;

/** Supported CLI comparison outputs.
 */
export type ComparisonFormat = 'text' | 'json' | 'markdown';
