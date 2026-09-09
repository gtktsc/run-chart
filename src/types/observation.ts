import type { LiveSample } from './live';
import type { RunOptions } from './options';
import type { RunResult } from './result';

/** Existing target and maximum observation window; stopping never signals this process.
 */
export type ObservationTarget = Readonly<{ pid: number; durationMs: number }>;

/** Sampling and subscriber controls for an existing process and its observed descendants.
 */
export type ObservationOptions = Pick<
  RunOptions,
  'intervalMs' | 'maxSamples' | 'label' | 'signal' | 'topProcesses'
>;

/** Why collection stopped, independent of the target's unknown exit status.
 */
export type ObservationStopReason =
  | 'duration-elapsed'
  | 'requested-stop'
  | 'target-exited'
  | 'identity-changed'
  | 'target-unavailable';

/** Resource evidence shared by spawned runs and non-owning observations.
 */
export type SampledResult = Omit<RunResult, 'termination'>;

/** Portable observation artifact with no fabricated target termination status.
 */
export type ObservationResult = SampledResult &
  Readonly<{
    kind: 'observation';
    target: Readonly<{ pid: number; processId: string | null }>;
    observation: Readonly<{ reason: ObservationStopReason; requestedDurationMs: number }>;
  }>;

/** One latest-only subscriber and the independent completed observation.
 */
export type ProcessObservation = Readonly<{
  samples: AsyncIterable<LiveSample>;
  result: Promise<ObservationResult>;
}>;
