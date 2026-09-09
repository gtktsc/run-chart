import { DEFAULT_REPORT_WIDTH } from '@constants';
import type { ReportOptions } from '@model';
import { safeTerminalText } from '@helpers/terminal-text';
import { RunChartError } from '@services/errors';

import type { WriteStream } from 'node:tty';

export { resultExitCode, errorExitCode } from '@services/command/status';

/** Resolve output policy using the stream that actually receives the report.
 * @param {ReportOptions} options - Options controlling the operation.
 * @param {Pick<WriteStream, 'isTTY' | 'columns'>} stream - Destination stream and its terminal capabilities.
 * @param {boolean} noColor - Whether color is explicitly disabled.
 * @param {NodeJS.ProcessEnv} env - Environment variables used to resolve terminal presentation.
 * @returns {ReportOptions} Report options resolved against terminal width and color preferences.
 */
export const presentationForStream = (
  options: ReportOptions,
  stream: Pick<WriteStream, 'isTTY' | 'columns'>,
  noColor: boolean,
  env: NodeJS.ProcessEnv,
): ReportOptions => {
  const columns =
    options.width ??
    (stream.isTTY && Number.isFinite(stream.columns) ? stream.columns : DEFAULT_REPORT_WIDTH);
  return {
    width: Math.max(20, Math.min(240, Math.floor(columns))),
    compact: options.summary ? false : options.compact || columns < 40,
    ...(options.summary === undefined ? {} : { summary: options.summary }),
    color: Boolean(stream.isTTY) && !noColor && env.NO_COLOR === undefined && env.TERM !== 'dumb',
  };
};

/** Wait for output completion so assigning exitCode cannot truncate pending reports.
 * @param {NodeJS.WritableStream} stream - Destination stream and its terminal capabilities.
 * @param {string} text - Text to format or write.
 * @returns {Promise<void>} Completion after the operation and cleanup finish.
 */
export const writeText = (stream: NodeJS.WritableStream, text: string): Promise<void> =>
  new Promise((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    stream.once('error', onError);
    stream.write(text, (error?: Error | null) => {
      if (error) {
        reject(error);
        return;
      }
      stream.removeListener('error', onError);
      resolve();
    });
  });

/** Never print execution arguments or nested system causes.
 * @param {unknown} cause - Original failure to classify.
 * @returns {string} Formatted text.
 */
export const diagnosticText = (cause: unknown): string => {
  const code = cause instanceof RunChartError ? cause.code : 'ERR_RUN_CHART_INTERNAL';
  const message =
    cause instanceof RunChartError ? cause.message : 'The tool could not complete the operation.';
  return `run-chart: ${code}: ${safeTerminalText(message, 500)}\n`;
};

/** Report an error without replacing its status when stderr is already closed.
 * @param {unknown} cause - Original failure to classify.
 * @returns {Promise<void>} Completion after the operation and cleanup finish.
 */
export const writeDiagnostic = async (cause: unknown): Promise<void> => {
  try {
    await writeText(process.stderr, diagnosticText(cause));
  } catch {
    /* The diagnostic stream itself may be closed. */
  }
};
