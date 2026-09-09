import { safeTerminalText } from '@helpers/terminal-text';
import type {
  ComparisonContext,
  ComparisonMismatch,
  ComparisonOptions,
  ComparisonResult,
} from '@model/comparison';
import type { ObservationResult } from '@model/observation';
import { terminationText } from '@services/reporting/summary';
import { validateObservationResult } from '@services/serialization/observation';
import { validateResult } from '@services/validation/result';

import { evaluateComparison } from './check';
import { comparisonMetrics } from './metrics';
import { normalizeComparisonOptions } from './options';

import type { ComparableResult } from './types';

const isObservation = (result: ComparableResult): result is ObservationResult =>
  'kind' in result && result.kind === 'observation';
const outcome = (result: ComparableResult): string =>
  isObservation(result) ? `observation ${result.observation.reason}` : terminationText(result);

const context = (result: ComparableResult): ComparisonContext => ({
  commandLabel: safeTerminalText(result.commandLabel),
  toolVersion: result.toolVersion,
  platform: result.platform,
  arch: result.arch,
  nodeVersion: result.nodeVersion,
  backend: result.backend,
  startedAt: result.startedAt,
  durationMs: result.durationMs,
  ...(isObservation(result)
    ? { kind: 'observation' as const, target: result.target, observation: result.observation }
    : { termination: result.termination }),
  measurement: result.measurement,
  summary: result.summary,
  history: result.history,
});

const mismatches = (
  baseline: ComparableResult,
  candidate: ComparableResult,
): ComparisonMismatch[] => {
  const fields = [
    ['platform', 'platform', baseline.platform, candidate.platform, true],
    ['arch', 'architecture', baseline.arch, candidate.arch, true],
    ['backend', 'backend', baseline.backend, candidate.backend, true],
    ['toolVersion', 'tool version', baseline.toolVersion, candidate.toolVersion, true],
    ['nodeVersion', 'Node version', baseline.nodeVersion, candidate.nodeVersion, true],
    [
      'intervalMs',
      'sampling interval',
      baseline.measurement.intervalMs,
      candidate.measurement.intervalMs,
      true,
    ],
    [
      'maxSamples',
      'history limit',
      baseline.measurement.maxSamples,
      candidate.measurement.maxSamples,
      false,
    ],
    ['termination', 'termination outcomes', outcome(baseline), outcome(candidate), true],
  ] as const;
  const differences: ComparisonMismatch[] = fields
    .filter(([, , before, after]) => before !== after)
    .map(([field, label, before, after, affectsCheck]) => ({
      field,
      label,
      baseline: before,
      candidate: after,
      affectsCheck,
    }));
  if (isObservation(baseline) !== isObservation(candidate))
    differences.push({
      field: 'kind',
      label: 'capture mode',
      baseline: isObservation(baseline) ? 'observation' : 'run',
      candidate: isObservation(candidate) ? 'observation' : 'run',
      affectsCheck: true,
    });
  if (
    isObservation(baseline) &&
    isObservation(candidate) &&
    baseline.observation.requestedDurationMs !== candidate.observation.requestedDurationMs
  )
    differences.push({
      field: 'observationWindow',
      label: 'requested observation window',
      baseline: baseline.observation.requestedDurationMs,
      candidate: candidate.observation.requestedDurationMs,
      affectsCheck: true,
    });
  return differences;
};

/**
 * Internal typed path also preserves the existing text renderer's permissive input contract.
 * @param {ComparableResult} baseline Reference capture.
 * @param {ComparableResult} candidate Capture compared with the reference.
 * @returns {ComparisonResult} Structured metric comparison and compatibility evidence.
 */
export const buildComparison = (
  baseline: ComparableResult,
  candidate: ComparableResult,
): ComparisonResult => {
  const differences = mismatches(baseline, candidate);
  return {
    schemaVersion: 1,
    kind: 'comparison',
    baseline: context(baseline),
    candidate: context(candidate),
    metrics: comparisonMetrics(baseline, candidate),
    compatibility: {
      compatible: !differences.some(({ affectsCheck }) => affectsCheck),
      mismatches: differences,
    },
    check: { status: 'disabled', exitCode: 0, minCoverage: 0.9, metrics: [] },
  };
};

/**
 * Validate saved results and compare their public whole-run observations without rerunning commands.
 * @param {ComparableResult} baseline Reference capture.
 * @param {ComparableResult} candidate Capture compared with the reference.
 * @param {ComparisonOptions} options Optional regression checks and thresholds.
 * @returns {ComparisonResult} Validated comparison with the requested regression checks.
 */
export const compareResults = (
  baseline: ComparableResult,
  candidate: ComparableResult,
  options: ComparisonOptions = {},
): ComparisonResult => {
  const normalized = normalizeComparisonOptions(options);
  const validate = (result: ComparableResult) =>
    result && typeof result === 'object' && isObservation(result)
      ? validateObservationResult(result)
      : validateResult(result);
  const result = buildComparison(validate(baseline), validate(candidate));
  return { ...result, check: evaluateComparison(result, normalized) };
};
