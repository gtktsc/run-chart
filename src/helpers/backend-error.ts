/** Classify backend failures without exposing commands, paths, or raw helper output.
 * @param {unknown} cause - Original failure to classify.
 * @returns {string} Sanitized backend failure message without unsafe terminal controls.
 */
export const backendFailureReason = (cause: unknown): string => {
  let current = cause;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const error = current as { code?: string; message?: string; cause?: unknown };
    if (error.code === 'EPERM' || error.code === 'EACCES')
      return 'Access denied; check process-reading permissions and sandbox restrictions.';
    if (error.code === 'ENOENT') return 'A required backend file or executable is missing.';
    if (error.message?.includes('timed out')) return 'The backend command timed out.';
    if (error.message?.includes('metrics are unavailable') || error.message?.includes('Invalid'))
      return 'The backend response did not contain valid process metrics.';
    current = error.cause;
  }
  return 'The backend could not provide a valid observation.';
};
