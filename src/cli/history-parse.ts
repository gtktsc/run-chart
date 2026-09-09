import { parseArgs } from 'node:util';

import { ERROR_CODES } from '@constants';
import type { HistoryQueryOptions } from '@model/history';
import { RunChartError } from '@services/errors';
import { HISTORY_COLUMNS } from '@services/history/codec';
import { normalizeHistoryQueryOptions } from '@services/history/query';
import { integerOption } from '@services/validation/options';

import { comparisonCliOptions, parseComparisonOptions } from './comparison-options';
import { cliArgumentError } from './parse-errors';

import type { CliValues, ParsedCli, ParsedHistoryCli } from './types';

const common = {
  'history-dir': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'V' },
} as const;
const presentation = {
  compact: { type: 'boolean' },
  summary: { type: 'boolean' },
  width: { type: 'string' },
  'no-color': { type: 'boolean' },
} as const;
const options = {
  import: {},
  rebuild: {},
  list: {
    label: { type: 'string' },
    kind: { type: 'string' },
    since: { type: 'string' },
    until: { type: 'string' },
    phase: { type: 'string' },
    sort: { type: 'string' },
    ascending: { type: 'boolean' },
    limit: { type: 'string' },
    offset: { type: 'string' },
    format: { type: 'string' },
    columns: { type: 'string' },
  },
  show: { ...presentation, format: { type: 'string' }, timeline: { type: 'boolean' } },
  compare: comparisonCliOptions,
} as const;

const invalid: (message: string) => never = (message) => {
  throw new RunChartError(ERROR_CODES.INVALID_ARGUMENT, message);
};
const integer = (value: string | boolean | undefined, name: string, min: number, max: number) => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value))
    invalid(`--${name} requires a finite integer.`);
  return integerOption(Number(value), name, min, max);
};
const textFormat = (value: string | boolean | undefined): 'text' | 'json' | 'csv' => {
  if (value === undefined) return 'text';
  if (value !== 'text' && value !== 'json' && value !== 'csv')
    invalid('format must be text, json or csv.');
  return value;
};
const queryOptions = (values: CliValues): HistoryQueryOptions =>
  normalizeHistoryQueryOptions({
    label: values.label as string | undefined,
    kind: values.kind as HistoryQueryOptions['kind'],
    phase: values.phase as HistoryQueryOptions['phase'],
    sortBy: values.sort as HistoryQueryOptions['sortBy'],
    since: values.since as string | undefined,
    until: values.until as string | undefined,
    descending: values.ascending === undefined ? undefined : !values.ascending,
    limit: integer(values.limit, 'limit', 0, Number.MAX_SAFE_INTEGER),
    offset: integer(values.offset, 'offset', 0, Number.MAX_SAFE_INTEGER),
  });
const parseList = (directory: string, values: CliValues): ParsedHistoryCli => {
  const format = textFormat(values.format);
  const columns = typeof values.columns === 'string' ? values.columns.split(',') : undefined;
  if (columns !== undefined) {
    if (format !== 'csv') invalid('columns requires --format csv.');
    if (
      new Set(columns).size !== columns.length ||
      columns.some((name) => !HISTORY_COLUMNS.some((column) => column === name))
    )
      invalid('columns must contain distinct supported history column names.');
  }
  return {
    mode: 'history',
    action: 'list',
    directory,
    format,
    query: queryOptions(values),
    ...(columns === undefined ? {} : { columns }),
  };
};
const parseShow = (directory: string, id: string, values: CliValues): ParsedHistoryCli => {
  const format = textFormat(values.format);
  if (values.summary && values.compact) invalid('Use either --summary or --compact.');
  if (format !== 'text' && Object.keys(presentation).some((name) => values[name] !== undefined))
    invalid('JSON and CSV formats do not accept presentation options.');
  const width = integer(values.width, 'width', 20, 240);
  return {
    mode: 'history',
    action: 'show',
    directory,
    id,
    format,
    timeline: Boolean(values.timeline),
    noColor: Boolean(values['no-color']),
    reportOptions: {
      compact: Boolean(values.compact),
      summary: Boolean(values.summary),
      ...(width === undefined ? {} : { width }),
    },
  };
};
const dispatch = (
  action: ParsedHistoryCli['action'],
  directory: string,
  positionals: string[],
  values: CliValues,
): ParsedHistoryCli => {
  const count = action === 'compare' ? 2 : action === 'show' || action === 'import' ? 1 : 0;
  if (positionals.length !== count || positionals.some((value) => !value || value.includes('\0')))
    invalid(`history ${action} requires ${count} ${count === 1 ? 'argument' : 'arguments'}.`);
  if (action === 'import') return { mode: 'history', action, directory, file: positionals[0]! };
  if (action === 'rebuild') return { mode: 'history', action, directory };
  if (action === 'list') return parseList(directory, values);
  if (action === 'show') return parseShow(directory, positionals[0]!, values);
  return {
    mode: 'history',
    action,
    directory,
    baselineId: positionals[0]!,
    candidateId: positionals[1]!,
    ...parseComparisonOptions(values),
  };
};

/** Parse explicit history commands without interpreting paths or IDs as executable input.
 * @param {readonly string[]} argv - Arguments following the history command.
 * @returns {ParsedCli} Validated history command or help/version request.
 */
export const parseHistoryCli = (argv: readonly string[]): ParsedCli => {
  const commonRequest = parseCommonRequest(argv);
  if (commonRequest) return commonRequest;
  const action = historyAction(argv[0]);
  const knownOptions = { ...common, ...options[action] };
  try {
    const parsed = parseArgs({
      args: argv.slice(1),
      strict: true,
      allowPositionals: true,
      tokens: true,
      options: knownOptions,
    });
    const seen = new Set<string>();
    for (const token of parsed.tokens) {
      if (token.kind === 'option-terminator')
        invalid('history does not accept a command separator.');
      if (token.kind !== 'option') continue;
      if (seen.has(token.name)) invalid(`--${token.name} must be provided only once.`);
      seen.add(token.name);
    }
    const values = parsed.values as CliValues;
    if (values.help) return { mode: 'help', command: 'history' };
    if (values.version) return { mode: 'version' };
    const directory = values['history-dir'];
    if (typeof directory !== 'string' || !directory || directory.includes('\0'))
      invalid('history requires --history-dir with a nonempty path without NUL.');
    return dispatch(action, directory, parsed.positionals, values);
  } catch (cause) {
    if (cause instanceof RunChartError) throw cause;
    throw cliArgumentError(cause, 'history', Object.keys(knownOptions));
  }
};

const parseCommonRequest = (argv: readonly string[]): ParsedCli | undefined => {
  if (argv.length !== 1) return undefined;
  if (argv[0] === '--help' || argv[0] === '-h') return { mode: 'help', command: 'history' };
  if (argv[0] === '--version' || argv[0] === '-V') return { mode: 'version' };
  return undefined;
};
const historyAction = (value: string | undefined): ParsedHistoryCli['action'] => {
  if (
    value === 'import' ||
    value === 'list' ||
    value === 'show' ||
    value === 'compare' ||
    value === 'rebuild'
  )
    return value;
  return invalid('history requires import, list, show, compare or rebuild.');
};
