import type { ObservationResult } from '@model/observation';
import type { RunResult } from '@model/result';
import { exportHistoryCsv, renderHistoryEntries } from '@services/history/render';
import {
  importHistoryArtifact,
  listHistory,
  rebuildHistory,
  resolveHistoryArtifact,
  saveHistoryResult,
} from '@services/history/store';

import { writeDiagnostic, writeText } from './output';
import { executeCompare, executeShow } from './saved';

import type { ParsedHistoryCli } from './types';

/** Resolve managed captures for existing reports and expose validated summary transformations.
 * @param {ParsedHistoryCli} parsed - Validated explicit history operation.
 * @returns {Promise<number>} Exit status preserving comparison check semantics.
 */
export const executeHistory = async (parsed: ParsedHistoryCli): Promise<number> => {
  if (parsed.action === 'show') {
    const file = await resolveHistoryArtifact(parsed.directory, parsed.id, {
      timeline: parsed.timeline,
    });
    await executeShow({
      mode: 'show',
      file,
      format: parsed.format,
      reportOptions: parsed.reportOptions,
      noColor: parsed.noColor,
    });
    return 0;
  }
  if (parsed.action === 'compare') {
    const baseline = await resolveHistoryArtifact(parsed.directory, parsed.baselineId);
    const candidate = await resolveHistoryArtifact(parsed.directory, parsed.candidateId);
    return executeCompare({
      mode: 'compare',
      baseline,
      candidate,
      format: parsed.format,
      comparisonOptions: parsed.comparisonOptions,
    });
  }
  const entries =
    parsed.action === 'import'
      ? await importHistoryArtifact(parsed.directory, parsed.file)
      : parsed.action === 'rebuild'
        ? await rebuildHistory(parsed.directory)
        : await listHistory(parsed.directory, parsed.query);
  const format = parsed.action === 'list' ? parsed.format : 'text';
  const text =
    format === 'json'
      ? `${JSON.stringify(entries, null, 2)}\n`
      : format === 'csv'
        ? await exportHistoryCsv(entries, parsed.action === 'list' ? parsed.columns : undefined)
        : renderHistoryEntries(entries);
  await writeText(process.stdout, text);
  return 0;
};

/** Save opt-in capture history while retaining a separate artifact-failure status.
 * @param {string | undefined} directory - Explicit history directory, when enabled.
 * @param {RunResult | ObservationResult} result - Completed validated capture.
 * @param {string} [timeline] - Successfully finalized timeline associated with a run.
 * @returns {Promise<number>} Zero on success or disabled history; one after a reported save failure.
 */
export const saveCaptureHistory = async (
  directory: string | undefined,
  result: RunResult | ObservationResult,
  timeline?: string,
): Promise<number> => {
  if (directory === undefined) return 0;
  try {
    if (timeline === undefined) await saveHistoryResult(directory, result);
    else await saveHistoryResult(directory, result, { timeline });
    return 0;
  } catch (cause) {
    await writeDiagnostic(cause);
    return 1;
  }
};
