import { version } from '@package';

/** Default sampling interval in milliseconds.
 */
export const DEFAULT_INTERVAL_MS = 250;
/** Maximum retained samples by default.
 */
export const DEFAULT_MAX_SAMPLES = 20_000;
/** Width used when the output stream is not a terminal.
 */
export const DEFAULT_REPORT_WIDTH = 80;
/** Maximum accepted JSON file or string size.
 */
export const MAX_JSON_BYTES = 64 * 1024 * 1024;
/** Bounded diagnostic categories and concurrently tracked processes.
 */
export const MAX_DIAGNOSTICS = 32;
/** Maximum concurrently tracked process identities.
 */
export const MAX_TRACKED_PROCESSES = 100_000;
/** Grace period before interrupt escalation.
 */
export const KILL_GRACE_MS = 2000;
/** Package version recorded in saved measurements.
 */
export const TOOL_VERSION = version;
