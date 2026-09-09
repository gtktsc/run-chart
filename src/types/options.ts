/** Resource collection and child I/O options. Abort requests SIGTERM unless reason is SIGINT.
 */
export type RunOptions = Readonly<{
  intervalMs?: number;
  maxSamples?: number;
  stdio?: 'inherit' | 'quiet';
  label?: string;
  signal?: AbortSignal;
  /** Milliseconds from spawn to timeout; preflight and reporting are excluded. */
  timeoutMs?: number;
  /** Include up to this many CPU and RSS contributors per observation, from 1 through 100. */
  topProcesses?: number;
}>;

/** Pure presentation settings; no terminal or environment detection in the renderer.
 */
export type ReportOptions = Readonly<{
  compact?: boolean;
  summary?: boolean;
  width?: number;
  color?: boolean;
}>;
