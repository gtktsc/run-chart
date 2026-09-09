import type { ObservationStopReason } from '@model/observation';
import type { RunDependencies } from '@services/command/types';
import type { DiagnosticStore, HistoryState } from '@services/sampling/types';

import type { prepareObservation } from './process-context';

/**
 * Internal backend, clock, scheduling, and sample sink dependencies.
 */
export type ObservationDependencies = Pick<
  RunDependencies,
  'backend' | 'now' | 'wallNow' | 'scheduler' | 'onSample'
>;

/**
 * Validated target and backend awaiting observation preflight.
 */
export type ObservationContext = ReturnType<typeof prepareObservation>;

/**
 * Collected state needed to build a completed observation result.
 */
export type ObservationCompletion = {
  elapsed: number;
  history: HistoryState;
  diagnostics: DiagnosticStore;
  startedAt: string;
  processId: string | null;
  reason: ObservationStopReason;
};
