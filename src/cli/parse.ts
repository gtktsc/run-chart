import { parseArgs } from 'node:util';

import { ERROR_CODES } from '@constants';
import type { CommandSpec, RunOptions } from '@model';
import { RunChartError } from '@services/errors';
import { integerOption } from '@services/validation/options';

import { comparisonCliOptions, parseComparisonOptions } from './comparison-options';
import { parseHistoryCli } from './history-parse';
import { cliArgumentError } from './parse-errors';

import type { CliCommand, CliPresentation, CliValues, ParsedCli } from './types';

const commonOptions = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'V' },
} as const;
const presentationOptions = {
  compact: { type: 'boolean' },
  summary: { type: 'boolean' },
  width: { type: 'string' },
  'no-color': { type: 'boolean' },
} as const;
const executionOptions = {
  interval: { type: 'string' },
  'max-samples': { type: 'string' },
  'quiet-child': { type: 'boolean' },
  label: { type: 'string' },
  cwd: { type: 'string' },
  timeout: { type: 'string' },
  live: { type: 'boolean' },
  'top-processes': { type: 'string' },
  'history-dir': { type: 'string' },
} as const;
const optionsByCommand = {
  run: {
    ...presentationOptions,
    ...executionOptions,
    output: { type: 'string' },
    'child-stdout': { type: 'string' },
    'child-stderr': { type: 'string' },
    timeline: { type: 'string' },
  },
  repeat: {
    ...presentationOptions,
    ...executionOptions,
    runs: { type: 'string' },
    warmup: { type: 'string' },
    'output-dir': { type: 'string' },
  },
  show: { ...presentationOptions, format: { type: 'string' } },
  compare: comparisonCliOptions,
  doctor: {},
  attach: {
    'history-dir': { type: 'string' },
    ...presentationOptions,
    pid: { type: 'string' },
    duration: { type: 'string' },
    interval: { type: 'string' },
    'max-samples': { type: 'string' },
    'top-processes': { type: 'string' },
    label: { type: 'string' },
    output: { type: 'string' },
    live: { type: 'boolean' },
  },
} as const;

const invalid: (message: string) => never = (message) => {
  throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, message);
};
const numberArgument = (value: string | undefined, path: string, min: number, max: number) => {
  if (value === undefined) return undefined;
  if (!/^\d+$/.test(value)) invalid(`${path} requires a finite integer.`);
  return integerOption(Number(value), path, min, max);
};

const parseAttach = (values: CliValues, presentation: CliPresentation): ParsedCli => {
  const pid = numberArgument(values.pid as string | undefined, 'pid', 1, 2147483647);
  const durationMs = numberArgument(
    values.duration as string | undefined,
    'duration',
    1,
    2147483647,
  );
  if (pid === undefined || durationMs === undefined)
    invalid('attach requires --pid and --duration.');
  if (values.output !== undefined && (!values.output || String(values.output).includes('\0')))
    invalid('output requires a nonempty path without NUL.');
  return {
    mode: 'attach',
    target: { pid, durationMs },
    ...presentation,
    observationOptions: {
      intervalMs: numberArgument(values.interval as string | undefined, 'interval', 100, 60000),
      maxSamples: numberArgument(
        values['max-samples'] as string | undefined,
        'max-samples',
        2,
        100000,
      ),
      topProcesses: numberArgument(
        values['top-processes'] as string | undefined,
        'top-processes',
        1,
        100,
      ),
      label: values.label as string | undefined,
    },
    output: values.output as string | undefined,
    live: Boolean(values.live),
    ...(values['history-dir'] === undefined ? {} : { historyDir: values['history-dir'] as string }),
  };
};

const parseShow = (
  values: CliValues,
  positionals: string[],
  presentation: CliPresentation,
): ParsedCli => {
  if (positionals.length !== 1 || !positionals[0])
    invalid('show requires exactly one saved result, series or timeline file.');
  const format = values.format ?? 'text';
  if (format !== 'text' && format !== 'json' && format !== 'csv')
    invalid('format must be text, json or csv.');
  if (
    format !== 'text' &&
    Object.keys(presentationOptions).some((key) => values[key] !== undefined)
  )
    invalid('JSON and CSV formats do not accept presentation options.');
  return { mode: 'show', file: positionals[0]!, format, ...presentation };
};

const parseRepeat = (
  values: CliValues,
  command: CommandSpec,
  runOptions: RunOptions,
  presentation: CliPresentation,
): ParsedCli => {
  const runs = numberArgument(values.runs as string | undefined, 'runs', 1, 1000);
  const warmup = numberArgument(values.warmup as string | undefined, 'warmup', 0, 1000) ?? 0;
  const outputDir = values['output-dir'];
  if (runs === undefined || typeof outputDir !== 'string')
    invalid('repeat requires --runs and --output-dir.');
  if (!outputDir || outputDir.includes('\0'))
    invalid('output-dir requires a nonempty path without NUL.');
  return {
    mode: 'repeat',
    command,
    repeatOptions: { runs, warmup, outputDir, runOptions },
    live: Boolean(values.live),
    ...(values['history-dir'] === undefined ? {} : { historyDir: values['history-dir'] as string }),
    ...presentation,
  };
};

const parseExecution = (
  mode: 'run' | 'repeat',
  values: CliValues,
  child: readonly string[],
  presentation: CliPresentation,
): ParsedCli => {
  if (!child[0]) invalid('Provide a command after --.');
  if (values.output === '') invalid('output requires a nonempty path.');
  for (const field of ['output', 'child-stdout', 'child-stderr', 'timeline'])
    if (
      values[field] !== undefined &&
      (values[field] === '' || String(values[field]).includes('\0'))
    )
      invalid(`${field} requires a nonempty path without NUL.`);
  if (values.cwd !== undefined && (values.cwd === '' || String(values.cwd).includes('\0')))
    invalid('cwd requires a nonempty path without NUL.');
  const command: CommandSpec = {
    program: child[0]!,
    args: child.slice(1),
    ...(values.cwd === undefined ? {} : { cwd: values.cwd as string }),
  };
  const runOptions: RunOptions = {
    intervalMs: numberArgument(values.interval as string | undefined, 'interval', 100, 60000),
    maxSamples: numberArgument(
      values['max-samples'] as string | undefined,
      'max-samples',
      2,
      100000,
    ),
    timeoutMs: numberArgument(values.timeout as string | undefined, 'timeout', 1, 2147483647),
    stdio: values['quiet-child'] ? 'quiet' : 'inherit',
    label: values.label as string | undefined,
    topProcesses: numberArgument(
      values['top-processes'] as string | undefined,
      'top-processes',
      1,
      100,
    ),
  };
  if (mode === 'repeat') return parseRepeat(values, command, runOptions, presentation);
  return {
    mode,
    command,
    ...presentation,
    runOptions,
    output: values.output as string | undefined,
    childStdout: values['child-stdout'] as string | undefined,
    childStderr: values['child-stderr'] as string | undefined,
    live: Boolean(values.live),
    ...(values['history-dir'] === undefined ? {} : { historyDir: values['history-dir'] as string }),
    timeline: values.timeline as string | undefined,
  };
};

const parseMode = (
  mode: Exclude<CliCommand, 'history'>,
  values: CliValues,
  positionals: string[],
  child: readonly string[],
): ParsedCli => {
  if (
    values['history-dir'] !== undefined &&
    (!values['history-dir'] || String(values['history-dir']).includes('\0'))
  )
    invalid('history-dir requires a nonempty path without NUL.');
  if (mode === 'doctor') return { mode };
  if (mode === 'compare') {
    if (positionals.length !== 2 || !positionals[0] || !positionals[1])
      invalid('compare requires baseline and candidate result or timeline files.');
    return {
      mode,
      baseline: positionals[0]!,
      candidate: positionals[1]!,
      ...parseComparisonOptions(values),
    };
  }
  if (values.summary && values.compact) invalid('Use either --summary or --compact.');
  const width = numberArgument(values.width as string | undefined, 'width', 20, 240);
  const presentation = {
    reportOptions: {
      compact: Boolean(values.compact),
      summary: Boolean(values.summary),
      ...(width === undefined ? {} : { width }),
    },
    noColor: Boolean(values['no-color']),
  };
  if (mode === 'attach') return parseAttach(values, presentation);
  if (mode === 'show') return parseShow(values, positionals, presentation);
  return parseExecution(mode, values, child, presentation);
};

const isCliCommand = (value: string | undefined): value is Exclude<CliCommand, 'history'> =>
  value === 'run' ||
  value === 'show' ||
  value === 'compare' ||
  value === 'doctor' ||
  value === 'attach' ||
  value === 'repeat';

/** Only parse monitor arguments before the first separator; never interpret child argv.
 * @param {readonly string[]} argv - Command-line arguments excluding the executable and script.
 * @returns {ParsedCli} Validated monitor operation and literal child arguments.
 */
export const parseCli = (argv: readonly string[]): ParsedCli => {
  if (argv[0] === 'history') return parseHistoryCli(argv.slice(1));
  const boundary = argv.indexOf('--');
  const before = boundary < 0 ? [...argv] : argv.slice(0, boundary);
  const child = boundary < 0 ? [] : argv.slice(boundary + 1);
  const first = before[0];
  const explicit = isCliCommand(first);
  const mode: Exclude<CliCommand, 'history'> = explicit ? first : 'run';
  try {
    const parsed = parseArgs({
      args: explicit ? before.slice(1) : before,
      allowPositionals: mode === 'show' || mode === 'compare',
      strict: true,
      options: { ...commonOptions, ...optionsByCommand[mode] },
    });
    const values = parsed.values as CliValues;
    if (values.help) return explicit ? { mode: 'help', command: mode } : { mode: 'help' };
    if (values.version) return { mode: 'version' };
    if (mode !== 'run' && mode !== 'repeat' && boundary >= 0)
      invalid(`${mode} does not accept a command separator.`);
    return parseMode(mode, values, parsed.positionals, child);
  } catch (cause) {
    if (cause instanceof RunChartError) throw cause;
    throw cliArgumentError(
      cause,
      mode,
      Object.keys({ ...commonOptions, ...optionsByCommand[mode] }),
    );
  }
};
