import { TOOL_VERSION } from '@constants';

import type { CliCommand } from './types';

const presentation = `  --summary           Statistics and warnings without charts
  --compact           Sparklines and summary; cannot combine with --summary
  --width <columns>   Report width: 20-240
  --no-color          Disable ANSI colors`;
const common = `  -h, --help          Print command help
  -V, --version       Print version`;
const sampling = `  --interval <ms>     Sampling interval: 100-60000 (default 250)
  --max-samples <n>   Retained tail: 2-100000 (default 20000)
  --top-processes <n> CPU/RSS snapshot contributors: 1-100; opt-in
  --live              Latest status on terminal stderr; final report otherwise
  --label <text>      Explicitly public description
  --history-dir <p>   Archive captured result in an explicit private history store`;
const owned = `  --cwd <path>        Workload directory; output paths use caller directory
  --timeout <ms>      Per-command deadline: 1-2147483647; disabled by default
  --quiet-child       Silence child stdout/stderr; retain stdin`;
const run = `Usage: run-chart [run] [options] -- program [arguments...]

${sampling}
  --output <path>     Private JSON; never overwrite an existing file
  --timeline <path>   Full NDJSON history; private .partial until completion
  --child-stdout <p>  Private child stdout log; exclusive direct file descriptor
  --child-stderr <p>  Private child stderr log; exclusive direct file descriptor
${owned}
${presentation}
${common}

Child arguments after -- stay literal. No shell is used.
Run reports go to stderr; child stdout stays stdout.
Explicit child logs receive bytes even with --quiet-child. Paths must differ.
Output destinations are checked before starting; existing files are preserved.
Timeline recording failure keeps incomplete .partial data and reports an error.
Timeout sends SIGTERM, then escalates after two seconds; status 124.
100% CPU means one logical CPU. RSS is an observed sum, not unique RAM.`;
const commands: Record<CliCommand, string> = {
  run,
  history: `Usage: run-chart history <command> --history-dir <directory> [options]

  import <file>      Archive validated run, observation, series or timeline
  list               Query summaries from the history catalog
  show <id>          Render archived capture using existing show options
  compare <a> <b>    Compare archived captures using existing compare options
  rebuild            Validate originals and rebuild the derived catalog

Every command requires --history-dir; no implicit default store.
Import and rebuild print resulting entries to stdout. Originals stay unchanged.

list options:
  --label <text>      Exact public command label
  --kind <kind>       run or observation
  --since <date>      Inclusive start date or timestamp
  --until <date>      Inclusive end date or timestamp
  --phase <phase>     warmup or measured
  --sort <column>     startedAt, durationMs, averageCpuPercent, maxObservedRssBytes
  --ascending         Ascending sort; default newest/largest first
  --limit <n>         Maximum entries (default 100)
  --offset <n>        Skip entries after sorting (default 0)
  --format <format>   text (default), json or csv
  --columns <names>   Comma-separated CSV column names; requires --format csv

show accepts --format text|json|csv, --timeline, and text presentation options.
compare accepts the same --check thresholds and formats as ordinary compare.
Unavailable metrics sort last. Dates use UTC midnight; timestamps need a timezone.
Series attempts retain warmup/measured grouping.
Rebuild changes the catalog only; captured measurements are never rewritten.
Concurrent writers serialize catalog updates; failed saves leave recoverable captures.
${common}`,
  show: `Usage: run-chart show saved-file [options]

  --format <format>   text (default), json or csv; output goes to stdout
${presentation}
${common}

Read run/observation JSON, series manifests or full timeline files.
JSON and CSV reject presentation options. Series supports text and JSON only.
Result JSON CSV exports its retained tail; timeline CSV exports every sample.
Timeline JSON exports its original final result with a bounded sample tail.
No command or filename referenced in a saved file is executed.`,
  compare: `Usage: run-chart compare baseline candidate [options]

  --format <format>                 text (default), json or markdown
  --check                           Evaluate explicit regression thresholds
  --max-duration-increase-ms <n>     Maximum duration increase, milliseconds
  --max-duration-increase-percent <n> Maximum duration increase, percent
  --max-cpu-increase-ms <n>          Maximum observed CPU time increase
  --max-cpu-increase-percent <n>     Maximum observed CPU time increase, percent
  --max-rss-increase-bytes <n>       Maximum peak summed RSS increase, bytes
  --max-rss-increase-percent <n>     Maximum peak summed RSS increase, percent
  --min-coverage <ratio>            Required metric coverage: 0-1 (default 0.9)

${common}

Compare saved runs, observations or timeline final results. No commands rerun.
Series comparisons are unsupported; compare individual run files instead.
Ordinary descriptive comparison exits 0. --check requires at least one threshold;
thresholds and --min-coverage require --check. Threshold numbers are nonnegative.
Regression requires strict >; with absolute and percent limits, exceed both.
Zero baseline makes percentage checks inconclusive without an absolute limit.
Check exits: 0 pass, 3 regression, 4 inconclusive. Insufficient evidence takes
precedence over regression. Operational errors exit 1; argument errors exit 2.
Resource checks require successful compatible runs and sufficient quality/coverage.
Observations need completed equal windows; their duration cannot be checked.`,
  doctor: `Usage: run-chart doctor

${common}

Check runtime, platform and backend prerequisites without running a workload.
Exit 0 when collection is available; 1 on failure.`,
  attach: `Usage: run-chart attach --pid <pid> --duration <ms> [options]

  --pid <pid>         Existing target process ID
  --duration <ms>     Observation window: 1-2147483647; required
${sampling}
  --output <path>     Private observation JSON; no overwrite
${presentation}
${common}

Deadline and signals stop collection only. The target is never signaled.
Target exit status is unknown; observation reasons are recorded separately.
No command separator, timeout, child logs or timeline option is accepted.`,
  repeat: `Usage: run-chart repeat --runs <n> --output-dir <new-dir> [options] -- program [arguments...]

  --runs <n>         Measured attempts: 1-1000; required
  --warmup <n>       Warmup attempts: 0-1000 (default 0)
  --output-dir <p>   New private directory; required, never reuse an existing path
${sampling}
${owned}
${presentation}
${common}

Sequential warmups then measured attempts, each saved as its own private JSON.
series.json contains median/min/max and eligible/excluded counts; no samples.
Warmups never affect statistics. Failed/low-quality metrics are excluded.
Stop on first failure, timeout or signal; completed artifacts remain readable.
Status preserves child failure, timeout 124, SIGINT 130 or SIGTERM 143.
Stdin is shared and consumed once; it is not replayed for each attempt.
Summary goes to stderr. No statistical significance is implied.
Series always show statistics; --summary and --compact produce the same view.
Single-run --output, --timeline and child-log options are not accepted.`,
};

/** Render global or command-specific usage and option documentation.
 * @param {CliCommand} [command] - Requested command-specific help section.
 * @returns {string} Usage text for the requested command.
 */
export const helpText = (command?: CliCommand): string => {
  return `run-chart ${TOOL_VERSION}\nObserve command CPU and summed RSS on Linux or macOS.\n\n${
    command
      ? commands[command]
      : `Commands:
  run       Observe one command (also the default)
  show      Render or export a saved result, timeline or series
  compare   Compare two saved results
  doctor    Check collection prerequisites
  attach    Observe an existing PID without stopping it
  repeat    Run explicit sequential measurements with optional warmups
  history   Archive, query, transform and compare previous captures

${run}

Use run-chart <command> --help for command details.`
  }\n`;
};
