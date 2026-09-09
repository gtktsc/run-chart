import type { RunResult } from '@model';
import { safeTerminalText } from '@helpers/terminal-text';
import { runCommandWithDependencies } from '@services/command/run';
import type { InterruptSignal } from '@services/command/types';
import { RunChartError } from '@services/errors';
import { prepareHistoryDirectory } from '@services/history/store';
import { renderReport } from '@services/reporting/render';
import { serializeResult } from '@services/serialization/serialize';
import { prepareTimeline } from '@services/timeline/write';

import { prepareRunArtifacts } from './artifacts';
import { saveCaptureHistory } from './history';
import { createLiveDisplay } from './live';
import {
  errorExitCode,
  presentationForStream,
  resultExitCode,
  writeDiagnostic,
  writeText,
} from './output';

import type { ParsedCli } from './types';

/** Own run signals through cleanup, then save the artifact before writing the report.
 * @param {Extract<ParsedCli, { mode: 'run' }>} parsed - Validated CLI operation and its options.
 * @returns {Promise<number>} Exit status preserving command or interruption outcomes.
 */
export const executeRun = async (parsed: Extract<ParsedCli, { mode: 'run' }>): Promise<number> => {
  let status = 0;
  let interrupt: InterruptSignal | undefined;
  let artifacts: Awaited<ReturnType<typeof prepareRunArtifacts>> | undefined;
  let timeline: Awaited<ReturnType<typeof prepareTimeline>> | undefined;
  let timelineFinished = false;
  let timelineWarningReported = false;
  let obtainedResult = false;
  const live = createLiveDisplay(process.stderr, parsed.live === true);
  const presentResult = async (
    result: RunResult,
    preparedArtifacts: Awaited<ReturnType<typeof prepareRunArtifacts>>,
  ): Promise<void> => {
    obtainedResult = true;
    live.stop();
    status = resultExitCode(result);
    if (preparedArtifacts.result) {
      try {
        await preparedArtifacts.result.publish(serializeResult(result));
      } catch (cause) {
        status ||= 1;
        await writeDiagnostic(cause);
      }
    }
    let savedTimeline: string | undefined;
    if (timeline) {
      timelineFinished = true;
      try {
        await timeline.finish(result);
        savedTimeline = parsed.timeline;
      } catch (cause) {
        status ||= 1;
        if (!timelineWarningReported) await writeDiagnostic(cause);
      }
    }
    const presentationStatus = await presentHistoryAndReport(parsed, result, savedTimeline);
    status ||= presentationStatus;
  };
  try {
    const controller = new AbortController();
    let forward: ((signal: InterruptSignal) => void) | undefined;
    const receive = (signal: InterruptSignal) => {
      interrupt ??= signal;
      if (forward) forward(signal);
      else controller.abort(signal);
    };
    const onInt = () => receive('SIGINT');
    const onTerm = () => receive('SIGTERM');
    process.on('SIGINT', onInt);
    process.on('SIGTERM', onTerm);
    let result: RunResult;
    try {
      await preflightHistory(parsed);
      artifacts = await prepareRunArtifacts({
        output: parsed.output,
        childStdout: parsed.childStdout,
        childStderr: parsed.childStderr,
        quiet: parsed.runOptions.stdio === 'quiet',
        otherPaths: parsed.timeline ? [parsed.timeline, `${parsed.timeline}.partial`] : [],
      });
      if (parsed.timeline) timeline = await prepareTimeline(parsed.timeline);
      result = await runCommandWithDependencies(
        parsed.command,
        { ...parsed.runOptions, signal: controller.signal },
        {
          stdio: artifacts.stdio,
          ...((parsed.live && process.stderr.isTTY) || timeline
            ? {
                onSample: (sample, sequence) => {
                  live.update(sample);
                  timeline?.add(sample, sequence);
                  const failure = timeline?.error;
                  if (failure && !timelineWarningReported) {
                    timelineWarningReported = true;
                    // One bounded write; a blocked diagnostic stream never delays collection.
                    void writeDiagnostic(
                      new RunChartError(
                        failure.code,
                        `Timeline recording stopped; workload continues. Incomplete file: ${safeTerminalText(timeline!.partialPath, 250)}`,
                        { cause: failure },
                      ),
                    );
                  }
                },
              }
            : {}),
          subscribeInterrupt: (listener) => {
            forward = listener;
            return () => {
              forward = undefined;
            };
          },
        },
      );
    } finally {
      // Once cleanup ends, normal signals must still interrupt a blocked report pipe.
      process.removeListener('SIGINT', onInt);
      process.removeListener('SIGTERM', onTerm);
    }
    await presentResult(result, artifacts);
  } catch (cause) {
    await writeDiagnostic(cause);
    status = runErrorExitCode(interrupt, status, cause);
  } finally {
    live.stop();
    try {
      if (timeline && !timelineFinished) await timeline.abort();
    } catch (cause) {
      status ||= 1;
      await writeDiagnostic(cause);
    }
    try {
      await artifacts?.dispose(!obtainedResult);
    } catch (cause) {
      status ||= 1;
      await writeDiagnostic(cause);
    }
  }
  return status;
};

const printReport = async (
  parsed: Extract<ParsedCli, { mode: 'run' }>,
  result: RunResult,
): Promise<void> => {
  await writeText(
    process.stderr,
    renderReport(
      result,
      presentationForStream(parsed.reportOptions, process.stderr, parsed.noColor, process.env),
    ),
  );
};

const runErrorExitCode = (
  interrupt: InterruptSignal | undefined,
  status: number,
  cause: unknown,
): number =>
  interrupt === 'SIGINT' ? 130 : interrupt === 'SIGTERM' ? 143 : status || errorExitCode(cause);

const preflightHistory = async (parsed: Extract<ParsedCli, { mode: 'run' }>): Promise<void> => {
  if (!parsed.historyDir) return;
  await prepareHistoryDirectory(
    parsed.historyDir,
    [
      parsed.output,
      parsed.childStdout,
      parsed.childStderr,
      parsed.timeline,
      ...(parsed.timeline ? [`${parsed.timeline}.partial`] : []),
    ].filter((path): path is string => path !== undefined),
  );
};

const presentHistoryAndReport = async (
  parsed: Extract<ParsedCli, { mode: 'run' }>,
  result: RunResult,
  timeline?: string,
): Promise<number> => {
  let status = await saveCaptureHistory(parsed.historyDir, result, timeline);
  try {
    await printReport(parsed, result);
  } catch (cause) {
    status ||= 1;
    await writeDiagnostic(cause);
  }
  return status;
};
