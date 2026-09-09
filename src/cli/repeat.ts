import { ERROR_CODES } from '@constants';
import { runCommandWithDependencies } from '@services/command/run';
import type { InterruptSignal } from '@services/command/types';
import { RunChartError } from '@services/errors';
import { prepareHistoryDirectory, saveHistorySeries } from '@services/history/store';
import { renderSeries } from '@services/series/render';
import { repeatCommandWithDependencies } from '@services/series/run';

import { createLiveDisplay } from './live';
import { errorExitCode, presentationForStream, writeDiagnostic, writeText } from './output';

import type { ParsedCli } from './types';

/** Preserve the active command's signal cleanup and stop the series before another attempt.
 * @param {Extract<ParsedCli, { mode: 'repeat' }>} parsed - Validated CLI operation and its options.
 * @returns {Promise<number>} Exit status preserving command or interruption outcomes.
 */
export const executeRepeat = async (
  parsed: Extract<ParsedCli, { mode: 'repeat' }>,
): Promise<number> => {
  const controller = new AbortController();
  let interrupt: InterruptSignal | undefined;
  let forward: ((signal: InterruptSignal) => void) | undefined;
  const receive = (signal: InterruptSignal) => {
    if (interrupt === undefined) {
      interrupt = signal;
      controller.abort(signal);
    } else forward?.(signal);
  };
  const onInt = () => receive('SIGINT');
  const onTerm = () => receive('SIGTERM');
  process.on('SIGINT', onInt);
  process.on('SIGTERM', onTerm);
  let outcome: Awaited<ReturnType<typeof repeatCommandWithDependencies>>;
  try {
    if (parsed.historyDir)
      await prepareHistoryDirectory(parsed.historyDir, [parsed.repeatOptions.outputDir]);
    outcome = await repeatCommandWithDependencies(
      parsed.command,
      {
        ...parsed.repeatOptions,
        runOptions: { ...parsed.repeatOptions.runOptions, signal: controller.signal },
      },
      {
        run: async (command, options) => {
          const live = createLiveDisplay(process.stderr, parsed.live === true);
          try {
            return await runCommandWithDependencies(command, options, {
              ...(parsed.live && process.stderr.isTTY
                ? { onSample: (sample) => live.update(sample) }
                : {}),
              subscribeInterrupt: (listener) => {
                forward = listener;
                return () => {
                  forward = undefined;
                };
              },
            });
          } finally {
            live.stop();
          }
        },
      },
    );
  } catch (cause) {
    await writeDiagnostic(cause);
    return interrupt === 'SIGINT' ? 130 : interrupt === 'SIGTERM' ? 143 : errorExitCode(cause);
  } finally {
    process.removeListener('SIGINT', onInt);
    process.removeListener('SIGTERM', onTerm);
  }
  let status =
    outcome.cliExitCode || (interrupt === 'SIGINT' ? 130 : interrupt === 'SIGTERM' ? 143 : 0);
  if (!outcome.manifestSaved) {
    status ||= 1;
    await writeDiagnostic(
      new RunChartError(
        ERROR_CODES.IO,
        'Series manifest was not saved; completed attempt files remain in the output directory.',
      ),
    );
  }
  if (parsed.historyDir) {
    try {
      await saveHistorySeries(parsed.historyDir, outcome.result, parsed.repeatOptions.outputDir);
    } catch (cause) {
      status ||= 1;
      await writeDiagnostic(cause);
    }
  }
  try {
    await writeText(
      process.stderr,
      renderSeries(
        outcome.result,
        presentationForStream(parsed.reportOptions, process.stderr, parsed.noColor, process.env),
      ),
    );
  } catch (cause) {
    status ||= 1;
    await writeDiagnostic(cause);
  }
  return status;
};
