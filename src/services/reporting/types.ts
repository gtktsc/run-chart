import type { PlotDatum } from 'simple-ascii-chart';

/** Selected extrema and boundary points for one equal-duration time bucket. */
export type TimeBucket = { first: number; last: number; minimum: number; maximum: number };

/** Numeric time/value points accepted by the public chart runtime. */
export type TimePoint = PlotDatum;
