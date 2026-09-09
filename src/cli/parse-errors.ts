import { ERROR_CODES } from '@constants';
import { safeTerminalText } from '@helpers/terminal-text';
import { RunChartError } from '@services/errors';

const distance = (before: string, after: string): number => {
  let row = Array.from({ length: after.length + 1 }, (_, index) => index);
  for (let left = 0; left < before.length; left++) {
    const next = [left + 1];
    for (let right = 0; right < after.length; right++)
      next.push(
        Math.min(
          next[right]! + 1,
          row[right + 1]! + 1,
          row[right]! + Number(before[left] !== after[right]),
        ),
      );
    row = next;
  }
  return row[after.length]!;
};

/** Explain parser failures without echoing positional values or the workload's arguments.
 * @param {unknown} cause - Original failure to classify.
 * @param {string} command - Requested command-specific help section.
 * @param {string[]} optionNames - Supported long option names for the selected command.
 * @returns {RunChartError} Actionable CLI argument error with command-specific usage guidance.
 */
export const cliArgumentError = (
  cause: unknown,
  command: string,
  optionNames: string[],
): RunChartError => {
  const error = cause as { code?: string; message?: string };
  const option = safeTerminalText(error.message?.match(/'(-{1,2}[^'\s=<>]+)/)?.[1] ?? '', 64);
  let message = 'Invalid options.';
  if (error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' && option) {
    const suggestions = optionNames
      .map((name) => ({ name: `--${name}`, distance: distance(option, `--${name}`) }))
      .filter((entry) => entry.distance <= 2)
      .sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name));
    message = `Unknown option ${option}.${suggestions[0] ? ` Did you mean ${suggestions[0].name}?` : ''}`;
  } else if (error.code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE' && option) {
    message = error.message?.includes('argument missing')
      ? `${option} requires a value.`
      : `${option} has an invalid value.`;
  } else if (error.code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL') {
    message = `${command} does not accept positional arguments before --.`;
  }
  return new RunChartError(
    ERROR_CODES.INVALID_ARGUMENT,
    `${message} Use run-chart ${command} --help.`,
    { cause },
  );
};
