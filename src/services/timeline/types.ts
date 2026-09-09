/** Time-aligned measurement with cumulative gap count.
 */
export type Point = { sequence: number; elapsedMs: number; value: number | null; gaps: number };
/** Extrema and gap boundaries retained for one fixed time bin.
 */
export type Bucket = {
  first: Point;
  last: Point;
  minimum?: Point;
  maximum?: Point;
  firstGap?: Point;
  lastGap?: Point;
};
