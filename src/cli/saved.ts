import { ERROR_CODES } from '@constants';
import type { RunResult } from '@model';
import { compareResults } from '@services/comparison/compare';
import { RunChartError } from '@services/errors';
import { renderComparisonResult } from '@services/reporting/compare';
import { renderObservationReport } from '@services/reporting/observation';
import { renderReport } from '@services/reporting/render';
import { isTimelineFile } from '@services/serialization/artifact-kind';
import { serializeSamplesCsv } from '@services/serialization/csv';
import { serializeObservationResult } from '@services/serialization/observation';
import {
  isObservationResult,
  isSeriesResult,
  readSavedArtifact,
  readSavedMeasurement,
} from '@services/serialization/saved';
import { serializeResult } from '@services/serialization/serialize';
import { renderSeries } from '@services/series/render';
import { serializeSeries } from '@services/series/serialize';
import { validateTimeline } from '@services/timeline/read';
import { iterateTimelineCsv, renderTimelineReport } from '@services/timeline/render';

import { presentationForStream, writeText } from './output';

import type { ParsedCli } from './types';

const formatSavedResult = (result: RunResult, parsed: Extract<ParsedCli, { mode: 'show' }>) => {
  switch (parsed.format) {
    case 'json':
      return serializeResult(result);
    case 'csv':
      return serializeSamplesCsv(result);
    case 'text':
      return renderReport(
        result,
        presentationForStream(parsed.reportOptions, process.stdout, parsed.noColor, process.env),
      );
  }
};

/** Validate a saved run before emitting its report, export, or retention warning.
 * @param {Extract<ParsedCli, { mode: 'show' }>} parsed - Validated CLI operation and its options.
 * @returns {Promise<void>} Completion after the operation and cleanup finish.
 */
export const executeShow = async (parsed: Extract<ParsedCli, { mode: 'show' }>): Promise<void> => {
  if (await isTimelineFile(parsed.file)) {
    if (parsed.format === 'csv') {
      for await (const line of iterateTimelineCsv(parsed.file))
        await writeText(process.stdout, line);
    } else if (parsed.format === 'text') {
      await writeText(
        process.stdout,
        await renderTimelineReport(
          parsed.file,
          presentationForStream(parsed.reportOptions, process.stdout, parsed.noColor, process.env),
        ),
      );
    } else {
      const result = await validateTimeline(parsed.file);
      if (result.history.dropped)
        await writeText(
          process.stderr,
          'run-chart: JSON contains the final retained samples; export timeline CSV for all observations.\n',
        );
      await writeText(process.stdout, serializeResult(result));
    }
    return;
  }
  const result = await readSavedArtifact(parsed.file);
  if (isSeriesResult(result)) {
    if (parsed.format === 'csv')
      throw new RunChartError(
        ERROR_CODES.INVALID_ARGUMENT,
        'Series manifests contain no samples; use --format json or export an individual run-0001.json file as CSV.',
      );
    await writeText(
      process.stdout,
      parsed.format === 'json'
        ? serializeSeries(result)
        : renderSeries(
            result,
            presentationForStream(
              parsed.reportOptions,
              process.stdout,
              parsed.noColor,
              process.env,
            ),
          ),
    );
    return;
  }
  if (parsed.format === 'csv' && result.history.dropped > 0)
    await writeText(
      process.stderr,
      `run-chart: CSV contains retained samples only; ${result.history.dropped} earlier samples were dropped.\n`,
    );
  const text = isObservationResult(result)
    ? parsed.format === 'csv'
      ? serializeSamplesCsv(result)
      : parsed.format === 'json'
        ? serializeObservationResult(result)
        : renderObservationReport(
            result,
            presentationForStream(
              parsed.reportOptions,
              process.stdout,
              parsed.noColor,
              process.env,
            ),
          )
    : formatSavedResult(result, parsed);
  await writeText(process.stdout, text);
};

/** Validate both saved runs before emitting any comparison output.
 * @param {Extract<ParsedCli, { mode: 'compare' }>} parsed - Validated CLI operation and its options.
 * @returns {Promise<number>} Exit status preserving command or interruption outcomes.
 */
export const executeCompare = async (
  parsed: Extract<ParsedCli, { mode: 'compare' }>,
): Promise<number> => {
  const read = async (path: string) =>
    (await isTimelineFile(path)) ? validateTimeline(path) : readSavedMeasurement(path);
  const baseline = await read(parsed.baseline);
  const candidate = await read(parsed.candidate);
  const comparison = compareResults(baseline, candidate, parsed.comparisonOptions);
  await writeText(process.stdout, renderComparisonResult(comparison, parsed.format));
  return comparison.check.exitCode;
};
