import { ERROR_CODES } from '@constants';
import { RunChartError } from '@services/errors';
import type { SamplingBackend } from '@services/sampling/types';

import { createDarwinBackend } from './darwin';
import { createLinuxBackend } from './linux';

/**
 * Select without performing I/O; preflight verifies the selected OS before spawn.
 *
 * @param {string} [platform] Node.js platform identifier.
 * @returns {SamplingBackend} Sampler for the selected supported operating system.
 */
export const createBackend = (platform: string = process.platform): SamplingBackend => {
  if (platform === 'linux') return createLinuxBackend();
  if (platform === 'darwin') return createDarwinBackend();
  throw new RunChartError(
    ERROR_CODES.UNSUPPORTED_PLATFORM,
    'Resource sampling requires Linux or macOS. Saved reports work on every platform.',
  );
};
