/** Load the ESM dependency only when a history operation needs CSV services.
 * @returns {Promise<typeof import('simple-csv-tools')>} Public CSV codecs and transforms.
 */
export const loadHistoryCsv = (): Promise<typeof import('simple-csv-tools')> =>
  import('simple-csv-tools');
