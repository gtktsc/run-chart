import { prepareHistoryDirectory } from '@services/history/store';
import { observeProcessWithDependencies } from '@services/observation/process';
import { renderObservationReport } from '@services/reporting/observation';
import { prepareTextFile } from '@services/serialization/files';
import { serializeObservationResult } from '@services/serialization/observation';

import { saveCaptureHistory } from './history';
import { createLiveDisplay } from './live';
import { errorExitCode, presentationForStream, writeDiagnostic, writeText } from './output';

import type { ParsedCli } from './types';

/** Signals stop only this observation; the target is never owned or signaled.
 * @param {Extract<ParsedCli, { mode: 'attach' }>} parsed - Validated CLI operation and its options.
 * @returns {Promise<number>} Exit status preserving command or interruption outcomes.
 */
export const executeAttach = async (
  parsed: Extract<ParsedCli, { mode: 'attach' }>,
): Promise<number> => {
  const controller = new AbortController();
  const live = createLiveDisplay(process.stderr, parsed.live === true);
  let interrupt: 'SIGINT' | 'SIGTERM' | undefined;
  let output: Awaited<ReturnType<typeof prepareTextFile>> | undefined;
  let status = 0;
  const stop = (signal: 'SIGINT' | 'SIGTERM') => {
    interrupt ??= signal;
    controller.abort(signal);
  };
  const onInt = () => stop('SIGINT');
  const onTerm = () => stop('SIGTERM');
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);
  try {
    await preflightHistory(parsed);
    if (parsed.output) output = await prepareTextFile(parsed.output);
    const observation = observeProcessWithDependencies(
      parsed.target,
      { ...parsed.observationOptions, signal: controller.signal },
      parsed.live && process.stderr.isTTY ? { onSample: (sample) => live.update(sample) } : {},
    );
    const result = await observation.result;
    process.removeListener('SIGINT', onInt);
    process.removeListener('SIGTERM', onTerm);
    live.stop();
    status =
      result.observation.reason === 'target-unavailable' ||
      result.observation.reason === 'identity-changed'
        ? 1
        : 0;
    if (output) {
      try {
        await output.publish(serializeObservationResult(result));
      } catch (cause) {
        status ||= 1;
        await writeDiagnostic(cause);
      }
    }
    const historyStatus = await saveCaptureHistory(parsed.historyDir, result);
    status ||= historyStatus;
    await writeText(
      process.stderr,
      renderObservationReport(
        result,
        presentationForStream(parsed.reportOptions, process.stderr, parsed.noColor, process.env),
      ),
    );
  } catch (cause) {
    status ||= errorExitCode(cause);
    await writeDiagnostic(cause);
  } finally {
    process.removeListener('SIGINT', onInt);
    process.removeListener('SIGTERM', onTerm);
    live.stop();
    try {
      await output?.dispose();
    } catch (cause) {
      status ||= 1;
      await writeDiagnostic(cause);
    }
  }
  return attachExitCode(interrupt, status);
};

const attachExitCode = (interrupt: 'SIGINT' | 'SIGTERM' | undefined, status: number): number =>
  interrupt === 'SIGINT' ? 130 : interrupt === 'SIGTERM' ? 143 : status;

const preflightHistory = async (parsed: Extract<ParsedCli, { mode: 'attach' }>): Promise<void> => {
  if (parsed.historyDir)
    await prepareHistoryDirectory(parsed.historyDir, parsed.output ? [parsed.output] : []);
};
