import type { Sample } from '@model';
import type { SamplingBackend } from '@services/sampling/types';

import type { createRunContext, startRunContext } from './run-context';
import type { ChildProcess, SpawnOptions } from 'node:child_process';

/**
 * Caller interruption signals accepted by command lifecycle control.
 */
export type InterruptSignal = 'SIGINT' | 'SIGTERM';
/**
 * Injectable timer operations for collection and command deadlines.
 */
export type Scheduler = {
  set: (callback: () => void, delayMs: number) => unknown;
  clear: (handle: unknown) => void;
};
/**
 * Internal test seams. They are intentionally absent from package exports.
 */
export type RunDependencies = {
  stdio?: SpawnOptions['stdio'];
  onSample?: (sample: Sample, sequence: number) => void;
  backend?: SamplingBackend;
  spawn?: (program: string, args: readonly string[], options: SpawnOptions) => ChildProcess;
  now?: () => number;
  wallNow?: () => Date;
  scheduler?: Scheduler;
  signalGroup?: (pgid: number, signal: NodeJS.Signals | 0) => boolean | void;
  subscribeInterrupt?: (listener: (signal: InterruptSignal) => void) => () => void;
};

/**
 * Validated execution resources created before command lifecycle wiring.
 */
export type CommandContext = ReturnType<typeof startRunContext>;

/**
 * Validated resources resolved before backend preflight.
 */
export type PreparedCommandContext = ReturnType<typeof createRunContext>;
