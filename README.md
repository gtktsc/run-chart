# @gtktsc/run-chart

Measure CPU and resident memory across an observed process tree. Run a command, observe an existing PID, or explicitly repeat a workload. View live status and terminal charts, save private artifacts, export complete timelines, and check resource regressions.

Use it for builds, tests, imports, and other command-line workloads. Command runs measure from spawn to leader exit; existing-process observations use an explicit time window. CPU100 means one logical CPU; memory is the simultaneous sum of observed RSS.

This sampling monitor does not profile functions or run statistical benchmarks.

## Requirements

- **Node.js 22.18.0 or later**, with ESM and CommonJS support.
- **Linux** with readable `/proc` and `/usr/bin/getconf`, or **macOS** with `/bin/ps`, for collection.
- A terminal or text destination. Piped input and redirected output work; no PTY is provided.
- Saved JSON parsing, reporting, exports, and comparisons need no collection backend. Windows cannot collect runs.

Both builds keep `simple-ascii-chart@6.0.0` and `simple-csv-tools@1.0.0` as external runtime dependencies. History loads the ESM CSV dependency asynchronously; existing CommonJS imports and synchronous reporting APIs remain supported. Collection follows operating-system process permissions.

Collection needs no Python, root access, or background service. The full CSV dependency includes native compression and spreadsheet features; history uses its CSV codecs and table transforms. The monitor uses no telemetry or global configuration file.

## Installation

### From this checkout

```sh
npm ci
npm run build
node dist/cli.js doctor
node dist/cli.js -- node --version
```

The executable is `run-chart`; the npm package is `@gtktsc/run-chart`.

### From a local tarball

Build a verified tarball, then install the CLI globally:

```sh
npm run release:pack
npm install -g ./gtktsc-run-chart-0.1.0.tgz
run-chart --help
```

For API use, install it in your project:

```sh
npm install /path/to/gtktsc-run-chart-0.1.0.tgz
```

Use the tarball filename for your version; installation runs no builds or tests. It contains ESM, CommonJS, both TypeScript declaration formats, the executable, this README, and the license.

### From npm after publication

Once a registry release is available, use:

```sh
npm install -g @gtktsc/run-chart
# Or, for a project dependency:
npm install @gtktsc/run-chart
```

These commands do not imply this checkout was published. See [Releasing](#releasing) for maintainer steps.

## Quick start

Measure a command while preserving its output streams:

```sh
run-chart -- npm run build
```

Save a run, render it, and export retained observations:

```sh
run-chart run --interval 100 --output build.json -- npm run build
run-chart show build.json --summary
run-chart show build.json --format csv > samples.csv
```

Choose a new `--output` path for each run; existing files are never overwritten.

Keep previous runs in an explicit history directory:

```sh
run-chart run --history-dir .run-chart-history --label build -- npm run build
run-chart history list --history-dir .run-chart-history
```

History copies complete saved captures and maintains a versioned CSV summary catalog. It works without `--output`; recording remains opt-in. See [Persistent run history](#persistent-run-history).

Limit execution time and print statistics:

```sh
run-chart run --timeout 60000 --summary -- npm test
```

From an uninstalled checkout, replace `run-chart` with `node dist/cli.js`.

### Run a self-contained example

This example needs only Node and an installed `run-chart`. It allocates memory in four steps, saves a private result, and exports retained observations.

```sh
demo_dir=$(mktemp -d)
run-chart --interval 100 --quiet-child --label 'memory demo' \
  --output "$demo_dir/run.json" -- node -e '
    const chunks = [];
    const timer = setInterval(() => {
      chunks.push(Buffer.alloc(8 * 1024 * 1024, 1));
      if (chunks.length === 4) clearInterval(timer);
    }, 200);
  '
run-chart show "$demo_dir/run.json" --summary
run-chart show "$demo_dir/run.json" --format csv > "$demo_dir/samples.csv"
printf 'Saved artifacts: %s\n' "$demo_dir"
```

Keep `demo_dir` in the same shell for the report examples below. The workload requests 32 MiB; observed RSS also includes Node and may miss the final allocation.

### Try a CPU-bound workload

Run one busy JavaScript thread for 750 ms:

```sh
run-chart --interval 100 --summary -- node -e '
  const end = performance.now() + 750;
  while (performance.now() < end) {}
'
```

Read CPU coverage with the average, since startup and shutdown may fall outside measured intervals. CPU100 means one logical CPU; the observed percentage need not be exactly 100%.

## Choose a command or API

| Entry point                                                                                        | Use it for                                                                    |
| -------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `run-chart [run] [options] -- program [args...]`                                                   | Execute and observe one command and its detected process tree.                |
| `run-chart attach --pid PID --duration MS [options]`                                               | Observe an existing process without signaling or stopping it.                 |
| `run-chart repeat --runs N --output-dir DIR [options] -- program [args...]`                        | Run explicit, sequential trials with optional warmups and separate artifacts. |
| `run-chart show FILE [options]`                                                                    | Render or export a run, observation, timeline, or series manifest.            |
| `run-chart compare BASELINE CANDIDATE [options]`                                                   | Describe differences or evaluate explicit regression budgets.                 |
| `run-chart doctor`                                                                                 | Check collection prerequisites without a workload.                            |
| `run-chart history <command> --history-dir DIR`                                                    | Keep, transform, query, and replay previous captures.                         |
| `runCommand(command, options?)`                                                                    | Collect a completed `RunResult`.                                              |
| `observeCommand(command, options?)` / `observeProcess(target, options?)`                           | Receive latest samples and await the independent final result.                |
| `repeatCommand(command, options)`                                                                  | Execute a series and save its private results and manifest.                   |
| `compareResults(baseline, candidate, options?)`                                                    | Build a full-precision comparison without running commands.                   |
| `renderReport`, `renderObservationReport`, `renderSeries`, `renderComparisonResult`                | Render the corresponding result without writing a stream.                     |
| `parseResult` / `serializeResult`                                                                  | Validate and exchange portable run JSON.                                      |
| `saveHistoryResult`, `saveHistorySeries`, `importHistoryArtifact`, `listHistory`, `rebuildHistory` | Archive captures and maintain transformed CSV history.                        |
| `validateTimeline`, `iterateTimelineSamples`, `renderTimelineReport`, `iterateTimelineCsv`         | Validate and replay a complete timeline with bounded memory.                  |

## Reference index

- [Requirements](#requirements) and [installation](#installation)
- [Quick start](#quick-start), [standalone demo](#run-a-self-contained-example), and [report styles](#report-styles)
- [Example report](#actual-example-report) and [worked comparison](#self-contained-comparison)
- [CLI commands and options](#cli)
- [Saved reports](#saved-reports-and-exports) and [CSV example](#csv-example)
- [Comparisons and CI checks](#compare-saved-runs), [live status](#live-status), and [complete timelines](#complete-timelines)
- [Process contributors](#process-contributors-and-peaks), [existing-process observation](#observe-an-existing-process), and [repeated runs](#repeat-a-workload)
- [Persistent run history](#persistent-run-history), [history queries](#history-queries-and-exports), and [history API](#history-from-the-api)
- [Artifact preflight and child logs](#artifact-preflight-and-child-logs) and [prerequisite checks](#check-prerequisites)
- [Streams, interruption, and status](#streams-interruption-and-exit-status)
- [Recipes](#recipes) and [troubleshooting](#troubleshooting)
- [JavaScript and TypeScript API](#javascript-and-typescript-api)
- [Signal forwarding](#forward-application-signals-and-await-cleanup), [application metrics](#write-application-metrics-as-json), and [child environment](#override-and-remove-child-environment-variables)
- [Command and run options](#command-and-run-options) and [report options](#report-options)
- [Result schema](#saved-result-reference) and [API errors](#api-errors)
- [Measurement definitions](#measurement-reference), [worked calculations](#worked-metric-examples), and [platform limits](#process-lifecycle-and-platform-limits)
- [History and privacy](#history-charts-and-artifact-privacy)
- [Runnable workloads](#runnable-workloads) and [OS sources](#os-sources-and-implementation-notes)
- [Architecture](#architecture), [development](#development), and [fixture provenance](#fixture-provenance)
- [Releasing](#releasing), [verification policy](#platform-verification), and [release notes](#release-notes)
- [Current functional acceptance evidence](#functional-acceptance-evidence)
- [License](#license)

## Actual example report

Captured on macOS arm64 with Node 22.17.0 using the CPU example below. Values vary with host and sampling timing; they are neither expected results nor performance guarantees.

```sh
node dist/cli.js --interval 100 --label 'CPU example' --width 64 --no-color -- node examples/cpu.mjs
```

```text
run-chart · CPU example
Duration: 1.541 s | Result: exit 0
Observed CPU estimate (complete): avg 99.1%, max 108.0%
Observed CPU time estimate: 1.510 s
CPU interval coverage: 1.524 s / 1.541 s (98.9%)
Max observed sum RSS: 46.2 MiB (complete)
Max observed concurrent processes: 1
Observed user/system CPU (complete): 1.510 s / 0.000 s
User/system interval coverage: 1.524 s / 1.541 s (98.9%)
Average observed sum RSS: 44.7 MiB (complete)
RSS interval coverage: 1.524 s / 1.541 s (98.9%)
Collection timing: mean 0.017 s, max 0.018 s; max scheduling
delay 0.002 s
Collection timing excludes other monitor overhead.
Chart window: 0.001–1.524 s

Observed CPU (%) [complete]

      ▲
108.04┤                             ┏━━━━━━━┓      ┏━━━━━┓
      │   ━━━━━━━━━━━━━━━━━━━━━━━━━━┛       ┗━━━━━━┛     ┗━
      │
 54.02┤
      │
      │
     0┤
      └┬─────────────────────────┬────────────────────────┬▶
       0.00072                  0.76                    1.52
                         Elapsed (s)

Observed sum RSS (MiB) [complete]

     ▲
46.23┤   ┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
     │  ┏┛
     │ ┏┛
23.12┤ ┃
     │┏┛
     │┃
    0┤┛
     └┬─────────────────────────┬────────────────────────┬▶
      0.00072                  0.76                    1.52
                         Elapsed (s)

100% CPU = one logical CPU. Sampling can miss brief work; summed
RSS can count shared pages more than once.
```

### Report styles

Run the [standalone demo](#run-a-self-contained-example) first to set `demo_dir` in your current shell. Change presentation without rerunning the workload.

| Style          | Command                                                               | Best for                                              |
| -------------- | --------------------------------------------------------------------- | ----------------------------------------------------- |
| Full charts    | `run-chart show "$demo_dir/run.json" --width 80 --no-color`           | Inspect CPU and RSS timelines.                        |
| Compact charts | `run-chart show "$demo_dir/run.json" --compact --width 64 --no-color` | Keep trends visible in narrow logs.                   |
| Summary        | `run-chart show "$demo_dir/run.json" --summary`                       | Read statistics, coverage, termination, and warnings. |

The memory demo produced this summary on macOS arm64 with Node 22.17.0. Values vary with host and sampling timing.

```text
run-chart · memory demo
Duration: 0.838 s | Result: exit 0
Observed CPU estimate (complete): avg 2.5%, max 10.0%
Observed CPU time estimate: 0.020 s
CPU interval coverage: 0.806 s / 0.838 s (96.1%)
Max observed sum RSS: 61.2 MiB (complete)
Max observed concurrent processes: 1
Observed user/system CPU (complete): 0.010 s / 0.000 s
User/system interval coverage: 0.806 s / 0.838 s (96.1%)
Average observed sum RSS: 45.4 MiB (complete)
RSS interval coverage: 0.806 s / 0.838 s (96.1%)
Collection timing: mean 0.022 s, max 0.027 s; max scheduling delay 0.001 s
Collection timing excludes other monitor overhead.

100% CPU = one logical CPU. Sampling can miss brief work; summed RSS can count
shared pages more than once.
```

Compact mode keeps those statistics and adds these chart lines from the same result:

```text
CPU ·█▁▁▁▁▁█▁
RSS ▁▅▅▆▆▇▇██
```

The initial CPU dot marks an unavailable baseline, not idle time. User/system CPU may differ from total CPU because macOS rounds the counters independently.

## CLI

```text
run-chart [run] [options] -- program [arguments...]
run-chart attach --pid PID --duration MS [options]
run-chart repeat --runs N --output-dir DIR [options] -- program [arguments...]
run-chart show FILE [options]
run-chart compare BASELINE CANDIDATE [options]
run-chart doctor
```

| Command   | Purpose                                               | Successful output                                     |
| --------- | ----------------------------------------------------- | ----------------------------------------------------- |
| `run`     | Execute and observe one command; `run` is optional    | Child stdout on stdout; final report on stderr        |
| `attach`  | Observe an existing PID for a bounded window          | Final report on stderr                                |
| `repeat`  | Execute explicit sequential trials and warmups        | Child stdout on stdout; final series report on stderr |
| `show`    | Render or export a saved result without rerunning it  | stdout                                                |
| `compare` | Compare saved results without rerunning them          | stdout                                                |
| `doctor`  | Check runtime, platform, and collection prerequisites | stdout                                                |

Every command accepts `-h` / `--help` and `-V` / `--version`. Use `run-chart show --help` for saved-result options.

Options belong to their command. Unknown options, missing values, extra positional arguments, and incompatible flags are errors before any workload starts. Unknown option names can include a bounded typo suggestion; diagnostics do not echo child arguments or option values. `doctor` accepts only help and version.

### Run options

```sh
run-chart -- npm run build
run-chart run --interval 100 --output build.json -- npm run build
```

| Option                  | Meaning and accepted values                                                         | Default                                                      |
| ----------------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `--interval <ms>`       | Sampling interval; integer `100`–`60000` milliseconds                               | `250`                                                        |
| `--max-samples <n>`     | Retain the latest `2`–`100000` observations                                         | `20000`                                                      |
| `--output <path>`       | Prepare private JSON before execution; publish after completion without overwriting | No file                                                      |
| `--timeline <path>`     | Record all samples in a separate private NDJSON timeline                            | No file                                                      |
| `--live`                | Update a single status line on terminal stderr during collection                    | Off                                                          |
| `--top-processes <n>`   | Independent CPU/RSS contributor lists per snapshot; integer `1`–`100`               | No lists                                                     |
| `--child-stdout <path>` | Direct child stdout to a new private log file                                       | Inherited stdout                                             |
| `--child-stderr <path>` | Direct child stderr to a new private log file                                       | Inherited stderr                                             |
| `--cwd <path>`          | Workload directory                                                                  | Caller's working directory                                   |
| `--timeout <ms>`        | Start controlled shutdown at the deadline; integer `1`–`2147483647` milliseconds    | Disabled                                                     |
| `--quiet-child`         | Silence child stdout/stderr without an explicit log path; retain stdin              | Off                                                          |
| `--history-dir <path>`  | Archive capture and update a private CSV history catalog                            | Disabled                                                     |
| `--label <text>`        | Public label stored in results and reports                                          | Program basename                                             |
| `--summary`             | Statistics and warnings without charts                                              | Off                                                          |
| `--compact`             | Sparklines and full-run summary                                                     | Automatic for narrow reports                                 |
| `--width <columns>`     | Requested report width; integer `20`–`240`                                          | Report terminal width, limited to `20`–`240`; otherwise `80` |
| `--no-color`            | Disable report ANSI colors                                                          | Automatic                                                    |
| `-h`, `--help`          | Print help                                                                          | —                                                            |
| `-V`, `--version`       | Print package version                                                               | —                                                            |

Run, attach, and repeat integer options require decimal digits: `1000` is valid; `1s`, `1e3`, `100.5`, and negative values are rejected. Comparison thresholds have separate decimal rules. Do not combine `--summary` and `--compact`.

Effective widths below 48 columns use compact rendering automatically. `--summary` still suppresses charts.

The first `--` separates monitor options from the workload. Everything afterward, including flags and extra separators, passes through as individual arguments.

The monitor uses `spawn(program, args)` with `shell: false`; it neither splits arguments again nor interprets shell syntax. Your invoking shell still handles quoting, variable expansion, and redirection before the monitor starts.

```sh
run-chart -- node -e 'console.log(process.argv.slice(1))' -- 'two words' '$HOME'
```

The workload receives `two words` and literal `$HOME`. Put workload help after the separator: `run-chart -- node --help` runs Node's help command.

`--cwd` changes only the workload directory. Relative result, timeline, log, and series paths use the caller's directory; their parent directories must exist.

`--output -` creates a file named `-`; it does not send JSON to stdout.

Labels are public, bounded, and stripped of terminal controls; arbitrary secrets are not redacted. Use a short description such as `production build`; omit arguments, tokens, and private paths.

### Artifact preflight and child logs

```sh
run-chart --output build.json --timeline build.ndjson \
  --child-stdout build.stdout.log --child-stderr build.stderr.log \
  -- npm run build
```

All requested destinations are checked before the workload starts. Existing files, symlinks, unavailable parent directories, and aliases between result, timeline, its `.partial` file, and child logs fail early. Case and Unicode aliases follow the destination filesystem's actual behavior. Explicit JSON, timeline, and log destinations require existing parent directories; history creates its private directory when needed.

JSON uses an exclusive same-directory temporary file with mode `0600`. Successful completion writes and syncs that file, then publishes it with an atomic hard link that refuses a concurrently created destination. Preflight cannot guarantee future free space or permissions; a late write, sync, or publication failure remains an error. Filesystems must support hard links; no overwrite fallback exists.

Child logs are exclusive `0600` files passed directly as inherited descriptors. The monitor does not pump or buffer their contents, and no shell is needed. Stdin remains inherited. `--quiet-child` silences only streams without an explicit log path; an explicit log still receives its stream. Log contents are separate from saved measurement artifacts and can contain whatever the workload writes.

Pre-start failure or cancellation removes reservations and newly opened empty logs. After a run produces a result, logs remain available even if a later artifact or report fails. A late tool failure changes status `0` to `1` while preserving an existing nonzero workload, signal, or timeout status.

### Live status

```sh
run-chart --live --interval 100 -- npm run build
```

`--live` displays elapsed time, latest CPU/RSS, observed process count, and quality on terminal stderr. Updates use bounded pending writes and replace a single line; slow terminal output does not create an unbounded progress queue. The line is cleared before the final report.

Redirected stderr and `TERM=dumb` receive only the final report. `--live` works with `run`, `attach`, and `repeat`; it changes presentation, not sample retention. Use the [live API](#receive-live-observations) for application consumers and a timeline when every sample must be saved.

### Complete timelines

```sh
run-chart --interval 100 --max-samples 2 --output run.json \
  --timeline run.ndjson -- npm run build
run-chart show run.ndjson --width 100 --no-color
run-chart show run.ndjson --format csv > all-samples.csv
run-chart show run.ndjson --format json > final-result.json
```

Ordinary JSON retains the latest `maxSamples` observations plus whole-run statistics. `--timeline` separately records every observation in NDJSON: a format header, ordered sample records numbered from `1`, and a footer containing the original final `RunResult`. The footer keeps its bounded retained tail; it does not fabricate an unlimited result.

Recording reserves a private `<path>.partial` file before spawn. The writer's byte queue defaults to 1 MiB, including its active write. It never waits for a slow disk from the collector. Overflow or disk failure stops recording, reports an error, and retains the incomplete `.partial` while the workload and ordinary measurement continue. Finalization validates the complete artifact and publishes it atomically without overwriting. A recording canceled before any sample removes its empty partial file.

`show` recognizes the header regardless of the filename extension. Text renders the full time range using bounded bins that preserve extrema and missing-data gaps; CSV exports every timeline sample. JSON exports the footer's original final result and warns when that result omits earlier samples. It is a bounded-tail export, not conversion of the whole timeline into one JSON array.

Replay checks the complete file before producing a report or CSV header: header/footer, sequence, chronology, summary, peaks, and retained-tail consistency must agree. Truncated or contradictory partial files are not complete timelines. Keep a partial file for diagnosis; do not rename it to imply successful recording. Completed timeline size is not limited to 64 MiB; individual sample records are limited to 1 MiB and the final result to 64 MiB. Readers use bounded buffers and retained evidence rather than loading all samples.

### Process contributors and peaks

```sh
run-chart --top-processes 5 --interval 100 --output processes.json \
  -- node examples/process-tree.mjs
```

`--top-processes N` stores separate top-N CPU and RSS lists for each snapshot. A process can rank in either or both lists. Each entry records PID, PPID, an opaque identity derived from PID and start identity, the observed parent's identity when available, own CPU/RSS, and quality. It includes no process name, command line, arguments, or environment.

These are snapshot contributors, not lifetime rankings. CPU describes comparable own-process deltas for that interval; new processes, reused PIDs, resets, and gaps need fresh baselines. `parentProcessId: null` means the parent's identity was not included in that observation.

`summary.peaks.cpu` and `.rss` preserve the earliest observation of each whole-run maximum and its corresponding contributor list. CPU peak values use percent; RSS peak values use bytes. Peaks survive numeric history eviction and detail pruning. Their lists identify only the selected contributors at that simultaneous snapshot; summing individual process RSS maxima would produce a different, invalid aggregate.

Numeric history and contributor detail have independent bounds. Numeric samples obey `maxSamples`; retained CPU/RSS list rows share a 20,000-row budget. When that budget fills, the oldest sample detail blocks are removed while numeric samples remain. `history.processDetailsDropped` counts removed blocks, not rows. A complete timeline records the original detail before this retained-history pruning.

### Observe an existing process

```sh
run-chart attach --pid 12345 --duration 10000 --interval 100 \
  --live --top-processes 5 --output observation.json
run-chart show observation.json --summary
run-chart show observation.json --format csv > observation-samples.csv
```

Use the actual PID of the process to inspect. Both `--pid` and `--duration` are required. PID is an integer `1`–`2147483647`; duration is an integer `1`–`2147483647` milliseconds. Attach also accepts `--interval`, `--max-samples`, `--top-processes`, `--label`, `--output`, `--live`, `--history-dir`, and the normal report presentation options. It accepts no workload separator, child-log options, `--cwd`, or command timeout.

Attach observes the target and discovered descendants without claiming ownership of their process group. Deadline, Ctrl+C, SIGTERM, and API cancellation stop collection only; the target is never signaled or killed. Observation stops when the target disappears or its start identity changes. A target that cannot be identified initially produces `target-unavailable`.

Saved `ObservationResult` uses `kind: 'observation'`, target identity, requested window, and an observation stop reason. It has no `termination` object or invented target exit code. Duration and target-exit observations return CLI status `0`; unavailable or changed target identity returns `1`; SIGINT/SIGTERM returns `130`/`143`.

Compare two observation artifacts with `compare`. CPU/RSS checks require both requested windows to finish and those windows to match. Duration checks are inconclusive because an observation window is not workload completion time. Comparing a spawned run with an observation remains descriptive; requested checks are inconclusive.

### Repeat a workload

```sh
series_parent=$(mktemp -d)
run-chart repeat --runs 5 --warmup 1 --output-dir "$series_parent/builds" \
  --interval 100 --quiet-child --label 'build series' -- npm run build
run-chart show "$series_parent/builds/series.json"
run-chart show "$series_parent/builds/series.json" --format json > series-copy.json
run-chart show "$series_parent/builds/run-0001.json" --format csv > first-run.csv
```

`repeat` requires `--runs` (`1`–`1000`) and `--output-dir`, which must name a new directory. `--warmup` accepts `0`–`1000` and defaults to `0`. Warmups and measured trials execute sequentially, with no parallelism, implicit retry, or automatic rerun.

Repeat accepts `--interval`, `--max-samples`, `--top-processes`, `--timeout`, `--quiet-child`, `--label`, `--cwd`, `--live`, `--history-dir`, and report presentation options. Timeout applies separately to each attempt. `--output`, `--timeline`, `--child-stdout`, and `--child-stderr` are not repeat options. Aggregate reports have no charts; `--summary` and `--compact` retain the same series statistics.

The new directory uses mode `0700`; artifacts use `0600`. Each completed attempt is saved independently as `warmup-0001.json`, `run-0001.json`, and so on. `series.json` is a compact, versioned manifest with attempt metadata, filenames, completion reason, and descriptive statistics. It does not embed all samples or replay saved commands.

The first failed workload, timeout, interruption, backend error, or artifact error stops the series. No next attempt starts. Completed run files remain, and graceful stopping writes a partial-series manifest when possible. The original child/signal/timeout status is preserved; an artifact failure after otherwise successful execution returns `1`. A failed final manifest publication is explicit even when individual run files were saved.

Statistics report median, minimum, maximum, included count, and excluded count independently for duration, observed CPU time, and maximum summed RSS. Warmups never enter these distributions. Failed measured attempts are excluded; CPU/RSS additionally require complete quality and at least 90% interval coverage. No eligible values produce `null`, not zero. Excluded counts cover executed measured attempts; unstarted attempts are visible from requested versus attempted counts.

Stdin is shared across sequential attempts, not recorded or replayed. A first attempt can consume input that later attempts will no longer receive. Workload side effects, caches, and warmup behavior remain the caller's responsibility. These distributions do not establish statistical significance or control host noise.

`show series.json` supports text and JSON. Sample CSV and comparison of series manifests are rejected; choose a saved individual run for those operations.

### Persistent run history

`--history-dir DIR` on `run`, `attach`, or `repeat` stores private copies of captured measurements and updates `runs.csv`. No history is collected without the flag. The directory is preflighted before capture; catalog transformations run after capture, outside the sampling loop. History must not overlap another requested output file or a repeated-run output directory.

```sh
run-chart run --history-dir .run-chart-history --label build -- npm run build
run-chart run --history-dir .run-chart-history --label build -- npm run build
run-chart history list --history-dir .run-chart-history --label build
run-chart history import build.json --history-dir .run-chart-history
run-chart history import build.ndjson --history-dir .run-chart-history
run-chart history import trial-results/series.json --history-dir .run-chart-history
```

Imports validate JSON runs, non-owning observations, complete timelines, and series manifests before indexing them. Imported measurement files are copied and canonicalized; the input remains unchanged. Unknown execution fields are excluded by existing serializers. Series imports explicitly validate referenced attempt files against manifest evidence. Individual attempt names, measured/warmup phase, and grouping survive archiving and rebuild. A series manifest itself is not a comparable measurement.

Standalone IDs derive from the canonical capture's SHA-256 digest. Reimporting the same capture is idempotent. Series IDs derive from the canonical manifest; attempt IDs also include phase and index. These IDs remain recoverable when the CSV catalog is lost. Deleting an original input file does not break its archived copy. A timeline reimport must match the complete recording bytes; a different recording with the same retained-result footer is rejected without overwriting the archive.

History retains the samples available in each capture. JSON containing only a retained tail cannot recover earlier observations. To retain a full recording, use `run --timeline FILE --history-dir DIR`, or explicitly import a complete timeline. Raw child logs are never copied into history.

#### History queries and exports

```sh
run-chart history list --history-dir .run-chart-history --format json
run-chart history list --history-dir .run-chart-history --label build \
  --since 2026-09-01 --sort maxObservedRssBytes --limit 20
run-chart history list --history-dir .run-chart-history --format csv \
  --columns id,startedAt,durationMs,averageCpuPercent,maxObservedRssBytes > history.csv
run-chart history show CAPTURE_ID --history-dir .run-chart-history --summary
run-chart history show CAPTURE_ID --history-dir .run-chart-history --timeline --format csv
run-chart history compare BASELINE_ID CANDIDATE_ID --history-dir .run-chart-history
```

Replace the uppercase IDs with complete identifiers from `history list`. `show` and `compare` verify archived capture bytes and use existing report/comparison logic. `show --timeline` requires an associated complete recording. Comparison accepts the same quality-aware `--check`, threshold, and output options as ordinary `compare`.

| List option                       | Meaning                                                                                        |
| --------------------------------- | ---------------------------------------------------------------------------------------------- |
| `--label TEXT`                    | Exact public label.                                                                            |
| `--kind run` or `observation`     | Artifact kind.                                                                                 |
| `--phase warmup` or `measured`    | Repeated-run phase.                                                                            |
| `--since DATE`, `--until DATE`    | Inclusive ISO date/timestamp bounds. A date means UTC midnight; timestamps require a timezone. |
| `--sort COLUMN`                   | `startedAt` (default), `durationMs`, `averageCpuPercent`, or `maxObservedRssBytes`.            |
| `--ascending`                     | Ascending order; default newest/largest first. Unavailable metrics always sort last.           |
| `--limit N`, `--offset N`         | Pagination after filtering/sorting; defaults 100 and 0, each bounded by 100000.                |
| `--format text`, `json`, or `csv` | Output format; default text.                                                                   |
| `--columns NAMES`                 | Unique comma-separated catalog fields in desired order; requires CSV output.                   |

The catalog stores raw milliseconds, bytes, and percentages without display rounding. Whole-run metrics come from validated summaries, including after sample eviction. Quality, coverage, outcome, platform/runtime context, series membership, and retained/dropped counts remain attached to each entry. `simple-csv-tools` handles encoding, parsing, selecting, filtering, and sorting; run-chart owns domain-specific metric definitions and validation.

CSV headers use `HistoryEntry` field names. Text cells contain JSON string literals, and nullable text uses JSON `null`; numbers and booleans use their exact scalar spellings, with empty cells for unavailable numeric/boolean values. This explicit codec preserves embedded CR, CRLF, quotes, Unicode, null, and numeric zero across rewrites with the dependency's current writer. `--format json` exposes ordinary typed objects. A projected CSV export uses the same lossless cells; it is a view, not an importable full catalog.

#### History files and recovery

```text
history/
  runs.csv
  runs.previous.csv                         # previous catalog after explicit rebuild
  artifacts/<capture-id>/result.json
  artifacts/<capture-id>/timeline.ndjson     # only when explicitly recorded/imported
  series/<series-id>/series.json
  series/<series-id>/run-0001.json
  series/<series-id>/warmup-0001.json
```

History directories must be private (`0700`) and must not be symlinks. New directories are created with that mode; files use `0600`. Existing permissive directories are rejected without changing their permissions. Canonical catalogs have an exact version-one header, strict typed fields, unique IDs, a maximum of 100000 entries, and a 64 MiB byte limit. Lists and sorts operate in memory within those limits. Timeline copies and validation stream their contents.

Cooperating writers use an exclusive `.history.lock` for catalog updates, re-read the latest catalog under that lock, then write/sync a same-directory temporary file and atomically replace the catalog. Lock acquisition waits up to two seconds. A catalog failure leaves already published captures available for recovery. History failure changes a successful workload's status to `1`, preserving an existing nonzero workload, timeout, or signal status.

```sh
run-chart history rebuild --history-dir .run-chart-history
```

Rebuild validates original captures, regenerates their current projections, and rewrites the derived CSV while preserving IDs. It also indexes complete captures orphaned by interrupted catalog publication. The previous catalog bytes are saved as private `runs.previous.csv`; originals remain unchanged. Malformed catalogs never silently become empty history. Corrupt or missing original evidence cannot be recreated by rebuilding. Rebuild holds the writer lock while scanning; run it when other writers can wait or retry.

After a crashed writer, `.history.lock` may remain. Verify no history writer is running before manually removing that lock; the app never steals a lock based only on its age. Partial staging directories are not indexed. The durability boundary covers cooperating processes on supported local filesystems, not distributed or network-filesystem transactions.

The initial catalog schema is version one. Existing saved-result schemas are imported through their validators; unknown future catalog schemas are rejected. Rebuild is the supported way to refresh derived data from original captures as projections evolve. Editing raw measurements, arbitrary code execution, metadata CRUD, and deleting captures are not history commands.

### Saved reports and exports

```sh
run-chart show build.json
run-chart show build.json --summary
run-chart show build.json --compact --no-color
run-chart show build.json --width 100
run-chart show build.json --format json > normalized.json
run-chart show build.json --format csv > samples.csv
```

`show` requires one file; `--format` accepts `text` (default), `json`, or `csv`. Only text accepts `--summary`, `--compact`, `--width`, and `--no-color`; JSON and CSV reject all four. Help and version work with every format.

| Artifact          | Text                                     | JSON                                  | CSV                                       |
| ----------------- | ---------------------------------------- | ------------------------------------- | ----------------------------------------- |
| Run JSON          | Retained charts and whole-run summary    | Validated `RunResult`                 | Retained samples                          |
| Observation JSON  | Retained charts and observation summary  | Validated `ObservationResult`         | Retained samples                          |
| Complete timeline | Full-history charts and original summary | Final bounded `RunResult` from footer | Every recorded sample                     |
| Series manifest   | Descriptive attempt statistics           | Validated `SeriesResult`              | Unsupported; select an individual attempt |

Input must be a regular UTF-8 file. Ordinary run, observation, and series JSON are limited to 64 MiB; timelines have bounded record sizes and can be larger. Directories, pipes, and devices are rejected.

There is no stdin mode: `show -` reads a file named `-`. Write dash-prefixed filenames as `./-filename.json`; offline commands reject a workload separator.

Validation precedes output; invalid JSON, unsupported schema versions, and contradictory summaries produce neither partial reports nor retention warnings. JSON exports discard unknown fields; older version-one runs remain readable with absent optional metrics left absent. Manifest filenames are inert references; `show` does not open or execute their contents.

CSV has a header and one row per exported observation, in this order:

| Column                   | Value                                   |
| ------------------------ | --------------------------------------- |
| `elapsed_ms`             | Observation time since collection start |
| `interval_ms`            | Time since the previous observation     |
| `cpu_percent`            | Observed total CPU percentage           |
| `user_cpu_percent`       | Observed user CPU percentage            |
| `system_cpu_percent`     | Observed system CPU percentage          |
| `rss_bytes`              | Observed summed RSS in bytes            |
| `process_count`          | Observed process count                  |
| `collection_duration_ms` | Snapshot collection duration            |
| `scheduling_delay_ms`    | Delay from scheduled observation time   |
| `cpu_quality`            | `complete`, `partial`, or `unavailable` |
| `cpu_breakdown_quality`  | Quality of the user/system pair         |
| `rss_quality`            | RSS quality                             |

Unavailable numeric cells are empty; measured zero remains `0`. CSV omits labels, contributor lists, and whole-run summaries. For ordinary run/observation JSON, stderr reports how many earlier samples were dropped; complete timeline CSV contains those earlier samples.

Shell redirection controls export permissions and overwrites; it lacks `--output`'s private, no-overwrite creation. Never redirect `show` onto its input: the shell can truncate it before the CLI reads it. Write exports to a different destination.

#### CSV example

The memory demo's CSV starts with this header and three observations. These are raw macOS arm64 measurements, including their floating-point precision.

```csv
elapsed_ms,interval_ms,cpu_percent,user_cpu_percent,system_cpu_percent,rss_bytes,process_count,collection_duration_ms,scheduling_delay_ms,cpu_quality,cpu_breakdown_quality,rss_quality
0.6222920000000016,,,,,32768,1,16.978291,0.6222920000000016,unavailable,unavailable,complete
100.85770799999999,100.23541599999999,9.976513690530302,9.976513690530302,0,38846464,1,20.638000000000005,0.23541599999998652,complete,complete,complete
201.68374999999997,100.82604199999999,0,0,0,38846464,1,24.341542000000004,0.826042000000001,complete,complete,complete
```

The first CPU cells are empty because no earlier baseline exists. The third observation records zero CPU; empty cells and zero have different meanings.

Use `summary` from saved JSON for whole-run statistics. CSV from ordinary run/observation JSON contains retained observations only; complete timeline CSV includes the full recorded history.

### Compare saved runs

```sh
run-chart compare baseline.json candidate.json
run-chart compare baseline.json candidate.json --format json > comparison.json
run-chart compare baseline.json candidate.json --format markdown > comparison.md
run-chart compare baseline.json candidate.json --check \
  --max-duration-increase-ms 200 --max-duration-increase-percent 5 \
  --max-rss-increase-bytes 16777216 --min-coverage 0.9
```

`compare` requires two run/observation artifacts or complete timelines. It validates both before output and never reruns commands. `--format` accepts `text` (default), `json`, or `markdown`; chart presentation options do not apply. Series manifests are not comparable.

The table compares duration, observed CPU time, average and maximum CPU, average and maximum summed RSS, and maximum process count. `delta` is candidate minus baseline. `changePercent` is relative to baseline and is `null` when the baseline is zero or a value is unavailable. JSON preserves full-precision values in original units; text and Markdown round only their presentation. Markdown escapes public labels.

Each side includes outcome, metric quality, coverage, and history. Differences in platform, architecture, backend, tool/Node version, sampling interval, and termination can make a check inconclusive. Different history limits and tail eviction alone do not invalidate whole-run summaries. Compatibility metadata cannot establish that the machines, inputs, load, or workload semantics were equivalent; callers must control those conditions.

Without `--check`, any valid comparison returns `0`, including stored command failures or resource increases. Checks are opt-in and require at least one explicit threshold. Supplying a threshold or `--min-coverage` without `--check` is an argument error.

| Metric                      | Absolute increase option     | Percentage increase option        | API threshold key     |
| --------------------------- | ---------------------------- | --------------------------------- | --------------------- |
| Duration                    | `--max-duration-increase-ms` | `--max-duration-increase-percent` | `durationMs`          |
| Observed CPU time           | `--max-cpu-increase-ms`      | `--max-cpu-increase-percent`      | `observedCpuMs`       |
| Maximum observed summed RSS | `--max-rss-increase-bytes`   | `--max-rss-increase-percent`      | `maxObservedRssBytes` |

Thresholds are nonnegative finite decimal values no greater than `Number.MAX_SAFE_INTEGER`; absolute RSS bytes must be a safe integer. CLI exponent notation and negative values are rejected. `--min-coverage` is a ratio from `0` to `1`, default `0.9`; `5` in a percentage threshold means five percent.

A regression must be strictly greater than the threshold: equality passes. When both absolute and percentage limits exist for one metric, the increase must exceed both. With a zero baseline, a percentage-only threshold is inconclusive; an accompanying absolute limit is evaluated alone.

Checks require uninterrupted successful runs, compatible metadata, an available requested metric, complete metric quality, and sufficient coverage. CPU uses CPU interval coverage; peak RSS uses RSS interval coverage from `rssAverage`. Missing historical RSS coverage is not reconstructed. Duration needs a successful complete command outcome and does not depend on CPU/RSS availability. Unrequested metrics, including partial ones, do not invalidate an otherwise eligible requested metric.

| Comparison outcome                                           | Status |
| ------------------------------------------------------------ | ------ |
| Descriptive comparison or all requested checks pass          | `0`    |
| At least one regression and no inconclusive requested metric | `3`    |
| At least one requested metric cannot be judged reliably      | `4`    |
| Operational/invalid-artifact error                           | `1`    |
| Invalid options or unsupported artifact operation            | `2`    |

Inconclusive takes precedence over regression in the combined status; per-metric outcomes explain both. CPU/RSS checks for observations require completed equal requested windows; observation duration checks and mixed run/observation checks are inconclusive. Checks evaluate explicit budgets, not statistical significance.

#### Self-contained comparison

These workloads retain different amounts of memory for 800 ms. Run them in the same shell to create and compare two results.

```sh
comparison_dir=$(mktemp -d)
for size_mib in 16 64; do
  run-chart --interval 100 --quiet-child --summary \
    --label "${size_mib} MiB workload" --output "$comparison_dir/${size_mib}.json" \
    -- node -e '
      const allocation = Buffer.alloc(Number(process.argv[1]) * 1024 * 1024, 1);
      setTimeout(() => console.log(allocation.length), 800);
    ' "$size_mib"
done
run-chart compare "$comparison_dir/16.json" "$comparison_dir/64.json"
printf 'Comparison artifacts: %s\n' "$comparison_dir"
```

The comparison report below was captured on macOS arm64 with Node 22.17.0.

```text
run-chart comparison
Baseline: 16 MiB workload
Result: exit 0
CPU quality: complete; RSS quality: complete
CPU coverage: 0.805 s / 0.837 s (96.2%)
User/system quality: complete; coverage: 0.805 s / 0.837 s (96.2%)
RSS average quality: complete; coverage: 0.805 s / 0.837 s (96.2%)
History: 9 retained / 9 collected; 0 dropped

Candidate: 64 MiB workload
Result: exit 0
CPU quality: complete; RSS quality: complete
CPU coverage: 0.804 s / 0.840 s (95.7%)
User/system quality: complete; coverage: 0.804 s / 0.840 s (95.7%)
RSS average quality: complete; coverage: 0.804 s / 0.840 s (95.7%)
History: 9 retained / 9 collected; 0 dropped

Metric                 Baseline  Candidate    Delta   Change
Duration (s)              0.837      0.840   +0.003    +0.4%
Observed CPU time (s)     0.010      0.020   +0.010  +100.0%
Average CPU (%)             1.2        2.5     +1.2  +100.3%
Max CPU (%)                 9.9       19.8     +9.9  +100.2%
Average sum RSS (MiB)    49.775     95.386  +45.612   +91.6%
Max sum RSS (MiB)        53.109    101.781  +48.672   +91.6%
Max processes                 1          1        0     0.0%

Delta uses each row's units; Change is relative to baseline.
Descriptive comparison only; no statistical significance is implied.
100% CPU = one logical CPU. Summed RSS may count shared pages more than once.
```

The candidate's maximum summed RSS rose by 48.672 MiB, or 91.6%. Deltas use unrounded values, so displayed columns may not subtract exactly.

Node and shared pages contribute to RSS beyond the requested allocation. These single runs demonstrate comparison output, not repeatable timing or CPU differences.

### Check prerequisites

```sh
run-chart doctor
```

`doctor` checks Node.js 22.18.0+, platform support, and backend preflight. Linux needs accessible `/proc` and `/usr/bin/getconf`; macOS uses `/bin/ps`.

Windows collection is unsupported. Successful reports list runtime, architecture, backend, and capabilities; status is `0` on success, `1` on failure.

It runs no workload and collects no full process table. Passing preflight does not guarantee that every process will be readable later.

#### Example prerequisite report

Before history support raised the Node minimum to 22.18.0, the macOS arm64 host used for these examples returned:

```text
run-chart 0.1.0 · doctor
Runtime: Node 22.17.0
Platform: darwin arm64
Backend: darwin-ps — ready
Capabilities: observed CPU, user/system CPU, summed RSS, process count.
Saved reports: text, JSON, CSV and descriptive comparison.
Preflight passed. Individual workload readings can still be partial or unavailable.
```

On Linux, a successful report names the `linux-proc` backend. Run `doctor` in the same environment that will launch your workload.

### Streams, interruption, and exit status

By default, `run` and `repeat` inherit child stdin, stdout, and stderr without buffering. `run` can redirect each output stream with an explicit child-log option. Reports and diagnostics use stderr, leaving stdout pipelines with workload output.

Child stderr shares the report stream unless redirected separately. `--quiet-child` preserves stdin and silences output streams without an explicit log destination.

Successful `show`, `compare`, `doctor`, help, and version output uses stdout; failures use stderr. Report color follows its own stream; `--no-color`, a defined `NO_COLOR`, and `TERM=dumb` disable it.

Redirected reports omit ANSI colors by default. Final reports do not clear the screen or move the cursor; terminal `--live` replaces and clears only its current status line.

| Outcome                                                          | CLI status                                     |
| ---------------------------------------------------------------- | ---------------------------------------------- |
| Child exits normally                                             | The child's code, including nonzero codes      |
| Invalid CLI arguments                                            | `2`                                            |
| Program or requested workload directory not found                | `127`                                          |
| Program cannot be executed                                       | `126`                                          |
| Other tool failure                                               | `1`                                            |
| Child exits naturally because of a known signal                  | `128 + signal number`                          |
| SIGINT initiates controlled interruption                         | `130`, including escalation                    |
| SIGTERM initiates controlled interruption                        | `143`, including escalation                    |
| Timeout initiates controlled interruption                        | `124`, including escalation                    |
| A descriptive saved-result command completes                     | `0`, regardless of the saved command's outcome |
| An explicit comparison check finds a regression                  | `3`                                            |
| An explicit comparison check has inconclusive requested evidence | `4`                                            |
| Attach reaches its window or observes target exit                | `0`; no target exit status is inferred         |
| Attach cannot identify the target or sees its identity change    | `1`                                            |

File-write or report failures change success to `1`, preserving existing nonzero child, interrupt, or timeout statuses. Missing measurements add warnings without changing status.

A workload can itself return `124`, `126`, or `127`. Check termination metadata and diagnostics when the cause matters.

Timeout starts at spawn and excludes preflight, reporting, and file writing. Total CLI wall time can exceed it.

At the deadline, the monitor requests SIGTERM for the controlled process group. It escalates to SIGKILL after a two-second grace period when group ownership permits.

An earlier external SIGINT/SIGTERM keeps its status; an earlier timeout keeps `124`. Another interruption can accelerate cleanup without changing the first shutdown reason.

Sampling stops at leader exit; controlled interrupt cleanup can continue for surviving group members. Natural leader exit does not automatically clean up remaining children.

Requested shutdown and actual leader exit are stored separately.

Requested JSON is saved before the final report. After measurement and controlled cleanup, normal SIGINT/SIGTERM handling resumes; interrupting a blocked output pipe may truncate the report.

Inherited descriptors support piped stdin, but provide neither a PTY nor full interactive job control.

## Recipes

Replace example commands and files with your project's equivalents. Every `--output` destination must be new.

### Measure a build in another directory

```sh
mkdir -p results
run-chart --cwd ./project --label 'project build' --output results/build.json -- npm run build
```

The workload runs in `./project`; `results/build.json` is relative to the directory where you invoked `run-chart`.

### Keep machine-readable child stdout clean

```sh
run-chart --output transform-run.json -- node transform.mjs < input.json > output.json
```

The child reads `input.json` unchanged and writes stdout to `output.json`; the report stays on stderr. Append `2> transform-report.log` to save stderr, including child diagnostics.

### Separate child logs from the report

```sh
run-chart --output build-run.json --child-stdout build.stdout.log \
  --child-stderr build.stderr.log -- npm run build 2> build.report.txt
```

The CLI creates private child logs before spawn and passes them directly to the workload. The shell redirects only the final report stream to `build.report.txt`; that report file follows shell permissions and overwrite behavior.

### Measure an entire shell pipeline

```sh
run-chart -- bash -o pipefail -c 'node produce.mjs | node consume.mjs'
```

The shell is the measured leader; its observed descendants form the workload. `pipefail` lets pipeline failures affect Bash's status.

`run-chart -- node produce.mjs | node consume.mjs` monitors only the producer; the invoking shell owns the second process.

### Keep reports readable in logs

```sh
run-chart --summary --quiet-child --no-color --output tests.json -- npm test
run-chart show tests.json --width 100 --no-color
```

The first command prints statistics; the second renders full-width charts from saved observations. Use `--compact` for sparklines.

### Bound a workload and capture its status

```sh
run-chart --timeout 30000 --summary --output timed-run.json -- npm test
run_status=$?
printf 'run-chart status: %s\n' "$run_status"
```

Capture `$?` immediately; end wrapper scripts with `exit "$run_status"` to propagate status. Nonzero child exits and controlled timeouts can still produce artifacts; failures before a usable result cannot.

Missing measurements do not mean zero.

### Compare before and after a change

```sh
run-chart --label baseline --output baseline.json -- npm run build
# Make the change you want to measure.
run-chart --label candidate --output candidate.json -- npm run build
run-chart compare baseline.json candidate.json
run-chart show candidate.json --format csv > candidate-samples.csv
```

Keep workload, input, machine, and sampling settings comparable; inspect coverage, quality, termination, and dropped-history warnings alongside differences. Comparisons do not repeat trials, control warmup, or select a statistical winner.

## Troubleshooting

| Symptom or diagnostic                                             | Meaning and next step                                                                                                                                                                                    |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ERR_RUN_CHART_INVALID_ARGUMENT`                                  | Check `run-chart <command> --help`, integer ranges, and the workload's `--` boundary. Do not combine `--summary` with `--compact`, or presentation options with JSON/CSV.                                |
| `ERR_RUN_CHART_NOT_FOUND` / status `127`                          | Check the executable and `--cwd`; either missing path produces this error.                                                                                                                               |
| `ERR_RUN_CHART_NOT_EXECUTABLE` / status `126`                     | Check executable permissions and confirm the path names a program.                                                                                                                                       |
| `ERR_RUN_CHART_UNSUPPORTED_PLATFORM` or `ERR_RUN_CHART_PREFLIGHT` | Run `doctor`; collection needs Linux/macOS prerequisites and Node.js 22.18.0+. Saved-result rendering needs no sampling backend.                                                                         |
| `ERR_RUN_CHART_FILE_EXISTS`                                       | Choose new result, timeline, partial, log, or series paths; existing files and symlinks are preserved.                                                                                                   |
| `ERR_RUN_CHART_IO` while writing                                  | Check parent permissions, disk space, and hard-link support. Known destination failures stop before spawn; late failures preserve a prior nonzero workload status. A failed timeline retains `.partial`. |
| `ERR_RUN_CHART_IO` while reading                                  | Check the input path and permissions. `show` and `compare` require regular files, not directories, FIFOs, or stdin.                                                                                      |
| `ERR_RUN_CHART_INVALID_RESULT` or `ERR_RUN_CHART_SCHEMA_VERSION`  | Use compatible UTF-8 JSON; validation rejects impossible values and summaries. Keep missing values unknown, and redirect exports to a new path.                                                          |
| `ERR_RUN_CHART_FILE_TOO_LARGE`                                    | Ordinary JSON exceeds 64 MiB or a timeline record exceeds its bound. Lower JSON retention or use a complete timeline. Editing summaries or removing rows can invalidate evidence.                        |
| CPU or RSS is `unavailable`                                       | Brief runs or inaccessible readings can leave metrics unavailable; CPU needs comparable consecutive observations. A shorter allowed interval may help, but cannot guarantee capture of brief work.       |
| `PARTIAL_TREE`, `TARGET_NOT_VISIBLE`, or `SNAPSHOT_FAILED`        | Some observations were missing or failed; check permissions, process visibility, and coverage. `doctor` checks prerequisites, not complete workload visibility.                                          |
| `CHILDREN_MAY_REMAIN`                                             | The leader exited naturally after descendants were observed; sampling stopped. Use your workload's process-management mechanism to stop descendants if needed.                                           |
| `GROUP_UNVERIFIED`, `GROUP_IDENTITY_CHANGED`, or `SIGNAL_FAILED`  | Ownership or signaling is unconfirmed; processes may remain. Inspect your workload's processes; timeouts cannot guarantee that escaped or unverifiable descendants were killed.                          |
| CSV has fewer rows than expected                                  | Ordinary JSON exports only retained samples. Check history counters; use `--timeline` during the next run and export that complete file for every sample.                                                |
| A report is compact without `--compact`                           | Effective width is below 48 columns. Increase `--width` for full charts, or use `--summary` to omit them.                                                                                                |
| No colors appear                                                  | Check redirection, `NO_COLOR`, `TERM=dumb`, and `--no-color`. Color follows the stream receiving the report.                                                                                             |
| The workload needs interactive terminal control                   | The monitor inherits stdin/stdout/stderr but provides no PTY or full job-control shell.                                                                                                                  |
| The CLI waits after the workload finishes                         | Cleanup or output backpressure may be pending; requested JSON precedes the report. After cleanup, SIGINT/SIGTERM can interrupt blocked reporting.                                                        |

A comparison status `4` means requested evidence is inconclusive, not a confirmed regression. Read the per-metric reason, check successful outcomes and environment compatibility, and inspect coverage. Lowering minimum coverage does not make missing or partial-quality metrics complete.

If timeline recording reports overflow, use the retained `.partial` for diagnosis and choose a faster destination for the next run; the current workload continues. If `--live` shows no progress, check whether stderr is a terminal and `TERM` is not `dumb`. An attach failure or interruption never grants the monitor permission to kill the target.

Backend diagnostics distinguish access denial, unavailable helpers, timeouts, and malformed responses. Run `doctor` in the same permission/sandbox environment as the workload; a host-level prerequisite check cannot establish access inside another sandbox.

Tool errors use `run-chart: ERR_RUN_CHART_...: message` on stderr. Measurement warnings are separate and may include occurrence counts.

Check exit status too: a closed diagnostic stream can hide error messages.

## JavaScript and TypeScript API

Use ESM or CommonJS with matching TypeScript declarations. Import the package root. Backends, dependency-injection seams, ordinary JSON file helpers, and raw sample CSV serializers are internal; the APIs below are public.

| Function                                                                       | Contract                                                                                                        |
| ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `runCommand(command, options?)`                                                | Returns `Promise<RunResult>` after a direct command and controlled cleanup.                                     |
| `observeCommand(command, options?)`                                            | Returns `{ samples: AsyncIterable<LiveSample>, result: Promise<RunResult> }`.                                   |
| `observeProcess(target, options?)`                                             | Returns `{ samples: AsyncIterable<LiveSample>, result: Promise<ObservationResult> }` without owning the target. |
| `repeatCommand(command, options)`                                              | Returns `Promise<RepeatOutcome>` and saves individual results plus a series manifest.                           |
| `compareResults(baseline, candidate, options?)`                                | Validates runs/observations and returns a full-precision `ComparisonResult`.                                    |
| `renderComparisonResult(result, format?)`                                      | Returns text, JSON, or Markdown; format defaults to `text`.                                                     |
| `renderReport(result, options?)` / `renderObservationReport(result, options?)` | Return terminal report text for their corresponding result.                                                     |
| `renderSeries(result, options?)`                                               | Validates and renders descriptive series statistics; options accept `width` only.                               |
| `parseResult(json)` / `serializeResult(result)`                                | Validate and exchange a `RunResult`.                                                                            |
| `parseObservationResult(json)` / `serializeObservationResult(result)`          | Validate and exchange an `ObservationResult`.                                                                   |
| `parseSeries(json)` / `serializeSeries(result)`                                | Validate and exchange a `SeriesResult` without opening referenced filenames.                                    |
| `prepareTimeline(path, options?)`                                              | Reserve a private partial file and return a bounded `TimelineWriter`.                                           |
| `validateTimeline(path)`                                                       | Validate the complete timeline and return its original final `RunResult`.                                       |
| `iterateTimelineSamples(path)` / `iterateTimelineCsv(path)`                    | Validate before yielding samples or CSV chunks, then replay with bounded memory.                                |
| `saveHistoryResult(directory, result, options?)`                               | Archive a run or observation, optionally with a complete timeline, and return its `HistoryEntry`.               |
| `saveHistorySeries(directory, series, sourceDirectory)`                        | Archive validated referenced attempts and return their history entries.                                         |
| `importHistoryArtifact(directory, file)`                                       | Import a saved capture, complete timeline, or series; return its entries.                                       |
| `listHistory(directory, options?)`                                             | Filter, sort, and paginate the transformed catalog.                                                             |
| `readHistoryResult(directory, id)`                                             | Return verified original run or observation evidence.                                                           |
| `rebuildHistory(directory)`                                                    | Recreate catalog projections from archived evidence, preserving a raw catalog backup.                           |
| `renderHistoryEntries(entries)` / `exportHistoryCsv(entries, columns?)`        | Render terminal text synchronously or return projected lossless CSV asynchronously.                             |
| `renderTimelineReport(path, options?)`                                         | Return full-history report text after validation.                                                               |

Collection requires Linux or macOS. Parsing, serialization, comparison, and rendering need no OS sampling backend. String serializers return two-space JSON with a trailing newline; renderers print nothing. Timeline, repeated-run, and history storage APIs intentionally perform file I/O.

Importing starts no processes, timers, signal listeners, or system reads. Public functions leave supplied commands, options, and results unchanged. Public object types are readonly TypeScript contracts; ordinary result objects are not frozen at runtime. Live delivery uses detached sample copies and a frozen outer envelope; consumer mutation cannot alter collection state.

### TypeScript: collect and inspect a run

Run this Node workload without a separate workload file:

```ts
import { runCommand, renderReport, type CommandSpec, type RunOptions } from '@gtktsc/run-chart';

const command: CommandSpec = {
  program: process.execPath,
  args: [
    '-e',
    'const data = Buffer.alloc(32 * 1024 * 1024, 1); setTimeout(() => console.log(data.length), 750);',
  ],
  cwd: process.cwd(),
  env: { NODE_ENV: 'production' },
};
const options: RunOptions = {
  intervalMs: 100,
  maxSamples: 20000,
  stdio: 'quiet',
  label: 'memory example',
  timeoutMs: 5000,
};

const result = await runCommand(command, options);
process.stdout.write(renderReport(result, { width: 80, summary: true, color: false }));

const observedCpuMs =
  result.summary.averageCpuPercent === null
    ? null
    : (result.summary.averageCpuPercent / 100) * result.summary.cpuCoveredMs;

console.log({
  observedCpuMs,
  maxRssBytes: result.summary.maxObservedRssBytes,
  averageRssBytes: result.summary.rssAverage?.bytes ?? null,
  termination: result.termination,
});
```

Nonzero exits, signal termination, and post-start timeouts or aborts return results rather than rejecting. Inspect `result.termination` separately from measurement quality.

Successful commands can have unavailable measurements; failed commands can produce useful measurements. The library never renders automatically, installs global signal handlers, assigns your exit code, or calls `process.exit()`.

### CommonJS

Use `require()` in a `.cjs` file. Await the run inside an async function:

```js
const { runCommand, renderReport, RunChartError } = require('@gtktsc/run-chart');

async function main() {
  const result = await runCommand(
    { program: process.execPath, args: ['-e', 'setTimeout(() => {}, 750)'] },
    { stdio: 'quiet', label: 'idle example' },
  );
  process.stdout.write(renderReport(result, { summary: true }));
}

main().catch((error) => {
  if (error instanceof RunChartError) {
    console.error(error.code, error.path ?? '', error.message);
  } else {
    console.error('Could not complete the operation.');
  }
  process.exitCode = 1;
});
```

### Command and run options

`CommandSpec` passes arguments literally. Choose a shell explicitly for expansion, pipelines, or redirects.

| Field     | Required/default            | Contract                                                                                                                                                         |
| --------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `program` | Required                    | Nonempty executable name or path without NUL.                                                                                                                    |
| `args`    | Required; `[]` is valid     | Readonly array of strings without NUL.                                                                                                                           |
| `cwd`     | Current working directory   | Nonempty directory path without NUL.                                                                                                                             |
| `env`     | Current process environment | Merges string overrides with `process.env`; `undefined` removes a child variable. Keys must be nonempty and exclude `=` and NUL; string values must exclude NUL. |

`program`, `args`, `cwd`, and `env` stay out of results. Only the public command label identifies the workload.

| `RunOptions` field | Default          | Contract                                                                                                                             |
| ------------------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `intervalMs`       | `250`            | Integer from `100` through `60000`. Requested start-to-start interval; actual intervals may be longer.                               |
| `maxSamples`       | `20000`          | Integer from `2` through `100000`. Bounds retained history without truncating whole-run statistics.                                  |
| `topProcesses`     | Omitted          | Integer from `1` through `100`; independent CPU/RSS contributor lists with a separate retained-detail budget.                        |
| `stdio`            | `'inherit'`      | `'inherit'` passes through stdin/stdout/stderr; `'quiet'` ignores stdout/stderr and preserves stdin. Results never capture output.   |
| `label`            | Program basename | Public, bounded description with terminal controls removed. An empty sanitized label becomes `command`.                              |
| `timeoutMs`        | Disabled         | Integer from `1` through `2147483647`, measured in milliseconds from command start. Excludes preflight, reporting, and file writing. |
| `signal`           | None             | `AbortSignal` for caller-controlled cancellation.                                                                                    |

A timeout requests SIGTERM for the controlled group. After a two-second grace period, the monitor attempts verified SIGKILL escalation.

The result records `termination.timedOut: true`, regardless of the leader's actual exit. Shutdown and cleanup can extend the promise beyond `timeoutMs`.

Pass an `AbortController` signal through `options.signal`. `controller.abort('SIGINT')` requests SIGINT; `controller.abort()` and all other reasons request SIGTERM.

An abort before spawning, including during preflight, rejects with `ERROR_CODES.ABORTED` without starting the workload. After spawning, cancellation returns observations after controlled cleanup.

The first timeout or abort reason wins. The library removes its AbortSignal listener when the run ends; callers handle application-level signal forwarding.

### Report options

| `ReportOptions` field | Default | Contract                                                                                               |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `width`               | `80`    | Integer from `20` through `240`. Widths below `48` use compact charts unless summary mode is selected. |
| `color`               | `false` | Enables ANSI chart colors only when `true`.                                                            |
| `compact`             | `false` | Shows CPU/RSS sparklines with the same statistics, quality, and warnings.                              |
| `summary`             | `false` | Shows statistics, coverage, quality, termination, and warnings without charts.                         |

Do not combine `summary: true` with `compact: true`. Choose presentation settings explicitly; API defaults do not detect terminals, `NO_COLOR`, or `TERM`.

Reports are deterministic for identical results and options. The chart dependency reads cached `process.stdout.columns`, but explicit dimensions keep it from affecting output; regression tests verify this.

`renderReport` validates presentation options, not the `RunResult` schema. Validate external JSON with `parseResult` before rendering.

Displayed labels and diagnostics have terminal controls removed.

### ESM: replay and normalize saved JSON

Load an existing result and write a normalized copy from a `.mjs` file:

```js
import { readFile, writeFile } from 'node:fs/promises';
import { parseResult, renderReport, serializeResult } from '@gtktsc/run-chart';

const result = parseResult(await readFile('run.json', 'utf8'));
process.stdout.write(renderReport(result, { compact: true, width: 80 }));

await writeFile('normalized.json', serializeResult(result), {
  flag: 'wx',
  mode: 0o600,
});
```

String APIs perform no file I/O; callers control read limits, permissions, and filesystem errors. Native `writeFile` errors are not converted to `RunChartError`.

Here, `wx` refuses existing destinations and `0600` requests owner-only POSIX permissions. This Node example does not use the CLI's atomic publication helper.

Both string APIs enforce a 64 MiB UTF-8 limit. `parseResult` rejects malformed JSON, unsupported versions, invalid fields, inconsistent history, and impossible summaries.

`serializeResult` validates the same schema and discards unknown fields without executing them. Neither API reconstructs missing samples or runs saved commands.

### Forward application signals and await cleanup

Save this as `cancel-run.mjs`, run it with Node, and press Ctrl+C after `workload ready`. The wrapper forwards SIGINT/SIGTERM, awaits controlled cleanup, and removes its listeners in `finally`.

```js
import { runCommand } from '@gtktsc/run-chart';

const controller = new AbortController();
const onSigint = () => controller.abort('SIGINT');
const onSigterm = () => controller.abort('SIGTERM');
process.on('SIGINT', onSigint);
process.on('SIGTERM', onSigterm);

try {
  const result = await runCommand(
    {
      program: process.execPath,
      args: ['-e', "console.log('workload ready'); setTimeout(() => {}, 1500);"],
    },
    { signal: controller.signal, intervalMs: 100, label: 'cancelable job' },
  );
  console.log(JSON.stringify(result.termination, null, 2));
  process.exitCode = result.termination.exitCode ?? 1;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  process.off('SIGINT', onSigint);
  process.off('SIGTERM', onSigterm);
  if (controller.signal.reason === 'SIGINT') process.exitCode = 130;
  else if (controller.signal.aborted) process.exitCode = 143;
}
```

Without interruption, the workload finishes after about 1.5 seconds. This wrapper returns `130` for forwarded SIGINT, `143` for SIGTERM, and `1` for other signal terminations.

Only `abort('SIGINT')` requests SIGINT; other abort reasons request SIGTERM. An `AbortController` fires once, so repeated signals through this adapter do not accelerate cleanup.

Pre-start cancellation rejects; post-start cancellation returns a result after cleanup. Use `process.exitCode` so the wrapper can finish; `process.exit()` would stop it immediately.

### Write application metrics as JSON

Use whole-run summaries for CI records, even when retained history is small. Keep unavailable values as `null`, and include quality, coverage, and termination alongside measurements.

```js
import { runCommand } from '@gtktsc/run-chart';

const result = await runCommand(
  {
    program: process.execPath,
    args: [
      '-e',
      'const end = performance.now() + 650; while (performance.now() < end) Math.sqrt(Math.random());',
    ],
  },
  { intervalMs: 100, maxSamples: 2, stdio: 'quiet', label: 'CI metrics' },
);

const { summary } = result;
const observedCpuMs =
  summary.averageCpuPercent === null
    ? null
    : (summary.averageCpuPercent / 100) * summary.cpuCoveredMs;

const metrics = {
  label: result.commandLabel,
  durationMs: result.durationMs,
  observedCpuMs,
  averageCpuPercent: summary.averageCpuPercent,
  cpuCoveredMs: summary.cpuCoveredMs,
  cpuCoverageRatio: summary.cpuCoverageRatio,
  cpuQuality: result.measurement.cpuQuality,
  cpuBreakdown: summary.cpuBreakdown ?? null,
  maxRssBytes: summary.maxObservedRssBytes,
  averageRssBytes: summary.rssAverage?.bytes ?? null,
  rssCoveredMs: summary.rssAverage?.coveredMs ?? null,
  rssQuality: result.measurement.rssQuality,
  rssAverageQuality: summary.rssAverage?.quality ?? null,
  collection: summary.collection ?? null,
  history: result.history,
  termination: { ...result.termination, timedOut: result.termination.timedOut ?? null },
  diagnostics: result.measurement.diagnostics,
};

process.stdout.write(JSON.stringify(metrics, null, 2) + '\n');
process.exitCode = result.termination.exitCode ?? 1;
```

Save this as `metrics.mjs`; run `node metrics.mjs > metrics.json` to collect machine-readable output. The quiet workload leaves stdout available for the JSON record.

`maxSamples: 2` limits retained samples; whole-run statistics still include earlier observations. Optional fields from older results become `null` in this projection, preserving recorded zeros.

`observedCpuMs` uses covered interval duration; total run duration would fill unobserved gaps.

This custom record is not a `RunResult`; `show` and `compare` cannot read it. Use `serializeResult(result)` to save a portable result instead.

### Override and remove child environment variables

Set child overrides in `command.env`; unspecified variables remain inherited. This example changes `NODE_ENV`, adds `RUN_CHART_STAGE`, and removes `NPM_TOKEN` without changing the parent's environment.

```js
import { runCommand } from '@gtktsc/run-chart';

const result = await runCommand(
  {
    program: process.execPath,
    args: [
      '-e',
      `
        console.log(JSON.stringify({
          nodeEnv: process.env.NODE_ENV,
          stage: process.env.RUN_CHART_STAGE,
          npmTokenPresent: Object.hasOwn(process.env, 'NPM_TOKEN'),
          hasPath: typeof process.env.PATH === 'string',
        }));
        setTimeout(() => {}, 350);
      `,
    ],
    env: {
      NODE_ENV: 'test',
      RUN_CHART_STAGE: 'preview',
      NPM_TOKEN: undefined,
    },
  },
  { intervalMs: 100, label: 'environment example' },
);

process.exitCode = result.termination.exitCode ?? 1;
```

The child prints `nodeEnv: "test"`, `stage: "preview"`, and `npmTokenPresent: false`; `hasPath` reflects the inherited `PATH`. Removing one credential does not clear the environment; explicitly remove other variables the workload must not receive.

### Receive live observations

```js
import { observeCommand, renderReport } from '@gtktsc/run-chart';

const controller = new AbortController();
const observation = observeCommand(
  { program: process.execPath, args: ['-e', 'setTimeout(() => {}, 1500)'] },
  { intervalMs: 100, stdio: 'quiet', topProcesses: 3, signal: controller.signal },
);

const consume = (async () => {
  for await (const { sequence, sample, skippedSinceLast } of observation.samples) {
    console.log({ sequence, skippedSinceLast, rssBytes: sample.observedRssBytes });
  }
})();
const [result] = await Promise.all([observation.result, consume]);
process.stdout.write(renderReport(result, { summary: true }));
```

There is one optional subscriber, one pending iterator read, and one latest-value slot. `sequence` begins at `1`; `skippedSinceLast` counts observations replaced before this consumer received them. Slow or absent consumers do not create an unbounded queue or change the complete summary. Delivery is never awaited by the collector.

Ending the loop or calling the iterator's `return()` detaches it without stopping the command. Use `options.signal` to cancel the owned command; always await `observation.result` for cleanup and errors. A failed run preparation rejects that promise and closes the sample stream. Multiple subscriptions or concurrent pending reads are rejected.

The bounded channel cannot prevent synchronous consumer code from blocking Node's shared event loop. Keep callbacks short or move expensive work to a worker. This is a latest-status interface, not a lossless event stream; skipped samples cannot be reconstructed from it.

### Observe an existing PID from the API

```js
import { observeProcess, serializeObservationResult } from '@gtktsc/run-chart';

const pid = Number(process.argv[2]);
const observation = observeProcess(
  { pid, durationMs: 5000 },
  { intervalMs: 100, maxSamples: 200, topProcesses: 3, label: 'service window' },
);
const result = await observation.result;
process.stdout.write(serializeObservationResult(result));
```

Save this as `observe-pid.mjs` and run `node observe-pid.mjs PID` with the actual target PID. `ObservationTarget` requires `pid` and `durationMs`. `ObservationOptions` contains `intervalMs`, `maxSamples`, `topProcesses`, `label`, and `signal`; it contains no command, child streams, timeout, or target-signaling controls.

`observeProcess` returns the same latest-only delivery shape as `observeCommand`, but its final result is an `ObservationResult`. Ignoring its sample iterator is supported. The monitor cannot attach to its own PID. Post-start abort resolves with `observation.reason: 'requested-stop'`; pre-start abort rejects with `ERROR_CODES.ABORTED`. Both cases leave the target untouched. Process disappearance records no target exit code.

### Evaluate a regression budget from the API

```js
import { readFile } from 'node:fs/promises';
import { compareResults, parseResult, renderComparisonResult } from '@gtktsc/run-chart';

const [baseline, candidate] = await Promise.all(
  ['baseline.json', 'candidate.json'].map(async (path) =>
    parseResult(await readFile(path, 'utf8')),
  ),
);
const comparison = compareResults(baseline, candidate, {
  check: true,
  minCoverage: 0.9,
  thresholds: {
    durationMs: { absolute: 200, percent: 5 },
    maxObservedRssBytes: { absolute: 16 * 1024 * 1024 },
  },
});
process.stdout.write(renderComparisonResult(comparison, 'markdown'));
process.exitCode = comparison.check.exitCode;
```

`ComparisonOptions.thresholds` accepts only `durationMs`, `observedCpuMs`, and `maxObservedRssBytes`; each budget has `absolute`, `percent`, or both. Units and evaluation match the [CLI comparison contract](#compare-saved-runs). Inspect `comparison.check.metrics` for per-metric outcomes and reasons; `comparison.metrics` retains unrounded descriptive values even when a check is inconclusive.

`ComparisonResult` has `kind: 'comparison'`, versioned metadata, two public contexts without retained sample arrays, numeric metrics, compatibility mismatches, and a check result. It is a comparison artifact, not a `RunResult`; do not pass comparison JSON to `parseResult` or `show`.

### Replay a complete timeline from the API

```js
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { validateTimeline, iterateTimelineCsv, renderTimelineReport } from '@gtktsc/run-chart';

const result = await validateTimeline('run.ndjson');
console.log({ collected: result.history.collected, retained: result.history.retained });
process.stdout.write(await renderTimelineReport('run.ndjson', { width: 100 }));
await pipeline(
  Readable.from(iterateTimelineCsv('run.ndjson')),
  createWriteStream('all-samples.csv', { flags: 'wx', mode: 0o600 }),
);
```

Create `run.ndjson` with `run --timeline` first. `iterateTimelineSamples(path)` yields validated `Sample` objects when CSV is not needed. Readers validate the whole timeline before the first yielded item and replay through the same open file; detected changes to the source are errors. Callers must still handle I/O failures during replay. The example's export is private and exclusive but is not atomically published; a failed destination write can leave an incomplete export.

`prepareTimeline(path, { maxQueuedBytes? })` is the writer boundary for a complete sample producer. The queue accepts `1`–`67108864` bytes, default `1048576`. Call synchronous `writer.add(sample, sequence)` for every sample in order starting at `1`, inspect `writer.error` during recording, and await `writer.finish(result)` with the matching original final `RunResult`. `finish` validates all evidence and publishes the final path. Await `writer.abort()` when no final result is available; incomplete evidence remains at `writer.partialPath` after samples were accepted.

The public latest-only `observeCommand().samples` iterator is not a lossless producer for this writer. Use CLI `--timeline` to record every collector sample; connecting a skipping live consumer to the writer can fail sequence or final-history validation. Writer errors never authorize pretending that missing samples were recorded.

### Repeat workloads from the API

```js
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repeatCommand, renderSeries } from '@gtktsc/run-chart';

const parent = await mkdtemp(join(tmpdir(), 'run-chart-series-'));
const outputDir = join(parent, 'trials');
const outcome = await repeatCommand(
  { program: process.execPath, args: ['-e', 'setTimeout(() => {}, 750)'] },
  {
    runs: 3,
    warmup: 1,
    outputDir,
    runOptions: { intervalMs: 100, stdio: 'quiet', label: 'idle series' },
  },
);
process.stdout.write(renderSeries(outcome.result));
console.log({ outputDir, manifestSaved: outcome.manifestSaved });
process.exitCode = outcome.cliExitCode;
```

`RepeatOptions` requires `runs` and a new `outputDir`; `warmup` defaults to zero and `runOptions` uses the ordinary owned-command controls. Counts, per-attempt timeouts, input sharing, fail-fast behavior, privacy, and statistics match [repeat CLI](#repeat-a-workload).

`RepeatOutcome.result` remains available in memory when final manifest publication fails. Check both `manifestSaved` and `cliExitCode`; successful individual files do not prove the manifest was saved. `manifestSaved` means publication succeeded; a later temporary-file cleanup failure can change the in-memory outcome and exit status without modifying the already-published manifest. Argument and directory preparation failures can reject before a series starts. A pre-aborted signal starts no workload. Once a series is underway, attempt or artifact failures stop further work and are described in its completion metadata.

The API installs no global signal handlers. Pass a signal in `runOptions.signal`, forward application signals when needed, and await the outcome before exiting so completed results and the final manifest can be written.

### History from the API

```js
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  runCommand,
  saveHistoryResult,
  listHistory,
  readHistoryResult,
  exportHistoryCsv,
  rebuildHistory,
} from '@gtktsc/run-chart';

const directory = await mkdtemp(join(tmpdir(), 'run-chart-history-'));
const result = await runCommand(
  { program: process.execPath, args: ['-e', 'setTimeout(() => {}, 750)'] },
  { intervalMs: 100, stdio: 'quiet', label: 'idle history' },
);
const saved = await saveHistoryResult(directory, result);
const entries = await listHistory(directory, {
  label: 'idle history',
  sortBy: 'maxObservedRssBytes',
  descending: true,
  limit: 20,
});
process.stdout.write(await exportHistoryCsv(entries, ['id', 'startedAt', 'maxObservedRssBytes']));
const original = await readHistoryResult(directory, saved.id);
console.log({ directory, durationMs: original.durationMs });
await rebuildHistory(directory);
```

History APIs are asynchronous except `renderHistoryEntries`. They load `simple-csv-tools` on demand, including when called from CommonJS. `runCommand` and the observation APIs do not save history implicitly; call `saveHistoryResult` after completion. Pass `{ timeline: completedTimelinePath }` as its third argument to retain a matching complete recording. For repeated runs, call `saveHistorySeries(directory, outcome.result, outputDir)` after `repeatCommand`, including when its final manifest failed but individual attempts were saved.

`HistoryEntry` contains flattened summary evidence, a stable ID, relative managed artifact paths, and a SHA-256 digest. `HistoryQueryOptions` uses the same filters and defaults as the CLI, with `sortBy` and `descending` properties. `HistorySaveOptions` accepts `timeline` only. Returned measurements retain their original public schema; history schema versions apply only to the derived catalog. No arbitrary transform callbacks or shell commands run while loading history.

### Exported types and constants

Type exports cover these boundaries:

- Core: `CommandSpec`, `RunOptions`, `ReportOptions`, `RunResult`, `RunSummary`, `Sample`, `MetricQuality`, `Diagnostic`, `ProcessDetail`, `MetricPeak`.
- Live/attach: `LiveSample`, `CommandObservation`, `ObservationTarget`, `ObservationOptions`, `ObservationResult`, `ObservationStopReason`, `ProcessObservation`.
- Comparison: `ComparisonOptions`, `ComparisonResult`, `ComparisonFormat`, `ComparisonMetric`, `ComparisonMetricCheck`, `RegressionThreshold`, `CheckedMetric`.
- Timeline: `TimelineOptions`, `TimelineWriter`.
- History: `HistoryEntry`, `HistoryQueryOptions`, `HistorySaveOptions`.
- Series: `RepeatOptions`, `RepeatOutcome`, `SeriesResult`, `SeriesAttempt`, `SeriesCompletion`, `SeriesMetricStatistics`.

Runtime constants are `DEFAULT_INTERVAL_MS` (`250`), `DEFAULT_MAX_SAMPLES` (`20000`), `DEFAULT_REPORT_WIDTH` (`80`), and `ERROR_CODES`. `RunChartError` is also exported at runtime.

## Saved result reference

JSON and the API share `RunResult` with `schemaVersion: 1`. Nullable measurements distinguish unavailable data from observed zero.

Durations use milliseconds, memory uses bytes, and `100%` CPU means one logical CPU. Numbers must be finite; counters are nonnegative integers.

| Top-level field                              | Meaning                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `schemaVersion`, `toolVersion`               | Schema and producing package version.                                                            |
| `commandLabel`                               | Public description; defaults to the executable basename.                                         |
| `platform`, `arch`, `nodeVersion`, `backend` | Producing runtime; backend is `linux-proc` or `darwin-ps`.                                       |
| `startedAt`                                  | UTC ISO wall-clock timestamp recorded after preflight.                                           |
| `durationMs`                                 | Monotonic time from immediately before spawn to leader exit, excluding later cleanup and output. |
| `termination`                                | Actual leader outcome and requested shutdown.                                                    |
| `measurement`                                | Requested interval/history limit, whole-run CPU/RSS quality, and diagnostics.                    |
| `samples`                                    | Retained observations ordered by elapsed time.                                                   |
| `summary`                                    | Statistics over all observations, including evicted history.                                     |
| `history`                                    | Collected/retained/dropped counts and retained time bounds.                                      |

### Termination and diagnostics

Exactly one of `termination.exitCode` and `termination.signal` is non-null. It records the leader's exit code from `0` through `255` or its actual terminating signal.

`interrupted` records a shutdown request; `requestedSignal` is `SIGINT`, `SIGTERM`, or `null`. `escalated` records a SIGKILL escalation that was sent.

Optional `timedOut` records a timeout as the first shutdown reason. A timeout requires `interrupted: true` and `requestedSignal: 'SIGTERM'`.

A process can handle SIGTERM and return `exitCode: 0`, `signal: null`, and `timedOut: true`. Do not infer the requested shutdown from the actual exit.

Older files omit `timedOut`. Absence means the field was not recorded, not that a timeout was impossible.

`measurement.intervalMs`, `measurement.maxSamples`, and optional `measurement.topProcesses` record settings. `measurement.cpuQuality` and `measurement.rssQuality` summarize all observations.

`measurement.diagnostics` holds at most 32 `{ code, message, count }` entries; new runs deduplicate by code. These describe collection or cleanup limitations without rejecting a completed run or including child logs.

### Retained samples

| `Sample` field             | Meaning                                                                                                                                        |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `elapsedMs`                | Snapshot start time relative to run start.                                                                                                     |
| `intervalMs`               | Time since the previous snapshot; `null` for initial/reset baselines. The first retained sample may have an interval after eviction.           |
| `observedCpuPercent`       | Sum of comparable own-process CPU deltas divided by the actual interval; `null` without a comparable interval.                                 |
| `observedRssBytes`         | Simultaneous sum of available process RSS, or `null`.                                                                                          |
| `observedProcessCount`     | Included process records; zero means none observed, not necessarily none remaining.                                                            |
| `collectionDurationMs`     | Time spent collecting this observation.                                                                                                        |
| `schedulingDelayMs`        | Delay from the expected snapshot start.                                                                                                        |
| `cpuQuality`, `rssQuality` | Sample metric quality.                                                                                                                         |
| `cpuBreakdown` (optional)  | `{ userPercent, systemPercent, quality }`; both percentages are available together or both are `null`.                                         |
| `processes` (optional)     | `{ cpu: ProcessDetail[], rss: ProcessDetail[] }`, independently ranked snapshot contributors; absent unless requested or after detail pruning. |

Total CPU and user/system CPU have independent availability and coverage. Both own component counters must be comparable for a process to contribute.

User plus system need not equal total CPU; macOS formats these counters independently. RSS observations use integer bytes; averages may be fractional.

### Whole-run summary

| `RunSummary` field        | Meaning                                                                                                                                                                      |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `averageCpuPercent`       | Time-weighted average over available CPU intervals, including partial intervals; `null` without covered time.                                                                |
| `maxCpuPercent`           | Maximum available interval CPU percentage, or `null`.                                                                                                                        |
| `cpuCoveredMs`            | Total time contributing to average CPU.                                                                                                                                      |
| `cpuCoverageRatio`        | `cpuCoveredMs / durationMs`; zero for zero-duration runs.                                                                                                                    |
| `cpuPartialIntervals`     | Count of intervals marked `partial`; unavailable intervals remain gaps.                                                                                                      |
| `maxObservedRssBytes`     | Maximum simultaneous summed RSS, or `null`; never summed individual peaks.                                                                                                   |
| `rssPartialSamples`       | Count of RSS observations marked `partial`.                                                                                                                                  |
| `maxObservedProcessCount` | Highest observed concurrent process count; zero without observations.                                                                                                        |
| `cpuBreakdown` (optional) | `{ userMs, systemMs, coveredMs, quality }`: accumulated component time and independent coverage. Both times are `null` when unavailable.                                     |
| `rssAverage` (optional)   | `{ bytes, coveredMs, quality }`: trapezoidal average between adjacent available RSS endpoints. Missing endpoints and unsampled tails are never filled.                       |
| `collection` (optional)   | `{ meanDurationMs, maxDurationMs, maxSchedulingDelayMs }`: completed snapshot timing, including failures, not total monitor overhead. All values are `null` without samples. |
| `peaks` (optional)        | `cpu` and `rss`, each a `MetricPeak` or `null`: earliest whole-run maxima with elapsed time, raw value, and optional contributors.                                           |

Compute observed CPU time as `averageCpuPercent / 100 * cpuCoveredMs`; preserve `null` when the average is unavailable. This value is not stored separately.

A single RSS observation can provide a maximum while `rssAverage.bytes` stays `null`, because an interval needs two endpoints.

`history.collected` counts completed samples; `retained` equals `samples.length`, and `dropped` equals `collected - retained`. `fromElapsedMs` and `toElapsedMs` match retained endpoints; both are `null` for empty history.

Optional `history.processDetailsDropped` counts sample contributor blocks removed to satisfy the independent 20,000-row detail budget. It does not count numeric history eviction and does not imply loss of whole-run peaks.

Use `summary` for whole-run statistics. Recomputing from `samples` loses earlier observations when `dropped > 0`.

### Null, quality, coverage, and compatibility

- `null` means unavailable; `0` means observed zero. An absent optional block was not supplied by the producer.
- `complete` covers the observed process set and comparable observations. It cannot guarantee discovery of every descendant or spike.
- `partial` marks missing or incomplete observations. Available partial values still contribute to summaries.
- `unavailable` means no usable observation or interval exists.
- Coverage measures observed time, not process discovery. A `complete` metric can have reduced coverage because the run's beginning or end was not sampled.

Version-one additions include `Sample.cpuBreakdown`, `RunSummary.cpuBreakdown`, `RunSummary.rssAverage`, `RunSummary.collection`, `RunSummary.peaks`, and `termination.timedOut`. Optional process detail adds `measurement.topProcesses`, `Sample.processes`, and `history.processDetailsDropped`. Earlier schema-one runs remain readable without these fields; new producers include the applicable additions.

Parsing and serialization preserve omissions and existing field meanings. Use optional access and display missing additions as unavailable; do not reconstruct them from retained history.

Unsupported schema versions are rejected.

Validation checks chronology, availability, quality, and history counts. Summaries must match complete history or satisfy provable bounds after eviction.

Coverage cannot extend beyond the last observation. CPU/RSS integrals must fit retained contributions, additional covered time, and declared maxima.

Component totals cannot grow without additional component coverage; collection means must fit known durations and maxima. Float comparisons tolerate rounding without treating positive extra intervals as zero.

### Observation and series artifacts

An `ObservationResult` retains run measurement, sample, summary, and history fields, but replaces owned-command termination with:

| Field                             | Meaning                                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `kind`                            | Always `observation`.                                                                               |
| `target.pid`                      | Requested existing process ID.                                                                      |
| `target.processId`                | Opaque PID/start identity, or `null` if no identity was established.                                |
| `observation.reason`              | `duration-elapsed`, `requested-stop`, `target-exited`, `identity-changed`, or `target-unavailable`. |
| `observation.requestedDurationMs` | Requested collection window, independent of actual elapsed duration.                                |
| `durationMs`                      | Monotonic observation duration after preflight; includes no invented target lifetime.               |

Observation JSON must not contain `termination`. Use `parseObservationResult` and `serializeObservationResult`; `parseResult` remains the run-specific contract.

A `SeriesResult` is a separate `schemaVersion: 1`, `kind: 'series'` manifest:

| Field                                      | Meaning                                                                                                                          |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `toolVersion`, `commandLabel`, `startedAt` | Producing version, public description, and series start timestamp.                                                               |
| `requested`                                | Measured run and warmup counts.                                                                                                  |
| `attempts`                                 | Executed attempt metadata in order: phase, phase-local index, saved filename, metrics, quality/coverage, and actual termination. |
| `completion`                               | Reason and status; optional bounded error when execution or saving fails.                                                        |
| `statisticsMinCoverage`                    | `0.9` for CPU/RSS eligibility.                                                                                                   |
| `statistics`                               | `durationMs`, `observedCpuMs`, and `maxObservedRssBytes` distributions with unit, count, excluded, min, median, and max.         |

Completion reasons are `completed`, `run-failed`, `timed-out`, `interrupted`, `run-error`, and `artifact-error`. `attempt.file: null` means that completed attempt could not be saved. There is no synthetic attempt result when a workload never produced a `RunResult`. Manifest filenames refer only to separate artifacts; parsing and rendering do not follow them.

`parseSeries` checks bounded counts, ordering, completion consistency, attempt metrics, and recomputed descriptive statistics. It cannot establish that referenced files still exist or that those files match a manifest; validate each artifact separately when that evidence matters.

## API errors

`RunChartError` extends `Error` with stable `code`, optional field/file `path`, and optional original `cause`. Check `code` for application logic; messages explain failures.

Construct it with `new RunChartError(code, message, options?)`, using an `ERROR_CODES` value. `options` may contain `path: string` and `cause: unknown`; consider whether system details in causes belong in your logs.

| `ERROR_CODES` key      | Exact code                           | Meaning                                                                |
| ---------------------- | ------------------------------------ | ---------------------------------------------------------------------- |
| `INVALID_ARGUMENT`     | `ERR_RUN_CHART_INVALID_ARGUMENT`     | Invalid command, run/report option, or CLI argument.                   |
| `UNSUPPORTED_PLATFORM` | `ERR_RUN_CHART_UNSUPPORTED_PLATFORM` | Collection requested outside Linux/macOS.                              |
| `PREFLIGHT`            | `ERR_RUN_CHART_PREFLIGHT`            | Backend requirements could not be verified before spawning.            |
| `SPAWN`                | `ERR_RUN_CHART_SPAWN`                | Command could not start for another reason.                            |
| `NOT_FOUND`            | `ERR_RUN_CHART_NOT_FOUND`            | Executable or working directory not found.                             |
| `NOT_EXECUTABLE`       | `ERR_RUN_CHART_NOT_EXECUTABLE`       | Execution denied, such as `EACCES` or `EPERM`.                         |
| `ABORTED`              | `ERR_RUN_CHART_ABORTED`              | Cancellation observed before command start.                            |
| `INVALID_RESULT`       | `ERR_RUN_CHART_INVALID_RESULT`       | Malformed JSON or violated schema/consistency checks.                  |
| `SCHEMA_VERSION`       | `ERR_RUN_CHART_SCHEMA_VERSION`       | Unsupported or missing schema version.                                 |
| `FILE_TOO_LARGE`       | `ERR_RUN_CHART_FILE_TOO_LARGE`       | JSON string or file exceeds 64 MiB.                                    |
| `FILE_EXISTS`          | `ERR_RUN_CHART_FILE_EXISTS`          | Artifact destination or series directory already exists.               |
| `IO`                   | `ERR_RUN_CHART_IO`                   | Artifact reading, writing, cleanup, or timeline queue overflow failed. |
| `REPORT`               | `ERR_RUN_CHART_REPORT`               | Exported reserved category; currently unused.                          |

`FILE_EXISTS` and `IO` also apply to public timeline and repeated-run file operations. Public string APIs do not open files. Ordinary nonzero exits and post-start timeouts return results; repeated-run outcomes report stopping and manifest-publication failures explicitly.

Returned measurement diagnostics are separate from thrown `RunChartError` instances.

## Measurement reference

**100% CPU means one logical CPU fully used.** Values can exceed 100% and are not divided by host cores or container quotas.

### CPU and coverage

CPU is `100 × sum(valid per-process CPU time deltas) / actual elapsed interval`. Each identity combines PID and start time.

A new process, reused PID, reset counter, or read gap starts a baseline without charging lifetime CPU to that interval. Parent child-time counters and duplicate thread rows are excluded.

The first CPU sample and intervals without comparable processes are `null`. A measured idle interval can be zero.

Average CPU weights available intervals by their duration, including partial intervals. Coverage measures their time and fraction of the leader's run; it does not guarantee discovery of every process.

Observed CPU time is average CPU multiplied by covered time, divided by 100. It estimates observed work, not exact total CPU time.

User/system CPU requires both own-process counters to be readable and comparable. A missing or reset component restarts the pair's baseline; total CPU is checked independently.

Component coverage and quality may differ from total CPU. macOS rounds counters independently, so user plus system need not equal total CPU.

### Resident memory

**Max observed sum RSS** is the largest simultaneous sum of process RSS samples. It is not summed individual peaks, unique memory, PSS, Node heap, or exact peak RAM.

Shared pages may be counted more than once. JSON stores bytes; reports use MiB/GiB.

Average RSS uses trapezoids between adjacent available observations, weighted by elapsed time. It never bridges missing endpoints or extends beyond observations.

Partial endpoints make the average partial; gaps reduce coverage. One observation can provide a maximum while the average remains unavailable.

### Quality, duration, and collection timing

Snapshots are non-atomic and may miss brief processes or spikes. Missing measurements are `null`, never synthetic zero.

CPU and RSS each carry `complete`, `partial`, or `unavailable` quality. “Complete” applies to the observed process set, not all work.

Duration uses a monotonic clock from immediately before spawn to leader exit. It excludes preflight, later cleanup, reporting, and file writing.

Snapshots never overlap and record collection duration and scheduling delay. Slow snapshots lengthen the actual CPU interval.

Collection statistics report mean/max snapshot duration and maximum scheduling delay, including failed snapshots that completed. They exclude other monitor work and do not measure total overhead.

### Worked metric examples

These synthetic examples illustrate the calculations and missing-data rules.

#### CPU with unequal intervals

This example observes two processes for 1000 ms. Both CPU counters reset at 600 ms, making that interval unavailable.

| Observation time (ms) | Interval (ms) | Observed CPU | Interpretation                             |
| --------------------- | ------------- | ------------ | ------------------------------------------ |
| 0                     | —             | `null`       | Initial baseline                           |
| 100                   | 100           | 100%         | Comparable counters                        |
| 400                   | 300           | 50%          | Comparable counters                        |
| 600                   | 200           | `null`       | Counter reset establishes a fresh baseline |
| 1000                  | 400           | 150%         | Comparable counters after the reset        |

| Calculation                                    | Arithmetic                                 | Result  |
| ---------------------------------------------- | ------------------------------------------ | ------- |
| CPU covered time                               | `100 + 300 + 400`                          | 800 ms  |
| CPU coverage                                   | `800 / 1000`                               | 80%     |
| Average CPU                                    | `(100 × 100 + 50 × 300 + 150 × 400) / 800` | 106.25% |
| Observed CPU time, derived from summary fields | `106.25 / 100 × 800`                       | 850 ms  |

The 150% interval represents 600 ms of CPU across 400 ms of wall time. CPU100 means one logical CPU, so concurrent work can exceed it.

The unavailable interval adds neither covered time nor estimated CPU time. Whole-run CPU quality is `partial`, even though the available intervals are complete.

#### RSS with missing observations

This separate example observes two processes and ends at 1200 ms. RSS values below use MiB; saved results store bytes.

| Observation time (ms) | Process A RSS (MiB) | Process B RSS (MiB) | Observed sum RSS (MiB) |
| --------------------- | ------------------- | ------------------- | ---------------------- |
| 0                     | 10                  | 20                  | 30                     |
| 100                   | 40                  | 10                  | 50                     |
| 400                   | `null`              | `null`              | `null`                 |
| 600                   | 20                  | 50                  | 70                     |
| 1000                  | 10                  | 20                  | 30                     |

| Covered interval (ms) | Interval length (ms) | Mean of endpoint RSS (MiB) | Area (MiB × ms) |
| --------------------- | -------------------- | -------------------------- | --------------- |
| 0–100                 | 100                  | `(30 + 50) / 2 = 40`       | 4000            |
| 600–1000              | 400                  | `(70 + 30) / 2 = 50`       | 20000           |
| Total                 | 500                  | —                          | 24000           |

Average observed sum RSS is `24000 / 500 = 48 MiB`, with `partial` quality and 500 ms coverage. The missing endpoint excludes both 100–400 ms and 400–600 ms.

Nothing is extrapolated over the final 1000–1200 ms before exit. An initial gap before the first observation would also remain uncovered.

Maximum observed sum RSS is 70 MiB. Adding the separate process peaks, `40 + 50 = 90 MiB`, would overstate the observed simultaneous maximum.

#### The same runs with history eviction

With `maxSamples: 2`, each example retains only the 600 ms and 1000 ms observations. History reports `collected: 5`, `retained: 2`, and `dropped: 3`.

CPU remains 106.25% over 800 ms; average RSS remains 48 MiB over 500 ms. Recomputing from those two rows would incorrectly give 150% CPU or 50 MiB RSS.

## Process lifecycle and platform limits

Spawned runs discover descendants and members of the workload's detached process group. Attach discovers the target and observed descendants without adopting or signaling that group. Observed identities remain tracked after reparenting or explicit read failures, within the tracking limit.

Unreadable identities contribute no sums or counts; recovered CPU starts a fresh baseline. Confirmed absence, zombies, and replacements are discarded; the monitor and backend helpers are excluded.

Each identity set holds at most 100,000 readable and unresolved entries, with readable observations taking priority. Diagnostics retain at most 32 categories.

Natural leader exit stops sampling without waiting for or killing surviving children. A conservative warning reflects the last completed observation.

Descendants that leave the session before discovery or escape the controlled group before interruption cannot be reliably controlled.

The CLI forwards SIGINT/SIGTERM to the private child group and attempts verified SIGKILL escalation after two seconds. Further interruptions can accelerate escalation, and cleanup continues after leader exit.

JSON records the requested signal separately from actual leader termination. A changed leader identity or observed ESRCH revokes authority; non-atomic POSIX checks cannot eliminate rapid group-ID reuse races.

Original group identities survive explicit read failures within the tracking limit. After leader exit, an unreadable leader requires a readable matching original member to authorize signaling.

Without that match, escalation is suppressed and `GROUP_UNVERIFIED` warns of possible survivors. Confirmed group absence stays quiet.

Inherited descriptors support piped stdin. Commands requiring a PTY or full terminal job control may behave differently.

- **Linux:** reads `/proc/PID/stat`, with clock ticks and page size from `/usr/bin/getconf`; neither value is assumed. Up to 32 concurrent reads tolerate unrelated permission failures, though `/proc` restrictions may limit discovery.
- **macOS:** runs one `/bin/ps` per snapshot for PID, PPID, PGID, start, total/user/system CPU, RSS, and state, using `LC_ALL=C` and `TZ=UTC`. CPU has 10 ms resolution and unlimited minutes; one-second start resolution can hide same-second PID reuse.
- **Windows:** rejects collection before spawn. Offline JSON parsing and report rendering need no OS backend.

macOS collection never requests process arguments or environment. Backend preflight failures stop execution before the command starts.

Failures after spawn degrade observations and add bounded diagnostics without terminating the workload. Helpers have a two-second timeout; cancellation waits for process closure.

## History, charts, and artifact privacy

The ring buffer retains the last `maxSamples` observations; full-run statistics update before eviction. Reports show the retained window and dropped count, and `show` preserves the saved summary.

Full reports chart CPU and RSS separately against numeric seconds. Min/max time bins preserve extrema and gaps when reducing data.

Compact sparklines use equal time windows and mark missing bins with `·`; the summary retains the whole-run maximum. Charts never append a zero at command exit.

`renderReport` produces identical text for identical results and options. It does not choose terminal settings.

`simple-ascii-chart@6.0.0` reads cached `process.stdout.columns` even with explicit dimensions, but regression tests confirm it does not affect reports. Version `5.4.0` lacks the required sparkline/null-gap API; this package neither patches the dependency nor mutates globals to hide that read.

See [Saved result reference](#saved-result-reference) for schema and compatibility rules.

Saved CPU/RSS integrals must fit retained evidence, additional covered time, and declared maxima; coverage cannot exceed the last observation. Component totals and collection means must also fit retained evidence, without reconstructing discarded samples or assuming unchanged averages.

`run --output` prepares an exclusive same-directory temporary file with mode `0600` before spawn, then writes, syncs, and publishes through an atomic no-overwrite hard link after completion. Attach uses the same JSON publication boundary. Existing files and symlinks are preserved; temporary reservations are cleaned up. Timeline and series artifact rules are described in their command sections.

Filesystems must support hard links; failure never falls back to overwrite. Shell redirection of `show` output follows the shell's permissions and overwrite rules.

Measurement artifacts exclude environment, cwd, hostname, raw argv, child logs, and foreign process tables. Opt-in contributor details expose PIDs, PPIDs, and opaque process identities; attach also records its target PID and identity. Child log files are separate artifacts containing unrestricted workload output. The default label is the program's basename; custom labels are public, so keep secrets out.

Displayed labels and diagnostics have terminal controls removed and length bounded. This does not guarantee automatic secret redaction.

## Runnable workloads

After building:

```sh
node dist/cli.js --interval 100 --compact -- node examples/cpu.mjs
node dist/cli.js --interval 100 --compact -- node examples/memory.mjs
node dist/cli.js --interval 100 --compact -- node examples/process-tree.mjs
```

The examples run bounded CPU work, retain 64 MiB of touched memory, and create a child and grandchild. `npm run examples` runs all three.

`node scripts/overhead.mjs` alternates bare and monitored runs of a fixed workload and prints raw timings. It sets no CI threshold or performance guarantee.

## OS sources and implementation notes

- [Node v22.0.0 child-process contract](https://github.com/nodejs/node/blob/v22.0.0/doc/api/child_process.md): direct spawn, inherited descriptors, detached groups/sessions, and `exit` versus `close`.
- [Node v22.0.0 util contract](https://github.com/nodejs/node/blob/v22.0.0/doc/api/util.md): strict `parseArgs` options after separating child argv.
- [Node process contract](https://nodejs.org/api/process.html): `exitCode` and signal conventions.
- [Linux proc PID stat](https://man7.org/linux/man-pages/man5/proc_pid_stat.5.html) and [kernel proc documentation](https://docs.kernel.org/filesystems/proc.html): own CPU ticks in fields 14/15, PPID 4, PGID 5, start 22, and RSS 24. Parsing starts after the last `comm` closing parenthesis; `getconf` supplies tick and page units.
- [Apple ps manual](https://github.com/apple-oss-distributions/adv_cmds/blob/main/ps/ps.1), [keywords](https://github.com/apple-oss-distributions/adv_cmds/blob/main/ps/keyword.c), and [formatter](https://github.com/apple-oss-distributions/adv_cmds/blob/main/ps/print.c): `time`/`utime`/`stime` use unlimited minutes, seconds, and hundredths; RSS uses KiB and `lstart` exposes seconds. Own-process counters round independently; collection excludes duplicate thread rows and tests distinguish native probes from synthetic long-duration fixtures.
- [Node v22.17.0 execFile implementation](https://github.com/nodejs/node/blob/v22.17.0/lib/child_process.js#L325): this version's AbortSignal path does not forward `killSignal` to the underlying spawn. Helpers explicitly send SIGKILL on abort and settle at `close`, verified with a TERM-resistant helper.
- [tsdown dependency handling](https://tsdown.dev/options/dependencies): the chart and CSV libraries stay external. Tarball checks inspect ESM/CJS imports and exercise installed dependencies.

## Architecture

```text
run / observeCommand → owned command lifecycle ─┐
attach / observeProcess → non-owning lifecycle ─┤
                                               ↓
                              serial snapshots + identity-aware metrics
                                               ↓
                      whole-run summary / retained samples / latest delivery
                                               ↓
                         RunResult or ObservationResult / optional timeline

repeat → sequential owned runs → individual results + compact SeriesResult
show → validate saved artifact → text / JSON / sample CSV
compare → validated run/observation summaries → text / JSON / Markdown / check
history → private original captures → validated projections → CSV catalog / queries
```

| Boundary                                                     | Responsibility                                                                                            |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `src/index.ts`                                               | Public API, types, defaults, and errors; imports start no collection.                                     |
| `src/cli.ts` and `src/cli/`                                  | Parsing, signal listeners, terminal policy, artifact preflight, status, and offline commands.             |
| `src/services/command/`                                      | Spawn, leader timing, timeouts, interrupts, and verified owned shutdown.                                  |
| `src/services/observation/`                                  | Latest-only channels and a separate existing-process lifecycle without target-signaling capabilities.     |
| `src/services/sampling/`                                     | OS observations, helper cleanup, bounded identities, scheduling, metrics, contributor lists, and history. |
| `src/services/comparison/`                                   | Full-precision metric model, compatibility, and explicit quality-aware budgets.                           |
| `src/services/history/`                                      | Private archives, typed CSV transforms, bounded queries, atomic catalog updates, and rebuild.             |
| `src/services/timeline/`                                     | Bounded recording, complete-stream validation, full-history replay, and bins.                             |
| `src/services/series/`                                       | Sequential attempts, independent artifacts, validated manifests, and descriptive distributions.           |
| `src/services/reporting/`                                    | Portable run, observation, and comparison presentation.                                                   |
| `src/services/validation/` and `src/services/serialization/` | Schema consistency, private JSON publication, artifact dispatch, and sample CSV.                          |

Package structure and documentation follow [simple-ascii-chart](https://github.com/gtktsc/simple-ascii-chart). The reference remains unchanged; its renderer and consumer installation hooks were not copied.

Backends collect observations; aggregation computes metrics; presentation consumes portable results. Pure functions evaluate bounded group identities and ownership, while the command lifecycle owns signals and cleanup.

Tests inject clocks, schedulers, spawners, and backends internally. These are not public extension points.

Keep strict TypeScript, extensionless imports, and the existing `@model`, `@constants`, `@helpers/*`, and `@services/*` boundaries. Prefer small functions and composition; avoid DI containers, manager frameworks, and implicit configuration.

New runtime dependencies require a concrete need and approval.

## Development

```sh
npm ci
npm run check
npm run examples
```

| Command                      | Purpose                                                                                                     |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `npm run typecheck`          | Check strict TypeScript without bundling.                                                                   |
| `npm run lint`               | Check ESLint and Prettier rules.                                                                            |
| `npm run lint:fix`           | Apply ESLint fixes and Prettier formatting.                                                                 |
| `npm run format`             | Format project files.                                                                                       |
| `npm test`                   | Run unit tests, report snapshots, and enforce coverage thresholds.                                          |
| `npm run test:watch`         | Watch unit tests without collecting coverage.                                                               |
| `npm run test:coverage`      | Generate terminal, HTML, JSON, and Cobertura coverage reports.                                              |
| `npm run build`              | Build the ESM/CJS API, declarations, and CLI with tsdown.                                                   |
| `npm run test:integration`   | Build, then run native CLI/API/backend/process tests.                                                       |
| `npm run check-exports`      | Build and analyze a temporary package archive with the local Are the Types Wrong CLI.                       |
| `npm run test:package`       | Install a temporary consumer; check ESM/CJS, declarations, bin, versions, external dependency, and imports. |
| `npm run check`              | Run all required checks in order, including tarball consumers.                                              |
| `npm run examples`           | Build and run all three workloads.                                                                          |
| `npm run snapshots:generate` | Update report snapshots for review.                                                                         |
| `npm run release:pack`       | Run checks and examples, then create a local tarball.                                                       |
| `node scripts/overhead.mjs`  | Print raw bare/monitored timings without a threshold.                                                       |

`npm run check` runs typecheck → lint → unit tests → build/integration tests → export analysis → consumer checks. Use `node scripts/examples.mjs` afterward to reuse the build.

Export analysis and consumer checks use temporary package archives, preserving existing release tarballs in the project directory. Consumer installation may need network access for runtime dependencies. Published packages have no installation-time tests.

ESLint follows `simple-ascii-chart` rules: sorted and grouped imports, aliases instead of parent-relative imports, arrow functions, dedicated type files, documented exports, and production limits of 15 complexity and 120 function lines. Generator declarations are the syntax exception because JavaScript has no generator arrow functions. The parser accepts ES2022 for this package's existing top-level await. The current development and runtime minimum is Node 22.18.0, matching the CSV dependency.

Prettier uses 100-column lines, single quotes, and trailing commas. Generated builds, coverage, lockfiles, tarballs, and snapshots remain excluded from formatting.

Tests use Jest 30, the Node environment, and ts-jest, retaining separate unit and integration projects. Unit tests retain CommonJS transformation for existing module mocks; integration and package tests execute the built ESM CLI and ESM/CJS API. Babel coverage includes all runtime TypeScript, including modules not imported by a test. Only tests, erased type files, and the four-line top-level-await CLI launcher are excluded; native CLI integration tests exercise that launcher. Integration, watch, and snapshot-update commands do not overwrite the unit coverage report.

`npm test` enforces minimum coverage of 93% statements, 87% branches, 96% functions, and 94% lines. Reports are written to `coverage/index.html`, `coverage/coverage-summary.json`, and `coverage/cobertura-coverage.xml`. The reference package's 99–100% thresholds use its imported-file coverage denominator; this package includes every runtime module described above.

Build tooling pins `tsdown@0.12.9` and scoped Rolldown/declaration-plugin versions. Preserve the declared Node minimum when upgrading; do not conceal incompatibility with global polyfills.

To verify an unpublished CSV release candidate without changing the product dependency specification, provide its packed archive to the isolated package-consumer check:

```sh
RUN_CHART_CSV_PACKAGE=/absolute/path/simple-csv-tools-1.0.0.tgz npm run test:package
```

The override is test-only; published manifests keep `simple-csv-tools: 1.0.0`. The lockfile integrity identifies the tested candidate bytes. Before a release depending on the registry package, regenerate that entry from the actual published archive if its bytes differ and verify a clean `npm ci`.

### History integration verification

On September 9, 2026, the history implementation passed `npm run check` on macOS arm64 and a disposable Debian Linux arm64 container, both using exact Node 22.18.0. Each run passed **697 unit tests, 3 snapshots, and 91 native integration tests**, TypeScript, ESLint/Prettier, build, export analysis, and installed ESM/CJS/declaration/CLI workflows. All three standalone workloads passed on both platforms; the new history API README recipe also ran on macOS.

macOS coverage was 94.52% statements, 88.99% branches, 96.97% functions, and 95.29% lines; Linux was 94.54%, 89.02%, 96.97%, and 95.29%. Existing thresholds and report snapshots were preserved. Tests cover capture/import/query/replay/comparison/rebuild, repeated-run grouping, source deletion, exact text and nullable metrics, concurrent updates, fault recovery, and conflicting complete timelines with identical retained-result footers.

The final Linux consumer check exposed an existing attach timer that could report `duration-elapsed` just before its requested window, producing an invalid saved observation. Deadline callbacks now recheck monotonic elapsed time and reschedule early wakes; recorded duration remains measured. Two deterministic regressions cover repeated early wakes and cancellation. A fresh installed Linux consumer then completed 30 consecutive 300 ms attach captures: every observation covered at least 300 ms, serialized successfully, and left the target alive.

Verification supplied the local `simple-csv-tools@1.0.0` release-candidate tarball to isolated installations and package consumers; the CSV source repository was unchanged. The product manifest uses the ordinary npm dependency. Linux clean installation temporarily resolved that exact tarball in a copied lockfile, then restored the product lockfile before checks. These checks verify candidate integration; they do not claim registry publication or a hosted CI run.

### Tooling and coverage verification

After aligning the lint rules on September 8, 2026, `npm run check` passed on macOS arm64 and a native Linux arm64 container with exact Node 22.0.0. The checks include **502 unit tests, 3 snapshots, 85 integration tests**, TypeScript, ESLint/Prettier, build, export analysis, and installed ESM/CJS/CLI package workflows. macOS Node 22.17.0 also passed the constituent checks; all three standalone example workloads passed on macOS and Linux.

Coverage below compares the original 390-test suite with the expanded 502-test suite using the same Babel coverage scope. The complete runtime module count grew from 75 to 78 as functions were split to meet the lint limits.

| Metric     | Before | After, macOS | Enforced minimum |
| ---------- | -----: | -----------: | ---------------: |
| Statements | 84.63% |       93.71% |              93% |
| Branches   | 82.31% |       87.57% |              87% |
| Functions  | 83.73% |       96.63% |              96% |
| Lines      | 85.63% |       94.49% |              94% |

Linux coverage was 93.74% statements, 87.60% branches, 96.63% functions, and 94.49% lines. New tests cover public exports, CLI dispatch, command and observation interruptions, output stream errors, artifact publication failures, saved-file formats, and exact validation error paths. Export-check regressions also verify archive preservation, failure exit codes, and temporary cleanup. Independent comparisons against a saved source baseline also checked parser, terminal text, timeline bins, sampling, process identity, and retained statistics; these are synthetic equivalence checks, separate from native integration results.

Effective ESLint rules were compared with `simple-ascii-chart` across six file scopes, and 14 rule smoke checks passed. The existing transitive development dependency `eslint-visitor-keys@5.0.1` still emits an engine warning on Node 22.0.0; the clean Linux install, lint, tests, and build passed. Runtime dependencies and the Node runtime floor were unchanged at that September 8 revision.

### Contributing

Read this README, affected contracts, nearby source, and tests before editing. Keep changes scoped and preserve exports, executable name, child streams/status, privacy, bounded memory, and metric semantics.

Add focused regressions for behavior changes, then run `npm run check` and relevant examples. Review source changes, declarations, and intentional report changes; report exact commands, results, and blocked checks.

Do not weaken checks or change the lockfile incidentally.

Metric regressions must cover PID reuse, read gaps/recovery, resets, null/partial values, irregular intervals, simultaneous RSS, and eviction. Never replace missing data with zero or derive whole-run statistics from retained history alone.

Support old schema-one omissions and reject contradictory summaries.

Native tests need readiness signals, bounded polling, generous deadlines, and `finally` cleanup. Avoid exact CPU, RSS, or timing assertions on shared hosts; distinguish synthetic fixtures from native execution.

Agents should use `caveman` and `using-agent-skills` when available; public documentation remains standard English. Agents must not use Git, commit, push, merge, publish, or edit the reference repository.

Ask before public API breaks, new production dependencies, large migrations, or unrelated destructive changes. Keep all project Markdown in this README.

### Snapshot review

```sh
npm run snapshots:generate
npm test
```

Review units, time axes, gaps, extrema, quality, warnings, retained windows, and summaries. Never regenerate snapshots merely to silence failures.

Report fixtures must remain independent of the current PID, clock, and terminal dimensions.

### Fixture provenance

Label backend fixtures **collected** or **synthetic**. Record collected fixtures' OS, date, command, units, and format here, excluding private arguments.

`src/__tests__/fixtures/darwin-ps-collected.txt` was collected on September 7, 2026, on Darwin arm64:

```sh
LC_ALL=C TZ=UTC /bin/ps -p $$ -o pid=,ppid=,pgid=,lstart=,time=,utime=,stime=,rss=,state=
```

CPU uses minutes, seconds, and hundredths; RSS uses KiB; start time uses UTC. The fixture retains the collected PID and start time.

Total CPU is `0:00.02`, user CPU `0:00.02`, and system CPU `0:00.01`. Tests preserve the independently rounded 20 ms total and 30 ms component sum.

Long-duration macOS values, malformed records, and Linux `/proc` unit-test rows are synthetic parser fixtures. Separate native tests verify runtime behavior; Debian checks followed the initial collection, when Linux was unavailable.

## Releasing

Releases use npm scripts and one CI workflow. There is no automated publication, tagging, or consumer build/test hook.

| Command or hook                          | What runs                                                           |
| ---------------------------------------- | ------------------------------------------------------------------- |
| `npm run release:pack`                   | Full checks → examples using the existing build → local tarball.    |
| `npm pack`                               | Build through `prepack`, then pack; no full check suite.            |
| `npm pack --dry-run`                     | Build and preview files without a final tarball.                    |
| Maintainer `npm publish --access public` | Full checks through `prepublishOnly`, then build through `prepack`. |

`simple-ascii-chart` uses a `prepare` hook; this package uses `prepack` and `prepublishOnly` to keep installation free of build/test hooks. Internal checks skip packing hooks to avoid recursion and repeated builds.

Publication previews still create real temporary artifacts and consumers for verification. Only those temporary npm calls override inherited dry-run settings; see [npm lifecycle documentation](https://docs.npmjs.com/cli/v10/using-npm/scripts/#life-cycle-operation-order).

1. Choose the version and update [Release notes](#release-notes); keep the version for the same unreleased candidate. For a bump without commits or tags, use `npm version patch --no-git-tag-version`, substituting `minor`, `major`, or an explicit version.
2. Run `npm ci` and `npm run release:pack`. A failed check stops creation of the final `gtktsc-run-chart-<version>.tgz`.
3. Complete platform verification, run `npm audit`, and inspect documentation, package files, declarations, executable mode, and external dependency. Verify help, `doctor`, normal/nonzero/timeout runs, private JSON, offline formats, and comparisons; integration and consumer tests cover most paths.
4. After approval, the maintainer publishes from the checkout with `npm publish --access public`. Publishing a `.tgz` skips the checkout's `prepublishOnly` guard.

Version bumps update both manifests; builds read CLI and saved-result versions from `package.json`. Authentication and publication stay manual; agents must not publish or use Git.

Inspect the verified local artifact:

```sh
tar -tzf gtktsc-run-chart-0.1.0.tgz
shasum -a 256 gtktsc-run-chart-0.1.0.tgz
```

The checksum identifies that exact tarball. Keep it outside this README, which the tarball contains.

### Platform verification

The historical observations below predate the functional expansion. See [Functional acceptance evidence](#functional-acceptance-evidence) for earlier functional verification; history verification is recorded separately.

CI defines six jobs: `ubuntu-latest` and `macos-latest`, each with Node 22, Node 24, and exact Node 22.18.0. Every job runs `npm ci`, `npm run check`, then `node scripts/examples.mjs`. Local native evidence is recorded separately below; configuring this matrix does not claim that a hosted CI run has occurred.

Run `npm ci` and `npm run release:pack` on each additional host/runtime. Record OS, distribution, architecture, Node version, and results.

Recorded during `0.1.0` preparation on September 7, 2026:

| Environment                                                      | Recorded evidence                                                                                                       | Scope                                                                  |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| macOS / Darwin 25.5.0 arm64, Node 22.17.0, npm 10.9.2            | 252 unit tests, 3 snapshots, 66 native integration tests, examples, exports, and consumers; zero audit vulnerabilities. | Release tooling, version synchronization, and single-README packaging. |
| macOS / Darwin 25.5.0 arm64, Node 24.20.0                        | 251 unit tests, 3 snapshots, 66 native integration tests, examples, exports, and consumers.                             | Earlier source snapshot, before release-tooling/version changes.       |
| Debian 12 bookworm Linux arm64/aarch64, Node 22.13.0, npm 10.9.2 | 251 unit tests, 3 snapshots, 66 native integration tests, examples, exports, and consumers.                             | Earlier snapshot in a disposable native Linux container.               |

These observations apply to their recorded revisions. Ubuntu/x64 CI remains unverified; Debian arm64 does not establish that pass.

PID-reuse and unreadable-identity regressions use injected observations; native PID reuse was not exercised. Native tests verify collection and controlled survivor cleanup.

Linux tests require `ps` (`procps` on Debian) and `mkfifo`. These are test prerequisites, not package runtime dependencies.

A temporary `9.8.7-probe.0` build verified matching CLI, API, and saved-result versions without declaration changes. Dry-run consumer/export tests covered inherited npm flags, including mixed-case environment settings; no real version bump or publication occurred.

Earlier macOS arm64 Node 22.17.0 overhead runs measured bare/monitored times of 530.8/571.6, 528.1/576.6, and 529.6/576.8 ms. Differences before display rounding were 40.9, 48.5, and 47.2 ms; shared-host timings provide no performance guarantee.

Report collection timing covers snapshots and scheduling delay, not total tool overhead.

## Release notes

### 0.1.0 — unreleased

- CPU/RSS timelines, statistics, private JSON, and a portable ESM/CJS API.
- Explicit `run`, command help, `--cwd`, `--timeout`, and summary reports.
- Offline text/JSON/CSV with `show`, descriptive `compare`, and prerequisite checks with `doctor`.
- Optional schema-one CPU components, observed CPU time, trapezoidal RSS averages, and full-run collection timing.
- Bounded tracking survives unreadable snapshots and reparenting; recovered CPU starts a fresh baseline.
- Verified shutdown suppresses uncertain escalation and reports possible survivors with `GROUP_UNVERIFIED`.
- JSON saves before reporting; SIGINT/SIGTERM remain effective during blocked final output.
- Saved-summary validation checks CPU/RSS integrals, coverage, components, and collection means after eviction.
- Standard npm hooks and checked local packing; CLI/result versions follow the manifest.
- One README covers CLI/API usage, fixture provenance, contribution, and releases.

- Preflight artifact destinations, private direct child logs, and actionable CLI/backend errors.
- Full-precision comparison JSON/Markdown and opt-in regression budgets with explicit inconclusive status.
- Bounded latest-sample APIs, terminal live status, complete NDJSON timelines, and full-history CSV/replay.
- Independent snapshot CPU/RSS contributors and earliest whole-run peak attribution.
- Non-owning PID observation with separate result semantics and compatible-window comparisons.
- Explicit sequential repeated runs, optional warmups, independent artifacts, and descriptive distributions.

Timeout shutdown returns 124, with the first stop reason taking precedence. Descriptive comparisons keep status 0; explicit checks return 3 for regression or 4 for inconclusive evidence. Ordinary JSON CSV contains retained samples, while complete timeline CSV contains every recorded sample. Missing historical statistics stay unavailable.

## Functional acceptance evidence

Before the tooling-alignment refactor on September 8, 2026, every environment below passed `npm run check` and `node scripts/examples.mjs`: strict typecheck, ESLint/Prettier, **390 unit tests, 3 snapshots, 85 integration tests**, build, export analysis, installed package workflows, and all three standalone workloads.

| Environment                | Architecture | Node    | npm     | Result |
| -------------------------- | ------------ | ------- | ------- | ------ |
| macOS 26.6.2               | arm64        | 22.0.0  | 10.9.2  | Pass   |
| macOS 26.6.2               | arm64        | 24.18.0 | 10.9.2  | Pass   |
| Linux, Debian 12 container | arm64        | 22.0.0  | 10.5.1  | Pass   |
| Linux, Debian 12 container | arm64        | 22.13.0 | 10.9.2  | Pass   |
| Linux, Debian 12 container | arm64        | 24.18.0 | 11.16.0 | Pass   |

Linux checks used the real `/proc` backend and native process/signal behavior inside isolated containers. macOS checks used `/bin/ps`. The exact Node 22.0.0 installation emitted an engine warning for a transitive development lint dependency; its actual lint, build, and test checks passed. Runtime dependencies and the Node floor were unchanged at that revision.

| Functional boundary                   | Evidence                                                                                                                                                                                            |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Artifact preflight and child logs     | Native no-workload-on-invalid-output, exact stdin/stdout/stderr, private modes, nonzero status, concurrent destination preservation; filesystem alias unit cases.                                   |
| CLI/backend diagnostics               | Unknown/missing/invalid options, bounded suggestions, access/timeout/parse classifications, and no workload arguments in diagnostics.                                                               |
| Comparisons                           | Full-precision model, text/JSON/Markdown, budget boundaries, zero baselines, quality/coverage, status 0/3/4/2, and observation-window compatibility.                                                |
| Live API and CLI                      | Latest-only delivery, skipped samples, detachment, backpressure, delayed stream errors, cleanup, and real PTY progress capture.                                                                     |
| Complete timelines                    | Full CSV after JSON-tail eviction, sequence/footer/summary validation, native injected ENOSPC warning before workload completion, preserved `.partial`, and status 1/7.                             |
| Process contributors and peaks        | Separate rankings, identity/parent relationships, earliest peaks after eviction, and independent detail pruning.                                                                                    |
| Attach                                | API/CLI cancellation, SIGINT/SIGTERM and target exit after a confirmed first snapshot; target survival and saved observation validation.                                                            |
| Repeat                                | Sequential warmups/trials, shared stdin, stop on failure/timeout/interruption, preserved artifacts/status, manifest faults, and descriptive statistics.                                             |
| Installed consumers and compatibility | Actual ESM and CJS execution of every new API boundary, NodeNext `.mts`/`.cts`, side-effect-free imports, installed CLI flows including failing/interrupted series, and legacy schema-one fixtures. |

All **11 JavaScript/TypeScript README examples** were also executed on macOS arm64 with Node 22.17.0 using real saved inputs; the TypeScript example passed strict NodeNext checking. Additional checks interrupted the signal example after `workload ready`, verified that the attach target survived, and validated every repeated-run artifact and full timeline CSV.

Bounded-structure tests replay **21,601 samples covering six synthetic hours** with a two-sample footer, reduce **86,401 observations covering a synthetic day** into fixed chart bins, and exercise the **20,000 process-detail row budget** while retaining numeric samples and peak evidence. Slow-disk tests bound the active write plus queued bytes and preserve an explicit incomplete artifact. These are accelerated synthetic histories, not six-hour or day-long wall-clock runs.

### Recorded overhead observations

After the verification jobs finished, `node scripts/overhead.mjs` measured its fixed CPU workload on macOS arm64 / Node 22.17.0. Three alternating bare/monitored pairs took 534.5/579.3 ms, 531.5/578.3 ms, and 530.4/575.3 ms: observed wall-time differences of 44.8, 46.9, and 44.9 ms.

A separate feature probe ran three fixed-work children, each performing 600,000,000 square-root loop iterations. Every mode used a real PTY; monitored modes used a 100 ms interval and quiet child output. Three rounds reversed mode order in the middle round. The table contains medians, with CPU and maximum RSS taken from the outer Node process's `process.resourceUsage()` at exit.

| Mode                                            | Wall time (ms) | Outer-process CPU time (ms) | Outer-process maximum RSS (MiB) |
| ----------------------------------------------- | -------------: | --------------------------: | ------------------------------: |
| Bare workload supervisor                        |         2685.2 |                        21.1 |                            40.6 |
| Ordinary monitor                                |         2722.8 |                       136.4 |                            80.9 |
| Monitor with `--live`                           |         2729.2 |                       140.3 |                            81.2 |
| Monitor with `--timeline` and `--max-samples 2` |         2717.9 |                       148.0 |                            80.4 |
| Monitor with `--top-processes 5`                |         2728.1 |                       140.1 |                            81.2 |

The outer process is the workload supervisor in the bare case and `run-chart` in monitored cases; those CPU/RSS columns exclude workload children and separate `ps` helpers. Wall time includes the complete command and reporting. Live output contained actual terminal control sequences, and all feature runs completed successfully. These small, host-specific samples demonstrate the tested paths and observed cost; they are not statistical significance, a worst-case memory bound, or a performance guarantee.

```sh
npm run check
node scripts/examples.mjs
node scripts/overhead.mjs
```

Rerun the checks after changing source or dependencies. Recheck native behavior on each release platform; historical or synthetic evidence alone does not establish a current native pass.

## License

MIT. See [LICENSE](LICENSE).
