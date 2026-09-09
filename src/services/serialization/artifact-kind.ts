import { constants } from 'node:fs';
import { open } from 'node:fs/promises';

import { ERROR_CODES } from '@constants';
import { RunChartError } from '@services/errors';

/** Recognize the bounded first record of a timeline without loading its full contents.
 * @param {string} path - Filesystem path for the artifact.
 * @returns {Promise<boolean>} Whether the artifact matches the requested kind.
 */
export const isTimelineFile = async (path: string): Promise<boolean> => {
  let file: Awaited<ReturnType<typeof open>> | undefined;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    if (!(await file.stat()).isFile())
      throw new RunChartError(ERROR_CODES.IO, 'Result input must be a regular file', { path });
    const buffer = Buffer.alloc(4096);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    const firstLine = buffer.subarray(0, bytesRead).toString('utf8').split('\n')[0]!;
    try {
      const header: unknown = JSON.parse(firstLine);
      return (
        !!header &&
        typeof header === 'object' &&
        'format' in header &&
        header.format === 'run-chart-timeline'
      );
    } catch {
      return false;
    }
  } catch (cause) {
    if (cause instanceof RunChartError) throw cause;
    throw new RunChartError(ERROR_CODES.IO, 'Cannot read result file', { path, cause });
  } finally {
    await file?.close();
  }
};
