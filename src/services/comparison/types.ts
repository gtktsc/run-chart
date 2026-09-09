import type { MetricQuality, RunResult } from '@model';
import type { ComparisonMetric, ComparisonMetricId } from '@model/comparison';
import type { ObservationResult } from '@model/observation';

import type { normalizeComparisonOptions } from './options';

/** Validated budgets shared by comparison checks. */
export type ComparisonCheckOptions = ReturnType<typeof normalizeComparisonOptions>;

/** Workload and observation evidence accepted for comparison. */
export type ComparableResult = RunResult | ObservationResult;

/** Whole-capture measurements used by numeric metric definitions. */
export type ComparedMeasurements = Pick<RunResult, 'durationMs' | 'summary' | 'measurement'>;

/** Metric value with its quality and interval coverage. */
export type Reading = Readonly<{
  value: number | null;
  quality: MetricQuality;
  coverage: number | null;
}>;

/** Numeric source, display units and formatting for one compared metric. */
export type MetricDefinition = Readonly<{
  id: ComparisonMetricId;
  label: string;
  unit: ComparisonMetric['unit'];
  scale: number;
  precision: number;
  read: (result: ComparedMeasurements) => Reading;
}>;
