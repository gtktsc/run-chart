import type { RunResult } from './result';
import type { Sample } from './sample';

/** Latest live observation; skipped updates never affect the complete run summary.
 */
export type LiveSample = Readonly<{
  sequence: number;
  sample: Sample;
  skippedSinceLast: number;
}>;

/** One optional subscriber. Closing its iterator does not stop the command.
 */
export type CommandObservation = Readonly<{
  samples: AsyncIterable<LiveSample>;
  result: Promise<RunResult>;
}>;
