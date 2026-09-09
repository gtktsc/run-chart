/** Completeness of the observed metric, not a guarantee of discovering every descendant.
 */
export type MetricQuality = 'complete' | 'partial' | 'unavailable';

/** Public process identity and own metrics; never contains arguments or environment.
 */
export type ProcessDetail = Readonly<{
  processId: string;
  parentProcessId: string | null;
  pid: number;
  ppid: number;
  observedCpuPercent: number | null;
  observedRssBytes: number | null;
  cpuQuality: MetricQuality;
  rssQuality: MetricQuality;
}>;

/** One non-atomic snapshot of the observed process tree.
 */
export type Sample = Readonly<{
  elapsedMs: number;
  intervalMs: number | null;
  observedCpuPercent: number | null;
  observedRssBytes: number | null;
  observedProcessCount: number;
  collectionDurationMs: number;
  schedulingDelayMs: number;
  cpuQuality: MetricQuality;
  rssQuality: MetricQuality;
  /** Independently ranked contributors; omitted unless requested or after detail eviction. */
  processes?: Readonly<{
    cpu: readonly ProcessDetail[];
    rss: readonly ProcessDetail[];
  }>;
  /** Paired own user/system CPU deltas; absent in older version-one artifacts. */
  cpuBreakdown?: Readonly<{
    userPercent: number | null;
    systemPercent: number | null;
    quality: MetricQuality;
  }>;
}>;
