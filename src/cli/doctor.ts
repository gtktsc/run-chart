import { ERROR_CODES, TOOL_VERSION } from '@constants';
import { RunChartError } from '@services/errors';
import { createBackend } from '@services/sampling/backends';
import type { SamplingBackend } from '@services/sampling/types';

/** Check collection prerequisites without spawning a workload or collecting a process table.
 * @param {() => SamplingBackend} [backendFactory] - Factory selecting the platform sampling backend.
 * @returns {Promise<string>} Platform prerequisites and sampling backend diagnostics.
 */
export const doctorReport = async (
  backendFactory: () => SamplingBackend = createBackend,
): Promise<string> => {
  const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 18))
    throw new RunChartError(ERROR_CODES.PREFLIGHT, 'Node.js 22.18.0 or later is required.');
  const backend = backendFactory();
  try {
    await backend.preflight();
    return [
      `run-chart ${TOOL_VERSION} · doctor`,
      `Runtime: Node ${process.versions.node}`,
      `Platform: ${process.platform} ${process.arch}`,
      `Backend: ${backend.name} — ready`,
      'Capabilities: observed CPU, user/system CPU, summed RSS, process count.',
      'Saved reports: text, JSON, CSV and descriptive comparison.',
      'Preflight passed. Individual workload readings can still be partial or unavailable.',
      '',
    ].join('\n');
  } finally {
    await backend.dispose();
  }
};
