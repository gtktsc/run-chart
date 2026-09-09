/** Presents a millisecond duration as seconds without locale-dependent formatting.
 * @param {number} milliseconds - Duration in milliseconds.
 * @returns {string} Formatted text.
 */
export const formatSeconds = (milliseconds: number): string =>
  `${(milliseconds / 1000).toFixed(3)} s`;

/** Uses binary memory units while stored values remain bytes.
 * @param {number | null} bytes - Memory size in bytes, or null when unavailable.
 * @returns {string} Formatted text.
 */
export const formatBytes = (bytes: number | null): string => {
  if (bytes === null) return 'unavailable';
  const gibibyte = 1024 ** 3;
  return bytes >= gibibyte
    ? `${(bytes / gibibyte).toFixed(2)} GiB`
    : `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
};

/** CPU percentage is never capped at one logical CPU.
 * @param {number | null} percent - CPU percentage, or null when unavailable.
 * @returns {string} Formatted text.
 */
export const formatCpu = (percent: number | null): string =>
  percent === null ? 'unavailable' : `${percent.toFixed(1)}%`;
