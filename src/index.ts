export { runCommand } from './services/command/run';
export {
  importHistoryArtifact,
  listHistory,
  readHistoryResult,
  rebuildHistory,
  saveHistoryResult,
  saveHistorySeries,
} from './services/history/store';
export { exportHistoryCsv, renderHistoryEntries } from './services/history/render';
export type { HistoryEntry, HistoryQueryOptions, HistorySaveOptions } from './types/history';
export { repeatCommand } from './services/series/run';
export { parseSeries, serializeSeries } from './services/series/serialize';
export { renderSeries } from './services/series/render';
export type {
  RepeatOptions,
  RepeatOutcome,
  SeriesResult,
  SeriesAttempt,
  SeriesCompletion,
  SeriesMetricStatistics,
} from './types/series';
export { observeCommand } from './services/observation/command';
export { observeProcess } from './services/observation/process';
export {
  parseObservationResult,
  serializeObservationResult,
} from './services/serialization/observation';
export { renderObservationReport } from './services/reporting/observation';
export type {
  ObservationTarget,
  ObservationOptions,
  ObservationResult,
  ObservationStopReason,
  ProcessObservation,
} from './types/observation';
export { compareResults } from './services/comparison/compare';
export { renderComparisonResult } from './services/reporting/compare';
export { prepareTimeline } from './services/timeline/write';
export { validateTimeline, iterateTimelineSamples } from './services/timeline/read';
export { renderTimelineReport, iterateTimelineCsv } from './services/timeline/render';
export type { TimelineOptions, TimelineWriter } from './types/timeline';
export type {
  ComparisonOptions,
  ComparisonResult,
  ComparisonFormat,
  ComparisonMetric,
  ComparisonMetricCheck,
  RegressionThreshold,
  CheckedMetric,
} from './types/comparison';
export { renderReport } from './services/reporting/render';
export { serializeResult } from './services/serialization/serialize';
export { parseResult } from './services/serialization/parse';
export { RunChartError } from './services/errors';
export {
  DEFAULT_INTERVAL_MS,
  DEFAULT_MAX_SAMPLES,
  DEFAULT_REPORT_WIDTH,
  ERROR_CODES,
} from './constants';
export type {
  CommandSpec,
  RunOptions,
  ReportOptions,
  Sample,
  MetricQuality,
  RunResult,
  RunSummary,
  Diagnostic,
  ProcessDetail,
  MetricPeak,
  LiveSample,
  CommandObservation,
} from './types';
