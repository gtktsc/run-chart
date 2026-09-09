import type { CommandSpec, ReportOptions, RunOptions } from '@model';
import type { ComparisonFormat, ComparisonOptions } from '@model/comparison';
import type { HistoryQueryOptions } from '@model/history';
import type { ObservationOptions, ObservationTarget } from '@model/observation';
import type { RepeatOptions } from '@model/series';

/** Report formatting and terminal color preferences.
 */
export type CliPresentation = { reportOptions: ReportOptions; noColor: boolean };
/** Supported CLI command names.
 */
export type CliCommand = 'run' | 'show' | 'compare' | 'doctor' | 'attach' | 'repeat' | 'history';
/** Validated command-specific arguments for CLI execution.
 */
export type ParsedCli =
  | ParsedHistoryCli
  | { mode: 'help'; command?: CliCommand }
  | { mode: 'version' }
  | { mode: 'doctor' }
  | {
      mode: 'compare';
      baseline: string;
      candidate: string;
      format?: ComparisonFormat;
      comparisonOptions?: ComparisonOptions;
    }
  | ({ mode: 'show'; file: string; format: 'text' | 'json' | 'csv' } & CliPresentation)
  | ({
      mode: 'attach';
      target: ObservationTarget;
      observationOptions: ObservationOptions;
      output?: string;
      live?: boolean;
      historyDir?: string;
    } & CliPresentation)
  | ({
      mode: 'repeat';
      command: CommandSpec;
      repeatOptions: RepeatOptions;
      live?: boolean;
      historyDir?: string;
    } & CliPresentation)
  | ({
      mode: 'run';
      command: CommandSpec;
      runOptions: RunOptions;
      output?: string;
      childStdout?: string;
      childStderr?: string;
      live?: boolean;
      historyDir?: string;
      timeline?: string;
    } & CliPresentation);

/** Parsed option values before command-specific validation.
 */
export type CliValues = Record<string, string | boolean | undefined>;

/** Writable terminal capabilities used by the live progress display.
 */
export type LiveStream = NodeJS.WritableStream & {
  isTTY?: boolean;
  columns?: number;
  writableNeedDrain?: boolean;
  destroyed?: boolean;
};

/** Explicit history commands keep archived measurements separate from derived queries.
 */
export type ParsedHistoryCli = { mode: 'history'; directory: string } & (
  | { action: 'import'; file: string }
  | { action: 'rebuild' }
  | {
      action: 'list';
      query: HistoryQueryOptions;
      format: 'text' | 'json' | 'csv';
      columns?: readonly string[];
    }
  | ({
      action: 'show';
      id: string;
      timeline: boolean;
      format: 'text' | 'json' | 'csv';
    } & CliPresentation)
  | {
      action: 'compare';
      baselineId: string;
      candidateId: string;
      format: ComparisonFormat;
      comparisonOptions: ComparisonOptions;
    }
);
