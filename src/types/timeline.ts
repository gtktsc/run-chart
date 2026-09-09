import type { RunChartError } from '@services/errors';

import type { RunResult } from './result';
import type { Sample } from './sample';

/** Byte bound includes the sample currently being written; overflow retains an incomplete file.
 */
export type TimelineOptions = Readonly<{ maxQueuedBytes?: number }>;

/** Nonblocking sample sink. Finish publishes atomically; abort preserves the private partial file.
 */
export type TimelineWriter = Readonly<{
  partialPath: string;
  /** Available immediately after a sample or disk failure; finish also rejects with this error. */
  error: RunChartError | undefined;
  add: (sample: Sample, sequence: number) => void;
  finish: (result: RunResult) => Promise<void>;
  abort: () => Promise<void>;
}>;
