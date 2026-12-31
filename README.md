# run-chart

Measure CPU and resident memory across observed process trees for commands, existing PIDs, or repeated workloads. View live status and charts, save private artifacts, export complete timelines, and check resource regressions.

Measure builds, tests, imports, and other commands from spawn to leader exit; use explicit windows for existing processes. CPU100 means one logical CPU; memory is the simultaneous sum of observed RSS.

This sampling monitor does not profile functions or run statistical benchmarks.

[Documentation](https://run-chart.gtktsc.com/documentation) · [Usage guide](https://run-chart.gtktsc.com/usage) · [Examples](https://run-chart.gtktsc.com/examples) · [npm package](https://www.npmjs.com/package/run-chart)

## Requirements

- **Node.js 22.18.0 or later**, with ESM and CommonJS support.
- **Linux** with readable `/proc` and `/usr/bin/getconf`, or **macOS** with `/bin/ps`, for collection.
- A terminal or text destination; pipes and redirection work, but no PTY is provided.
- Saved JSON parsing, reporting, exports, and comparisons need no collection backend. Windows cannot collect runs.

Both builds require external dependencies `simple-ascii-chart@6.0.0` and `simple-csv-tools@1.0.0`. History loads the ESM CSV dependency asynchronously; CommonJS imports and synchronous reporting remain supported.

Collection follows OS process permissions and needs no Python, root access, or background service. The monitor uses no telemetry or global configuration file.

The CSV dependency includes native compression and spreadsheet features. History uses its CSV codecs and table transforms.

## Installation

### From this checkout

```sh
npm ci
npm run build
node dist/cli.js doctor
node dist/cli.js -- node --version
```

The executable is `run-chart`; the npm package is `run-chart`.

### From a local tarball

Build a verified tarball, then install the CLI globally:

```sh
npm run release:pack
npm install -g ./run-chart-0.1.1.tgz
run-chart --help
```

For API use, install it in your project:

```sh
npm install /path/to/run-chart-0.1.1.tgz
```

Use the tarball filename for your version; installation runs no builds or tests. It contains ESM, CommonJS, both TypeScript declaration formats, the executable, this README, and the license.

### From npm

```sh
npm install -g run-chart
# Or, for a project dependency:
npm install run-chart
```

A checkout can contain changes that are not on npm yet; see [Release notes](#release-notes). Maintainer steps are in [Releasing](#releasing).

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

[Persistent run history](#persistent-run-history) archives saved captures and maintains a versioned CSV summary catalog. It is opt-in and works without `--output`.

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

Use each command's supported options; `doctor` accepts only help and version. Unknown options, missing values, extra arguments, and incompatible flags fail before the workload starts.

Unknown options may include a bounded typo suggestion. Diagnostics omit child arguments and option values.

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

Run, attach, and repeat integer options require decimal digits: use `1000`, not `1s`, `1e3`, `100.5`, or negative values. Comparison thresholds use separate decimal rules.

Widths below 48 columns use compact rendering; `--summary` suppresses charts. Do not combine `--summary` and `--compact`.

The first `--` separates monitor options from the workload. Later arguments, including flags and extra separators, pass through unchanged.

The monitor uses `spawn(program, args)` with `shell: false`, without splitting arguments or interpreting shell syntax. Your shell handles quoting, expansion, and redirection first.

```sh
run-chart -- node -e 'console.log(process.argv.slice(1))' -- 'two words' '$HOME'
```

The workload receives `two words` and literal `$HOME`. Put workload help after the separator: `run-chart -- node --help` runs Node's help command.

`--cwd` changes only the workload directory. Relative result, timeline, log, and series paths use the caller's directory; their parent directories must exist.

`--output -` creates a file named `-`; it does not send JSON to stdout.

Use a short public label such as `production build`; omit arguments, tokens, and private paths. Labels have length limits and lose terminal controls, but secrets are not redacted.

### Artifact preflight and child logs

```sh
run-chart --output build.json --timeline build.ndjson \
  --child-stdout build.stdout.log --child-stderr build.stderr.log \
  -- npm run build
```

Preflight rejects existing files, symlinks, unavailable parents, and aliases among JSON, timeline, `.partial`, and child-log paths before execution. Alias checks follow the filesystem's case and Unicode rules.

JSON, timeline, and log parents must exist. History creates its private directory when needed.

JSON is written and synced to an exclusive same-directory `0600` temporary file, then published through an atomic hard link. Concurrent destinations are preserved; hard-link support is required, with no overwrite fallback.

Preflight cannot guarantee later free space or permissions. Late write, sync, and publication failures remain errors.

Child logs use exclusive `0600` files inherited directly by the workload, without a shell or monitor buffering. Stdin remains inherited; `--quiet-child` silences only streams without an explicit log path.

Logs are separate from measurements and may contain anything the workload writes. Pre-start failure or cancellation removes reservations and newly opened empty logs.

Once a run produces a result, logs survive later artifact or report failures. A late tool failure changes status `0` to `1`, preserving any nonzero workload, signal, or timeout status.

### Live status

```sh
run-chart --live --interval 100 -- npm run build
```

`--live` shows elapsed time, latest CPU/RSS, process count, and quality on one terminal stderr line. Pending writes are bounded, and the line clears before the final report.

Use `--live` with `run`, `attach`, or `repeat`; retention stays unchanged. Redirected stderr and `TERM=dumb` receive only the final report.

Use the [live API](#receive-live-observations) for application consumers. Record a timeline to save every sample.

### Complete timelines

```sh
run-chart --interval 100 --max-samples 2 --output run.json \
  --timeline run.ndjson -- npm run build
run-chart show run.ndjson --width 100 --no-color
run-chart show run.ndjson --format csv > all-samples.csv
run-chart show run.ndjson --format json > final-result.json
```

Ordinary JSON retains the latest `maxSamples` observations and whole-run statistics. `--timeline` records every observation separately in NDJSON.

Each timeline has a header, ordered samples numbered from `1`, and the original final `RunResult` as its footer. The footer retains its bounded sample tail.

Recording reserves a private `<path>.partial` before spawn. Its byte queue defaults to 1 MiB, including the active write, and never blocks collection on disk output.

Overflow or disk failure stops recording, reports an error, and preserves `.partial`; the workload and ordinary measurement continue. Finalization validates and atomically publishes complete recordings without overwriting.

Cancellation before the first sample removes the empty partial file. Keep other partial files for diagnosis; renaming them does not make them complete timelines.

`show` detects timelines by their header, regardless of filename extension. Text covers the full time range with bounded bins preserving extrema and gaps; CSV exports every sample.

JSON exports the footer's bounded final result and warns about omitted earlier samples. It does not expand the full timeline into one JSON array.

Replay validates the header/footer, sequence, chronology, summary, peaks, and retained tail before emitting reports or CSV headers. Truncated or contradictory files are rejected.

Timelines may exceed 64 MiB; sample records are limited to 1 MiB and the final result to 64 MiB. Readers use bounded buffers and retained evidence.

### Process contributors and peaks

```sh
run-chart --top-processes 5 --interval 100 --output processes.json \
  -- node examples/process-tree.mjs
```

`--top-processes N` stores separate top-N CPU and RSS lists per snapshot; a process may appear in both. Entries include PID, PPID, own CPU/RSS, quality, an opaque PID/start identity, and the observed parent's identity when available.

Entries omit names, command lines, arguments, and environment. `parentProcessId: null` means the observation did not include the parent's identity.

Rankings cover each snapshot, not process lifetimes. CPU uses comparable own-process deltas; new processes, reused PIDs, resets, and gaps need fresh baselines.

`summary.peaks.cpu` and `.rss` preserve the earliest whole-run maxima and their contributor lists through history eviction and detail pruning. CPU peaks use percent; RSS peaks use bytes.

Peak lists contain selected contributors from that simultaneous snapshot. Never sum individual process RSS maxima to calculate aggregate peak RSS.

Numeric samples obey `maxSamples`; CPU/RSS contributor lists share a separate 20,000-row budget. When full, the oldest detail blocks are removed while numeric samples remain.

`history.processDetailsDropped` counts removed blocks, not rows. Complete timelines record detail before pruning.

### Observe an existing process

```sh
run-chart attach --pid 12345 --duration 10000 --interval 100 \
  --live --top-processes 5 --output observation.json
run-chart show observation.json --summary
run-chart show observation.json --format csv > observation-samples.csv
```

Set `--pid` to the actual target PID and `--duration` to the observation window in milliseconds. Both are required integers from `1` to `2147483647`.

Attach accepts `--interval`, `--max-samples`, `--top-processes`, `--label`, `--output`, `--live`, `--history-dir`, and report presentation options. It rejects workload separators, child-log options, `--cwd`, and command timeouts.

Attach observes the target and discovered descendants without owning their process group or signaling them. Deadline, Ctrl+C, SIGTERM, and API cancellation stop collection only.

Observation stops when the target disappears or its start identity changes. Failure to identify the initial target produces `target-unavailable`.

`ObservationResult` stores `kind: 'observation'`, target identity, requested window, and stop reason. It has no `termination` object or target exit code.

Duration and target-exit observations return status `0`; unavailable or changed identity returns `1`. SIGINT/SIGTERM returns `130`/`143`.

Use `compare` for two observations; CPU/RSS checks require matching, fully completed windows. Duration checks remain inconclusive because observation windows do not measure workload completion.

Comparing a spawned run with an observation is descriptive. Requested checks are inconclusive.

### Repeat a workload

```sh
series_parent=$(mktemp -d)
run-chart repeat --runs 5 --warmup 1 --output-dir "$series_parent/builds" \
  --interval 100 --quiet-child --label 'build series' -- npm run build
run-chart show "$series_parent/builds/series.json"
run-chart show "$series_parent/builds/series.json" --format json > series-copy.json
run-chart show "$series_parent/builds/run-0001.json" --format csv > first-run.csv
```

`repeat` requires `--runs` (`1`–`1000`) and a new `--output-dir`; `--warmup` accepts `0`–`1000` and defaults to `0`. Warmups and trials run sequentially without retries or automatic reruns.

Repeat accepts `--interval`, `--max-samples`, `--top-processes`, `--timeout`, `--quiet-child`, `--label`, `--cwd`, `--live`, `--history-dir`, and report presentation options. Timeout applies to each attempt separately.

Repeat rejects `--output`, `--timeline`, `--child-stdout`, and `--child-stderr`. Reports have no charts; `--summary` and `--compact` show the same series statistics.

The directory uses mode `0700`; artifacts use `0600`. Completed attempts are saved separately as `warmup-0001.json`, `run-0001.json`, and so on.

The versioned `series.json` manifest contains attempt metadata, filenames, completion reason, and descriptive statistics. It neither embeds all samples nor replays saved commands.

The first failed workload, timeout, interruption, backend error, or artifact error stops the series. Completed files remain; graceful stopping writes a partial-series manifest when possible.

Child, signal, and timeout status are preserved; artifact failure after otherwise successful execution returns `1`. Final manifest publication failures are reported even when individual files were saved.

Duration, observed CPU time, and maximum summed RSS each report median, minimum, maximum, included count, and excluded count. Warmups and failed measured attempts are excluded.

CPU/RSS also require complete quality and at least 90% interval coverage. Metrics with no eligible values are `null`.

Excluded counts cover executed measured attempts. Compare requested and attempted counts to identify unstarted attempts.

Attempts share stdin without recording or replay, so earlier attempts can consume later attempts' input. Account for workload side effects, caches, and warmups yourself.

These distributions neither establish statistical significance nor control host noise.

`show series.json` supports text and JSON. Sample CSV and comparison of series manifests are rejected; choose a saved individual run for those operations.

### Persistent run history

Add `--history-dir DIR` to `run`, `attach`, or `repeat` to archive private captures and update `runs.csv`. History is disabled without this flag.

Preflight checks the directory before capture; catalog transformations run afterward, outside sampling. Keep history separate from other requested output files and repeated-run directories.

```sh
run-chart run --history-dir .run-chart-history --label build -- npm run build
run-chart run --history-dir .run-chart-history --label build -- npm run build
run-chart history list --history-dir .run-chart-history --label build
run-chart history import build.json --history-dir .run-chart-history
run-chart history import build.ndjson --history-dir .run-chart-history
run-chart history import trial-results/series.json --history-dir .run-chart-history
```

Imports validate JSON runs, non-owning observations, complete timelines, and series manifests before indexing. They canonicalize copies, exclude unknown execution fields, and leave inputs unchanged.

Series imports validate referenced attempts against the manifest; attempt names, measured/warmup phase, and grouping survive archiving and rebuild. The manifest itself is not a comparable measurement.

Standalone IDs use the canonical capture's SHA-256 digest; series IDs use the canonical manifest. Attempt IDs also include phase and index.

Reimporting a capture is idempotent, and IDs remain recoverable after catalog loss. Archived copies survive deletion of their original inputs.

Timeline reimports must match every recording byte. Different recordings with the same retained-result footer are rejected without overwriting the archive.

History preserves available samples; JSON tails cannot recover earlier observations. Use `run --timeline FILE --history-dir DIR` or import a complete timeline to archive every recorded sample.

History never copies raw child logs.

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

Replace uppercase IDs with complete identifiers from `history list`. History `show` and `compare` verify archived bytes and use the ordinary reporting and comparison logic.

`show --timeline` requires an associated complete recording. History comparisons accept the ordinary quality-aware `--check`, threshold, and output options.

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

The catalog stores unrounded milliseconds, bytes, and percentages from validated whole-run summaries, including after sample eviction. Each entry retains quality, coverage, outcome, platform/runtime context, series membership, and retained/dropped counts.

`simple-csv-tools` handles encoding, parsing, selection, filtering, and sorting. run-chart defines and validates metrics.

CSV headers use `HistoryEntry` field names; text cells use JSON string literals, with JSON `null` only for nullable text. Numbers and booleans use exact scalar spellings, with empty cells for unavailable values.

This codec preserves embedded CR, CRLF, quotes, Unicode, null, and numeric zero across rewrites. `--format json` returns ordinary typed objects.

Projected CSV exports preserve the same lossless cells. They are views, not importable full catalogs.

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

History creates directories with mode `0700` and files with `0600`. Existing directories must be private and cannot be symlinks; permissive directories are rejected without changing permissions.

Catalogs require an exact version-one header, strict typed fields, and unique IDs, within 100000 entries and 64 MiB. Lists and sorts run in memory; timeline copying and validation stream their contents.

Cooperating writers wait up to two seconds for exclusive `.history.lock`, then reread the catalog under that lock. They write and sync a same-directory temporary file before atomically replacing the catalog.

Catalog failures preserve published captures for recovery. History failures change status `0` to `1`, preserving nonzero workload, timeout, or signal status.

```sh
run-chart history rebuild --history-dir .run-chart-history
```

Rebuild validates original captures and regenerates CSV projections with unchanged IDs, including captures orphaned by interrupted catalog publication. It preserves originals and saves the previous catalog bytes as private `runs.previous.csv`.

Malformed catalogs never silently become empty history; rebuild cannot recreate corrupt or missing evidence. Run rebuild when other writers can wait or retry, because scanning holds the writer lock.

Crashes may leave `.history.lock`; verify no history writer is running before removing it manually. The app never steals locks based on age.

Partial staging directories are not indexed. Durability covers cooperating processes on supported local filesystems, excluding distributed and network-filesystem transactions.

The catalog uses schema version one and rejects unknown future versions. Existing saved-result schemas pass through their validators during import.

Use rebuild to refresh derived data as projections evolve. History commands do not edit raw measurements, execute arbitrary code, manage metadata, or delete captures.

### Saved reports and exports

```sh
run-chart show build.json
run-chart show build.json --summary
run-chart show build.json --compact --no-color
run-chart show build.json --width 100
run-chart show build.json --format json > normalized.json
run-chart show build.json --format csv > samples.csv
```

`show` takes one file and accepts `--format text` (default), `json`, or `csv`. Only text accepts `--summary`, `--compact`, `--width`, and `--no-color`; help and version work with every format.

| Artifact          | Text                                     | JSON                                  | CSV                                       |
| ----------------- | ---------------------------------------- | ------------------------------------- | ----------------------------------------- |
| Run JSON          | Retained charts and whole-run summary    | Validated `RunResult`                 | Retained samples                          |
| Observation JSON  | Retained charts and observation summary  | Validated `ObservationResult`         | Retained samples                          |
| Complete timeline | Full-history charts and original summary | Final bounded `RunResult` from footer | Every recorded sample                     |
| Series manifest   | Descriptive attempt statistics           | Validated `SeriesResult`              | Unsupported; select an individual attempt |

Use a regular UTF-8 file; directories, pipes, and devices are rejected. Run, observation, and series JSON are limited to 64 MiB; timelines may be larger but have bounded record sizes.

There is no stdin mode: `show -` reads a file named `-`. Write dash-prefixed filenames as `./-filename.json`; offline commands reject a workload separator.

Validation precedes output; invalid JSON, unsupported schemas, and contradictory summaries produce neither partial reports nor retention warnings. JSON exports discard unknown fields and leave missing optional metrics absent in older version-one runs.

Manifest filenames are inert references. `show` neither opens nor executes their contents.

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

Unavailable numeric cells are empty; measured zero remains `0`. CSV omits labels, contributor lists, and whole-run summaries.

Exports from ordinary run/observation JSON report dropped sample counts on stderr. Complete timeline CSV includes those earlier samples.

Write exports to a different destination: redirecting `show` onto its input can truncate it before reading. Shell redirection controls permissions and overwrites, without `--output`'s private, no-overwrite creation.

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

`compare` validates two run/observation artifacts or complete timelines before output, without rerunning commands. Series manifests are not supported.

`--format` accepts `text` (default), `json`, or `markdown`. Chart presentation options do not apply.

The table compares duration, observed CPU time, average and maximum CPU, average and maximum summed RSS, and maximum process count. Each side includes outcome, metric quality, coverage, and history.

`delta` is candidate minus baseline. `changePercent` is relative to baseline, or `null` for a zero baseline or unavailable value.

JSON keeps full precision and original units; text and Markdown round displayed values. Markdown escapes public labels.

Platform, architecture, backend, tool/Node version, sampling interval, and termination differences can make checks inconclusive. Different history limits and tail eviction alone do not invalidate whole-run summaries.

Control the machines, inputs, load, and workload semantics yourself. Compatibility metadata cannot establish their equivalence.

Without `--check`, valid comparisons return `0`, even for stored command failures or resource increases. Checks require at least one explicit threshold; thresholds or `--min-coverage` without `--check` are argument errors.

| Metric                      | Absolute increase option     | Percentage increase option        | API threshold key     |
| --------------------------- | ---------------------------- | --------------------------------- | --------------------- |
| Duration                    | `--max-duration-increase-ms` | `--max-duration-increase-percent` | `durationMs`          |
| Observed CPU time           | `--max-cpu-increase-ms`      | `--max-cpu-increase-percent`      | `observedCpuMs`       |
| Maximum observed summed RSS | `--max-rss-increase-bytes`   | `--max-rss-increase-percent`      | `maxObservedRssBytes` |

Thresholds must be finite, nonnegative decimals at most `Number.MAX_SAFE_INTEGER`; absolute RSS bytes must be a safe integer. The CLI rejects exponent notation and negative values.

`--min-coverage` accepts a ratio from `0` to `1` (default `0.9`). A percentage threshold of `5` means five percent.

A regression must exceed the threshold; equality passes. When a metric has both absolute and percentage limits, the increase must exceed both.

With a zero baseline, a percentage-only threshold is inconclusive. If an absolute limit is also set, only that limit applies.

Checks require uninterrupted successful runs, compatible metadata, available requested metrics, complete metric quality, and sufficient coverage. Unrequested metrics, including partial ones, do not invalidate eligible requested metrics.

CPU uses CPU interval coverage; peak RSS uses RSS interval coverage from `rssAverage`. Missing historical RSS coverage is not reconstructed.

Duration requires a successful, complete command outcome. CPU/RSS availability does not affect it.

| Comparison outcome                                           | Status |
| ------------------------------------------------------------ | ------ |
| Descriptive comparison or all requested checks pass          | `0`    |
| At least one regression and no inconclusive requested metric | `3`    |
| At least one requested metric cannot be judged reliably      | `4`    |
| Operational/invalid-artifact error                           | `1`    |
| Invalid options or unsupported artifact operation            | `2`    |

Inconclusive takes precedence over regression in the combined status; per-metric outcomes explain both. Checks evaluate explicit budgets, not statistical significance.

CPU/RSS checks for observations require completed, equal requested windows. Observation duration checks and mixed run/observation checks are inconclusive.

#### Self-contained comparison

Run these workloads in the same shell to compare two results. Each retains a different amount of memory for 800 ms.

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

This report was captured on macOS arm64 with Node 22.17.0.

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

Node and shared pages add to RSS beyond the requested allocation. These single runs demonstrate output, not repeatable timing or CPU differences.

### Check prerequisites

```sh
run-chart doctor
```

`doctor` checks Node.js 22.18.0+, platform support, and backend readiness. Linux needs accessible `/proc` and `/usr/bin/getconf`; macOS uses `/bin/ps`.

Windows collection is unsupported. Successful reports list runtime, architecture, backend, and capabilities; status is `0` on success and `1` on failure.

It runs no workload and collects no full process table. Passing preflight does not guarantee access to every process later.

#### Example prerequisite report

This macOS arm64 report predates history support, which raised the Node minimum to 22.18.0:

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

By default, `run` and `repeat` inherit child stdin, stdout, and stderr without buffering. Use `run` child-log options to redirect either output stream.

Reports and diagnostics use stderr, leaving stdout for workload output. Child stderr shares the report stream unless redirected.

`--quiet-child` preserves stdin. It silences output streams without an explicit log destination.

Successful `show`, `compare`, `doctor`, help, and version output uses stdout; failures use stderr. Report color follows its stream; `--no-color`, a defined `NO_COLOR`, and `TERM=dumb` disable it.

Redirected reports omit ANSI colors by default. Final reports neither clear the screen nor move the cursor; terminal `--live` replaces and clears only its current status line.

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

File-write or report failures change success to `1` but preserve nonzero child, interrupt, or timeout statuses. Missing measurements add warnings without changing status.

A workload can itself return `124`, `126`, or `127`. Check termination metadata and diagnostics when the cause matters.

Timeout starts at spawn and excludes preflight, reporting, and file writing. Total CLI wall time can exceed it.

At the deadline, the monitor requests SIGTERM for the controlled process group. It escalates to SIGKILL after a two-second grace period when group ownership permits.

An earlier external SIGINT/SIGTERM keeps its status; an earlier timeout keeps `124`. Later interruptions can speed cleanup without changing the first shutdown reason.

Sampling stops when the leader exits; controlled interrupt cleanup may continue for surviving group members. Natural leader exit does not clean up remaining children.

Requested shutdown and actual leader exit are stored separately.

Requested JSON is saved before the final report. Normal SIGINT/SIGTERM handling resumes after measurement and cleanup; interrupting a blocked output pipe may truncate the report.

Inherited descriptors support piped stdin, but not a PTY or full interactive job control.

## Recipes

Use your project's commands and files in these recipes. Every `--output` destination must be new.

### Measure a build in another directory

```sh
mkdir -p results
run-chart --cwd ./project --label 'project build' --output results/build.json -- npm run build
```

The workload runs in `./project`. The output path `results/build.json` is relative to the directory where you invoked `run-chart`.

### Keep machine-readable child stdout clean

```sh
run-chart --output transform-run.json -- node transform.mjs < input.json > output.json
```

The child reads `input.json` unchanged and sends stdout to `output.json`; the report stays on stderr. Append `2> transform-report.log` to save stderr, including child diagnostics.

### Separate child logs from the report

```sh
run-chart --output build-run.json --child-stdout build.stdout.log \
  --child-stderr build.stderr.log -- npm run build 2> build.report.txt
```

The CLI creates private child logs before spawn and passes them to the workload. The shell redirects only the final report stream to `build.report.txt`, using shell permissions and overwrite behavior.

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

Capture `$?` immediately; end wrapper scripts with `exit "$run_status"` to preserve status. Nonzero child exits and controlled timeouts can produce artifacts; failures before a usable result cannot.

Missing measurements do not mean zero.

### Compare before and after a change

```sh
run-chart --label baseline --output baseline.json -- npm run build
# Make the change you want to measure.
run-chart --label candidate --output candidate.json -- npm run build
run-chart compare baseline.json candidate.json
run-chart show candidate.json --format csv > candidate-samples.csv
```

Keep workloads, inputs, machines, and sampling settings comparable; check coverage, quality, termination, and dropped-history warnings. Comparisons do not repeat trials, control warmup, or select a statistical winner.

## Troubleshooting

| Symptom or diagnostic                                             | Meaning and next step                                                                                                                                                                          |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ERR_RUN_CHART_INVALID_ARGUMENT`                                  | Check `run-chart <command> --help`, integer ranges, and the workload's `--` boundary. Do not combine `--summary` with `--compact`, or presentation options with JSON/CSV.                      |
| `ERR_RUN_CHART_NOT_FOUND` / status `127`                          | Check the executable and `--cwd`; either path may be missing.                                                                                                                                  |
| `ERR_RUN_CHART_NOT_EXECUTABLE` / status `126`                     | Check executable permissions and confirm the path names a program.                                                                                                                             |
| `ERR_RUN_CHART_UNSUPPORTED_PLATFORM` or `ERR_RUN_CHART_PREFLIGHT` | Run `doctor`; collection needs Linux/macOS prerequisites and Node.js 22.18.0+. Saved-result rendering needs no sampling backend.                                                               |
| `ERR_RUN_CHART_FILE_EXISTS`                                       | Choose new result, timeline, partial, log, or series paths. Existing files and symlinks are preserved.                                                                                         |
| `ERR_RUN_CHART_IO` while writing                                  | Check parent permissions, disk space, and hard-link support; known destination failures stop before spawn. Late failures preserve nonzero workload status; failed timelines retain `.partial`. |
| `ERR_RUN_CHART_IO` while reading                                  | Check the input path and permissions. `show` and `compare` require regular files, not directories, FIFOs, or stdin.                                                                            |
| `ERR_RUN_CHART_INVALID_RESULT` or `ERR_RUN_CHART_SCHEMA_VERSION`  | Use compatible UTF-8 JSON; validation rejects impossible values and summaries. Keep missing values unknown and export to a new path.                                                           |
| `ERR_RUN_CHART_FILE_TOO_LARGE`                                    | Ordinary JSON exceeds 64 MiB or a timeline record exceeds its bound; lower JSON retention or use a complete timeline. Editing summaries or removing rows can invalidate evidence.              |
| CPU or RSS is `unavailable`                                       | Brief runs or inaccessible readings can leave metrics unavailable; CPU needs comparable consecutive observations. A shorter allowed interval may help, but cannot guarantee capture.           |
| `PARTIAL_TREE`, `TARGET_NOT_VISIBLE`, or `SNAPSHOT_FAILED`        | Observations were missing or failed; check permissions, process visibility, and coverage. `doctor` checks prerequisites, not complete workload visibility.                                     |
| `CHILDREN_MAY_REMAIN`                                             | The leader exited naturally after descendants were observed; sampling stopped. Use your workload's process-management mechanism to stop remaining descendants.                                 |
| `GROUP_UNVERIFIED`, `GROUP_IDENTITY_CHANGED`, or `SIGNAL_FAILED`  | Ownership or signaling is unconfirmed; inspect your workload's processes. Timeouts cannot guarantee that escaped or unverifiable descendants were killed.                                      |
| CSV has fewer rows than expected                                  | Ordinary JSON exports only retained samples; check history counters. To export every sample, record the next run with `--timeline` and export the complete file.                               |
| A report is compact without `--compact`                           | Effective width is below 48 columns. Increase `--width` for full charts, or use `--summary` to omit them.                                                                                      |
| No colors appear                                                  | Check redirection, `NO_COLOR`, `TERM=dumb`, and `--no-color`. Color follows the report stream.                                                                                                 |
| The workload needs interactive terminal control                   | The monitor inherits stdin/stdout/stderr but provides no PTY or full job-control shell.                                                                                                        |
| The CLI waits after the workload finishes                         | Cleanup or output backpressure may be pending; requested JSON precedes the report. After cleanup, SIGINT/SIGTERM can interrupt blocked reporting.                                              |

A comparison status `4` means requested evidence is inconclusive. Read the per-metric reason and check successful outcomes, environment compatibility, and coverage.

Lowering minimum coverage does not make missing or partial-quality metrics complete. Inconclusive evidence does not confirm a regression.

For timeline overflow, inspect the retained `.partial` and choose a faster destination for the next run. The current workload continues.

If `--live` shows no progress, check that stderr is a terminal and `TERM` is not `dumb`. An attach failure or interruption never permits the monitor to kill the target.

Backend diagnostics distinguish access denial, unavailable helpers, timeouts, and malformed responses. Run `doctor` with the workload's permissions and sandbox; host-level checks cannot establish access inside another sandbox.

Tool errors use `run-chart: ERR_RUN_CHART_...: message` on stderr. Measurement warnings are separate and may include occurrence counts.

Check exit status too: a closed diagnostic stream can hide error messages.

## JavaScript and TypeScript API

Import the package root with ESM or CommonJS; both include matching TypeScript declarations. The APIs below are public; backends, dependency-injection seams, JSON file helpers, and raw sample CSV serializers are internal.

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

Collection requires Linux or macOS. Parsing, serialization, comparison, and rendering need no OS sampling backend.

String serializers return two-space JSON with a trailing newline; renderers print nothing. Timeline, repeated-run, and history storage APIs perform file I/O.

Importing starts no processes, timers, signal listeners, or system reads. Public functions leave supplied commands, options, and results unchanged.

Public object types are readonly TypeScript contracts; ordinary result objects are not frozen at runtime. Live samples use detached copies and a frozen outer envelope, so consumer mutation cannot alter collection state.

### TypeScript: collect and inspect a run

Run a Node workload directly:

```ts
import { runCommand, renderReport, type CommandSpec, type RunOptions } from 'run-chart';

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

Nonzero exits, signal termination, and post-start timeouts or aborts return results. Inspect `result.termination` separately from measurement quality.

Successful commands can lack measurements; failed commands can yield useful measurements. The library never renders automatically, installs global signal handlers, sets your exit code, or calls `process.exit()`.

### CommonJS

Use `require()` in a `.cjs` file. Await the run inside an async function:

```js
const { runCommand, renderReport, RunChartError } = require('run-chart');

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

The result records `termination.timedOut: true` regardless of the leader's exit. Shutdown and cleanup can extend the promise beyond `timeoutMs`.

Pass an `AbortController` signal through `options.signal`. `controller.abort('SIGINT')` requests SIGINT; `controller.abort()` and all other reasons request SIGTERM.

An abort before spawning, including during preflight, rejects with `ERROR_CODES.ABORTED` without starting the workload. After spawning, cancellation returns a result after controlled cleanup.

The first timeout or abort reason wins. The library removes its AbortSignal listener when the run ends; callers forward application signals.

### Report options

| `ReportOptions` field | Default | Contract                                                                                               |
| --------------------- | ------- | ------------------------------------------------------------------------------------------------------ |
| `width`               | `80`    | Integer from `20` through `240`. Widths below `48` use compact charts unless summary mode is selected. |
| `color`               | `false` | Enables ANSI chart colors only when `true`.                                                            |
| `compact`             | `false` | Shows CPU/RSS sparklines with the same statistics, quality, and warnings.                              |
| `summary`             | `false` | Shows statistics, coverage, quality, termination, and warnings without charts.                         |

Do not combine `summary: true` with `compact: true`. Set presentation options explicitly; API defaults do not detect terminals, `NO_COLOR`, or `TERM`.

Identical results and options produce identical reports, as regression tests verify. Explicit dimensions override the chart dependency's cached `process.stdout.columns`.

`renderReport` validates presentation options, not the `RunResult` schema. Validate external JSON with `parseResult` before rendering.

Displayed labels and diagnostics have terminal controls removed.

### ESM: replay and normalize saved JSON

Load a saved result and write a normalized copy from a `.mjs` file:

```js
import { readFile, writeFile } from 'node:fs/promises';
import { parseResult, renderReport, serializeResult } from 'run-chart';

const result = parseResult(await readFile('run.json', 'utf8'));
process.stdout.write(renderReport(result, { compact: true, width: 80 }));

await writeFile('normalized.json', serializeResult(result), {
  flag: 'wx',
  mode: 0o600,
});
```

String APIs perform no file I/O; callers manage read limits, permissions, and filesystem errors. Native `writeFile` errors are not wrapped in `RunChartError`.

`wx` refuses existing destinations; `0600` requests owner-only POSIX permissions. This example does not use the CLI's atomic publication helper.

Both string APIs enforce a 64 MiB UTF-8 limit. `parseResult` rejects malformed JSON, unsupported versions, invalid fields, inconsistent history, and impossible summaries.

`serializeResult` validates the same schema and discards unknown fields without executing them. Neither API reconstructs missing samples or runs saved commands.

### Forward application signals and await cleanup

Save this as `cancel-run.mjs`, run it with Node, and press Ctrl+C after `workload ready`. The wrapper forwards SIGINT/SIGTERM, awaits cleanup, and removes its listeners in `finally`.

```js
import { runCommand } from 'run-chart';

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

The workload normally finishes after about 1.5 seconds. The wrapper returns `130` for forwarded SIGINT, `143` for SIGTERM, and `1` for other signal terminations.

Only `abort('SIGINT')` requests SIGINT; other abort reasons request SIGTERM. An `AbortController` fires once, so repeated signals through this adapter do not speed cleanup.

Pre-start cancellation rejects; post-start cancellation returns a result after cleanup. Use `process.exitCode` to allow cleanup; `process.exit()` stops the wrapper immediately.

### Write application metrics as JSON

Use whole-run summaries for CI records, even when retained history is small. Keep unavailable values as `null`, and include quality, coverage, and termination alongside measurements.

```js
import { runCommand } from 'run-chart';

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

Save this as `metrics.mjs` and run `node metrics.mjs > metrics.json`. The quiet workload leaves stdout available for JSON.

`maxSamples: 2` limits retained samples; whole-run statistics include earlier observations. Missing optional fields become `null` in this projection; recorded zeros remain zero.

`observedCpuMs` uses covered interval duration; total run duration would fill unobserved gaps.

This custom record is not a `RunResult`; `show` and `compare` cannot read it. Use `serializeResult(result)` to save a portable result instead.

### Override and remove child environment variables

Set child overrides in `command.env`; unspecified variables remain inherited. This example changes `NODE_ENV`, adds `RUN_CHART_STAGE`, and removes `NPM_TOKEN` without changing the parent's environment.

```js
import { runCommand } from 'run-chart';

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

The child prints `nodeEnv: "test"`, `stage: "preview"`, and `npmTokenPresent: false`; `hasPath` reflects the inherited `PATH`. Removing one credential leaves other variables intact; remove any others the workload must not receive.

### Receive live observations

```js
import { observeCommand, renderReport } from 'run-chart';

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

The stream allows one optional subscriber, one pending read, and one latest-value slot. `sequence` starts at `1`; `skippedSinceLast` counts observations replaced before delivery.

Slow or absent consumers cannot grow an unbounded queue or alter whole-run summaries. The collector never awaits delivery.

Ending the loop or calling the iterator's `return()` detaches it without stopping the command. Cancel the command with `options.signal`; always await `observation.result` for cleanup and errors.

Failed run preparation rejects that promise and closes the sample stream. Multiple subscriptions or concurrent pending reads are rejected.

Keep callbacks short or move expensive work to a worker; synchronous code can block Node's shared event loop. This stream provides the latest status; skipped samples cannot be recovered from it.

### Observe an existing PID from the API

```js
import { observeProcess, serializeObservationResult } from 'run-chart';

const pid = Number(process.argv[2]);
const observation = observeProcess(
  { pid, durationMs: 5000 },
  { intervalMs: 100, maxSamples: 200, topProcesses: 3, label: 'service window' },
);
const result = await observation.result;
process.stdout.write(serializeObservationResult(result));
```

Save this as `observe-pid.mjs` and run `node observe-pid.mjs PID` with the target PID. `ObservationTarget` requires `pid` and `durationMs`.

`ObservationOptions` accepts `intervalMs`, `maxSamples`, `topProcesses`, `label`, and `signal`. It has no command, child streams, timeout, or target-signaling controls.

`observeProcess` provides the same latest-only stream as `observeCommand`; its final result is an `ObservationResult`. You may ignore its sample iterator.

The monitor cannot attach to its own PID. Process disappearance records no target exit code.

Post-start abort resolves with `observation.reason: 'requested-stop'`; pre-start abort rejects with `ERROR_CODES.ABORTED`. Neither abort affects the target.

### Evaluate a regression budget from the API

```js
import { readFile } from 'node:fs/promises';
import { compareResults, parseResult, renderComparisonResult } from 'run-chart';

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

`ComparisonOptions.thresholds` accepts only `durationMs`, `observedCpuMs`, and `maxObservedRssBytes`; each budget has `absolute`, `percent`, or both. Units and evaluation match the [CLI comparison contract](#compare-saved-runs).

Inspect `comparison.check.metrics` for each metric's outcome and reason. `comparison.metrics` retains unrounded values even when a check is inconclusive.

`ComparisonResult` has `kind: 'comparison'`, versioned metadata, two public contexts without sample arrays, numeric metrics, compatibility mismatches, and a check result. Comparison JSON is not a `RunResult`; do not pass it to `parseResult` or `show`.

### Replay a complete timeline from the API

```js
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { validateTimeline, iterateTimelineCsv, renderTimelineReport } from 'run-chart';

const result = await validateTimeline('run.ndjson');
console.log({ collected: result.history.collected, retained: result.history.retained });
process.stdout.write(await renderTimelineReport('run.ndjson', { width: 100 }));
await pipeline(
  Readable.from(iterateTimelineCsv('run.ndjson')),
  createWriteStream('all-samples.csv', { flags: 'wx', mode: 0o600 }),
);
```

Create `run.ndjson` with `run --timeline` first. Use `iterateTimelineSamples(path)` for validated `Sample` objects instead of CSV.

Readers validate the whole timeline before yielding and replay through the same open file. Handle replay I/O failures, including errors from detected source changes.

This export is private and exclusive but not atomic. A failed destination write can leave it incomplete.

`prepareTimeline(path, { maxQueuedBytes? })` creates a writer for a complete sample producer. Its queue accepts `1`–`67108864` bytes; the default is `1048576`.

Call synchronous `writer.add(sample, sequence)` for every sample in order, starting at `1`. Inspect `writer.error` during recording.

Await `writer.finish(result)` with the matching original final `RunResult`; `finish` validates all evidence and publishes the final path. Without a final result, await `writer.abort()`; incomplete evidence remains at `writer.partialPath` once samples have been accepted.

Use CLI `--timeline` to record every collector sample. The latest-only `observeCommand().samples` iterator can skip samples and fail the writer's sequence or final-history validation.

Do not treat missing samples as recorded after a writer error.

### Repeat workloads from the API

```js
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repeatCommand, renderSeries } from 'run-chart';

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

`RepeatOptions` requires `runs` and a new `outputDir`; `warmup` defaults to zero. `runOptions` uses the ordinary owned-command controls.

Counts, per-attempt timeouts, input sharing, fail-fast behavior, privacy, and statistics match [repeat CLI](#repeat-a-workload).

Check `manifestSaved` and `cliExitCode`; saved individual files do not prove the manifest was published. `RepeatOutcome.result` remains in memory if manifest publication fails.

`manifestSaved` means publication succeeded. A later temporary-file cleanup failure can change the in-memory outcome and exit status without changing the published manifest.

Argument and directory preparation failures can reject before a series starts. A pre-aborted signal starts no workload.

After a series starts, attempt or artifact failures stop further work and appear in its completion metadata.

The API installs no global signal handlers; forward application signals through `runOptions.signal` when needed. Await the outcome before exiting to allow completed results and the final manifest to be written.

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
} from 'run-chart';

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

History APIs are asynchronous except `renderHistoryEntries`. They load `simple-csv-tools` on demand, including from CommonJS.

Call `saveHistoryResult` after `runCommand` or an observation completes; these APIs do not save history automatically. Pass `{ timeline: completedTimelinePath }` as its third argument to retain a matching complete recording.

After `repeatCommand`, call `saveHistorySeries(directory, outcome.result, outputDir)`. This also works when the final manifest failed but individual attempts were saved.

`HistoryEntry` contains flattened summary evidence, a stable ID, relative managed artifact paths, and a SHA-256 digest. `HistoryQueryOptions` matches CLI filters and defaults, with `sortBy` and `descending` properties.

`HistorySaveOptions` accepts `timeline` only. Returned measurements keep their original public schema; history schema versions apply only to the derived catalog.

Loading history runs no arbitrary transform callbacks or shell commands.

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

JSON and the API share `RunResult` with `schemaVersion: 1`. `null` distinguishes unavailable measurements from observed zero.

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

`interrupted` records a shutdown request; `requestedSignal` is `SIGINT`, `SIGTERM`, or `null`. `escalated` records whether SIGKILL escalation was sent.

Optional `timedOut` records a timeout as the first shutdown reason. A timeout requires `interrupted: true` and `requestedSignal: 'SIGTERM'`.

A process can handle SIGTERM and return `exitCode: 0`, `signal: null`, and `timedOut: true`. Do not infer the requested shutdown from the actual exit.

Older files omit `timedOut`. A missing field does not rule out a timeout.

`measurement.intervalMs`, `measurement.maxSamples`, and optional `measurement.topProcesses` record settings. `measurement.cpuQuality` and `measurement.rssQuality` summarize all observations.

`measurement.diagnostics` holds at most 32 `{ code, message, count }` entries; new runs deduplicate by code. Entries describe collection or cleanup limits without rejecting completed runs or including child logs.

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

Total CPU and user/system CPU have independent availability and coverage. A process contributes component CPU only when both its own counters are comparable.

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

A single RSS observation can provide a maximum. `rssAverage.bytes` stays `null` because an interval needs two endpoints.

`history.collected` counts completed samples; `retained` equals `samples.length`, and `dropped` equals `collected - retained`. `fromElapsedMs` and `toElapsedMs` match retained endpoints; both are `null` for empty history.

Optional `history.processDetailsDropped` counts contributor blocks removed under the independent 20,000-row detail budget. It excludes numeric history eviction and does not imply loss of whole-run peaks.

Use `summary` for whole-run statistics. Recomputing from `samples` loses earlier observations when `dropped > 0`.

### Null, quality, coverage, and compatibility

- `null` means unavailable; `0` means observed zero. An absent optional block was not supplied by the producer.
- `complete` covers the observed process set and comparable observations. It cannot guarantee discovery of every descendant or spike.
- `partial` marks missing or incomplete observations. Available partial values still contribute to summaries.
- `unavailable` means no usable observation or interval exists.
- Coverage measures observed time, not process discovery. A `complete` metric can have reduced coverage because the run's beginning or end was not sampled.

Version-one additions include `Sample.cpuBreakdown`, `RunSummary.cpuBreakdown`, `RunSummary.rssAverage`, `RunSummary.collection`, `RunSummary.peaks`, and `termination.timedOut`. Optional process detail adds `measurement.topProcesses`, `Sample.processes`, and `history.processDetailsDropped`.

Earlier schema-one runs remain readable without these fields. New producers include the applicable additions.

Parsing and serialization preserve omissions and field meanings. Use optional access and display missing additions as unavailable; do not reconstruct them from retained history.

Unsupported schema versions are rejected.

Validation checks chronology, availability, quality, and history counts. Summaries must match complete history or satisfy provable bounds after eviction.

Coverage cannot extend beyond the last observation. CPU/RSS integrals must fit retained contributions, additional covered time, and declared maxima.

Component totals cannot grow without additional component coverage; collection means must fit known durations and maxima. Float comparisons tolerate rounding without treating positive extra intervals as zero.

### Observation and series artifacts

An `ObservationResult` keeps run measurement, sample, summary, and history fields. The following fields replace owned-command termination:

| Field                             | Meaning                                                                                             |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| `kind`                            | Always `observation`.                                                                               |
| `target.pid`                      | Requested existing process ID.                                                                      |
| `target.processId`                | Opaque PID/start identity, or `null` if no identity was established.                                |
| `observation.reason`              | `duration-elapsed`, `requested-stop`, `target-exited`, `identity-changed`, or `target-unavailable`. |
| `observation.requestedDurationMs` | Requested collection window, independent of actual elapsed duration.                                |
| `durationMs`                      | Monotonic observation duration after preflight; includes no invented target lifetime.               |

Observation JSON must not contain `termination`. Use `parseObservationResult` and `serializeObservationResult`; `parseResult` accepts runs only.

A `SeriesResult` is a separate `schemaVersion: 1`, `kind: 'series'` manifest:

| Field                                      | Meaning                                                                                                                          |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `toolVersion`, `commandLabel`, `startedAt` | Producing version, public description, and series start timestamp.                                                               |
| `requested`                                | Measured run and warmup counts.                                                                                                  |
| `attempts`                                 | Executed attempt metadata in order: phase, phase-local index, saved filename, metrics, quality/coverage, and actual termination. |
| `completion`                               | Reason and status; optional bounded error when execution or saving fails.                                                        |
| `statisticsMinCoverage`                    | `0.9` for CPU/RSS eligibility.                                                                                                   |
| `statistics`                               | `durationMs`, `observedCpuMs`, and `maxObservedRssBytes` distributions with unit, count, excluded, min, median, and max.         |

Completion reasons are `completed`, `run-failed`, `timed-out`, `interrupted`, `run-error`, and `artifact-error`. `attempt.file: null` means the completed attempt could not be saved.

Workloads that never produce a `RunResult` have no synthetic attempt result. Manifest filenames reference separate artifacts; parsing and rendering do not follow them.

`parseSeries` checks bounded counts, ordering, completion consistency, attempt metrics, and recomputed descriptive statistics. Validate referenced artifacts separately to confirm they exist and match the manifest.

## API errors

`RunChartError` extends `Error` with stable `code`, optional field/file `path`, and optional original `cause`. Check `code` for application logic; messages explain failures.

Construct it with `new RunChartError(code, message, options?)`, using an `ERROR_CODES` value. `options` accepts `path: string` and `cause: unknown`; check causes for sensitive system details before logging them.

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

`FILE_EXISTS` and `IO` also apply to public timeline and repeated-run file operations. Public string APIs do not open files.

Ordinary nonzero exits and post-start timeouts return results. Repeated-run outcomes report stopping and manifest-publication failures.

Returned measurement diagnostics are separate from thrown `RunChartError` instances.

## Measurement reference

**100% CPU means one logical CPU fully used.** Values can exceed 100% and are not divided by host cores or container quotas.

### CPU and coverage

CPU is `100 × sum(valid per-process CPU time deltas) / actual elapsed interval`. Each identity combines PID and start time.

A new process, reused PID, reset counter, or read gap starts a baseline without charging lifetime CPU to that interval. Parent child-time counters and duplicate thread rows are excluded.

The first CPU sample and intervals without comparable processes are `null`. A measured idle interval can be zero.

Average CPU weights available intervals by duration, including partial intervals. Coverage measures their duration and share of the leader's run, not whether every process was found.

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

These synthetic examples show calculations and missing-data rules.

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

This two-process example ends at 1200 ms. The table uses MiB; saved results store bytes.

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

The final 1000–1200 ms remain uncovered. A gap before the first observation would also remain uncovered.

Maximum observed sum RSS is 70 MiB. Adding the separate process peaks, `40 + 50 = 90 MiB`, would overstate the observed simultaneous maximum.

#### The same runs with history eviction

With `maxSamples: 2`, each example retains only the 600 ms and 1000 ms observations. History reports `collected: 5`, `retained: 2`, and `dropped: 3`.

CPU remains 106.25% over 800 ms; average RSS remains 48 MiB over 500 ms. Recomputing from those two rows would incorrectly give 150% CPU or 50 MiB RSS.

## Process lifecycle and platform limits

Spawned runs discover descendants and members of the workload's detached process group. Attach discovers the target and observed descendants without adopting or signaling that group.

Observed identities remain tracked after reparenting or explicit read failures, within the tracking limit.

Unreadable identities contribute no sums or counts; recovered CPU starts a fresh baseline. Confirmed absence, zombies, and replacements are discarded; the monitor and backend helpers are excluded.

Each identity set holds at most 100,000 readable and unresolved entries, with readable observations taking priority. Diagnostics retain at most 32 categories.

Natural leader exit stops sampling without waiting for or killing surviving children. Survivor warnings use the last completed observation.

Control is unreliable for descendants that leave the session before discovery or escape the group before interruption.

The CLI forwards SIGINT/SIGTERM to the private child group and attempts verified SIGKILL escalation after two seconds. Further interruptions can accelerate escalation, and cleanup continues after leader exit.

JSON records the requested signal separately from actual leader termination. A changed leader identity or observed ESRCH revokes authority; non-atomic POSIX checks cannot eliminate rapid group-ID reuse races.

Original group identities survive explicit read failures within the tracking limit. After leader exit, signaling an unreadable leader's group requires a readable matching original member.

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

`simple-ascii-chart@6.0.0` reads cached `process.stdout.columns` even with explicit dimensions; regression tests confirm reports are unaffected. Version `5.4.0` lacks the required sparkline/null-gap API.

This package neither patches the dependency nor mutates globals to hide that read.

See [Saved result reference](#saved-result-reference) for schema and compatibility rules.

Saved CPU/RSS integrals must fit retained evidence, additional covered time, and declared maxima. Coverage cannot exceed the last observation.

Component totals and collection means must fit retained evidence. Validation neither reconstructs discarded samples nor assumes unchanged averages.

Before spawn, `run --output` reserves an exclusive same-directory temporary file with mode `0600`. After completion, it writes, syncs, and publishes through an atomic no-overwrite hard link.

Attach uses the same JSON publication rules. Existing files and symlinks are preserved; temporary reservations are removed.

See the command sections for timeline and series artifact rules.

Filesystems must support hard links; failure never falls back to overwrite. Shell redirection of `show` output follows the shell's permissions and overwrite rules.

Measurement artifacts exclude environment, cwd, hostname, raw argv, child logs, and foreign process tables. Opt-in contributors expose PIDs, PPIDs, and opaque process identities; attach also records its target PID and identity.

Separate child log files contain unrestricted workload output. Labels default to the program's basename; custom labels are public, so keep secrets out.

Displayed labels and diagnostics have terminal controls removed and length bounded. Do not rely on automatic secret redaction.

## Runnable workloads

After building:

```sh
node dist/cli.js --interval 100 --compact -- node examples/cpu.mjs
node dist/cli.js --interval 100 --compact -- node examples/memory.mjs
node dist/cli.js --interval 100 --compact -- node examples/process-tree.mjs
```

The examples run bounded CPU work, retain 64 MiB of touched memory, and create a child and grandchild. `npm run examples` runs all three.

`node scripts/overhead.mjs` alternates bare and monitored runs of a fixed workload, then prints raw timings. It sets no CI threshold or performance guarantee.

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

Tests inject clocks, schedulers, spawners, and backends through internal extension points.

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

Export analysis and consumer checks use temporary archives, preserving existing release tarballs. Consumer installation may need network access for runtime dependencies.

Published packages have no installation-time tests.

ESLint follows `simple-ascii-chart`: sorted/grouped imports, aliases instead of parent-relative imports, arrow functions, dedicated type files, and documented exports. Production limits are 15 complexity and 120 function lines.

Generator declarations are exempt because JavaScript has no generator arrow functions. The parser accepts ES2022 for existing top-level await.

Development and runtime require Node 22.18.0 or later, matching the CSV dependency.

Prettier uses 100-column lines, single quotes, and trailing commas. Generated builds, coverage, lockfiles, tarballs, and snapshots remain excluded from formatting.

Tests use Jest 30, the Node environment, and ts-jest in separate unit and integration projects. Unit tests use CommonJS transformation for existing module mocks; integration and package tests run the built ESM CLI and ESM/CJS API.

Babel coverage includes all runtime TypeScript, even modules no test imports. It excludes tests, erased type files, and the four-line top-level-await CLI launcher, which native integration tests exercise.

Integration, watch, and snapshot-update commands preserve the unit coverage report.

`npm test` requires 93% statement, 87% branch, 96% function, and 94% line coverage. Reports appear in `coverage/index.html`, `coverage/coverage-summary.json`, and `coverage/cobertura-coverage.xml`.

The reference package's 99–100% thresholds cover imported files. This package covers every runtime module described above.

Build tooling pins `tsdown@0.12.9` and scoped Rolldown/declaration-plugin versions. Preserve the declared Node minimum when upgrading; do not conceal incompatibility with global polyfills.

Pass an unpublished CSV candidate's packed archive to the isolated consumer check without changing the product dependency:

```sh
RUN_CHART_CSV_PACKAGE=/absolute/path/simple-csv-tools-1.0.0.tgz npm run test:package
```

The override is test-only; published manifests keep `simple-csv-tools: 1.0.0`. Lockfile integrity identifies the tested candidate bytes.

Before releasing with the registry package, regenerate that lockfile entry if the published archive's bytes differ. Verify a clean `npm ci`.

### History integration verification

On September 9, 2026, history passed `npm run check` on macOS arm64 and a disposable Debian Linux arm64 container. Both used exact Node 22.18.0.

Each run passed **697 unit tests, 3 snapshots, and 91 native integration tests**, TypeScript, ESLint/Prettier, build, export analysis, and installed ESM/CJS/declaration/CLI workflows. All three standalone workloads passed on both platforms; the history API README recipe also ran on macOS.

macOS coverage was 94.52% statements, 88.99% branches, 96.97% functions, and 95.29% lines; Linux was 94.54%, 89.02%, 96.97%, and 95.29%. Thresholds and report snapshots were unchanged.

Tests covered capture/import/query/replay/comparison/rebuild, repeated-run grouping, source deletion, exact text and nullable metrics, concurrent updates, and fault recovery. They also covered conflicting complete timelines with identical retained-result footers.

The final Linux consumer check found an attach timer that could report `duration-elapsed` early, producing an invalid saved observation. Deadline callbacks now recheck monotonic elapsed time and reschedule early wakes; recorded duration remains measured.

Two deterministic regressions covered repeated early wakes and cancellation. A fresh installed Linux consumer completed 30 consecutive 300 ms attach captures, each covering at least 300 ms, serializing successfully, and leaving the target alive.

Verification used the local `simple-csv-tools@1.0.0` release-candidate tarball in isolated installations and package consumers. The CSV source repository was unchanged; the product manifest uses the ordinary npm dependency.

Linux clean installation resolved that tarball in a copied lockfile, then restored the product lockfile before checks. These checks verified candidate integration, not registry publication or hosted CI.

### Tooling and coverage verification

After lint alignment on September 8, 2026, `npm run check` passed on macOS arm64 and a native Linux arm64 container with exact Node 22.0.0. macOS Node 22.17.0 also passed the constituent checks.

Checks included **502 unit tests, 3 snapshots, 85 integration tests**, TypeScript, ESLint/Prettier, build, export analysis, and installed ESM/CJS/CLI package workflows. All three standalone workloads passed on macOS and Linux.

Coverage compares the 390-test and 502-test suites using the same Babel scope. Splitting functions to meet lint limits increased runtime modules from 75 to 78.

| Metric     | Before | After, macOS | Enforced minimum |
| ---------- | -----: | -----------: | ---------------: |
| Statements | 84.63% |       93.71% |              93% |
| Branches   | 82.31% |       87.57% |              87% |
| Functions  | 83.73% |       96.63% |              96% |
| Lines      | 85.63% |       94.49% |              94% |

Linux coverage was 93.74% statements, 87.60% branches, 96.63% functions, and 94.49% lines. New tests covered public exports, CLI dispatch, command and observation interruptions, output stream errors, artifact publication failures, saved-file formats, and exact validation errors.

Export-check regressions verified archive preservation, failure exit codes, and temporary cleanup. Synthetic comparisons against a saved baseline checked parser, terminal text, timeline bins, sampling, process identity, and retained statistics separately from native integration.

Effective ESLint rules were compared with `simple-ascii-chart` across six file scopes, and 14 rule smoke checks passed. The transitive development dependency `eslint-visitor-keys@5.0.1` emitted an engine warning on Node 22.0.0; clean Linux installation, lint, tests, and build passed.

Runtime dependencies and the Node minimum were unchanged at that September 8 revision.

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

1. Choose the version and update [Release notes](#release-notes); retain it for the same unreleased candidate. To bump without commits or tags, use `npm version patch --no-git-tag-version`, substituting `minor`, `major`, or an explicit version.
2. Run `npm ci` and `npm run release:pack`. A failed check stops creation of the final `run-chart-<version>.tgz`.
3. Complete platform verification, run `npm audit`, and inspect documentation, package files, declarations, executable mode, and external dependency. Verify help, `doctor`, normal/nonzero/timeout runs, private JSON, offline formats, and comparisons; integration and consumer tests cover most paths.
4. After approval, the maintainer publishes from the checkout with `npm publish --access public`. Publishing a `.tgz` skips the checkout's `prepublishOnly` guard.

Version bumps update both manifests; builds read CLI and saved-result versions from `package.json`. Authentication and publication stay manual; agents must not publish or use Git.

Inspect the verified local artifact:

```sh
tar -tzf run-chart-0.1.1.tgz
shasum -a 256 run-chart-0.1.1.tgz
```

The checksum identifies that exact tarball. Keep it outside this README, which the tarball contains.

### Platform verification

The historical observations below predate the functional expansion. See [Functional acceptance evidence](#functional-acceptance-evidence) for earlier functional verification; history verification is recorded separately.

CI defines eight jobs: `ubuntu-latest` and `macos-latest`, each with Node 22, Node 24, Node 26, and exact Node 22.18.0. Each runs `npm ci`, `npm run check`, then `node scripts/examples.mjs`.

Local native evidence appears below. The configured matrix does not establish a hosted CI pass.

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

### Unreleased

- CPU coverage keeps a snapshot in flight when the command exits, if it still saw the live command.
- `repeat` text statistics round to three decimals; the series manifest keeps the unrounded values.
- Comparison text and Markdown show values that differ only by floating-point rounding as equal; JSON is unchanged.

### 0.1.1 — 2026-12-07

- Package metadata for npm: homepage, repository, issue tracker, author, funding, and keywords.
- README links to the documentation site and related projects.
- Updated development dependencies and CI on Node 26; no changes to the CLI, the API, or saved files.

### 0.1.0 — 2026-09-09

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

Timeout shutdown returns 124; the first stop reason takes precedence. Descriptive comparisons return 0; explicit checks return 3 for regression or 4 for inconclusive evidence.

CSV from ordinary JSON contains retained samples; complete timeline CSV contains every recorded sample. Missing historical statistics stay unavailable.

## Functional acceptance evidence

Before tooling alignment on September 8, 2026, every environment below passed `npm run check` and `node scripts/examples.mjs`. Checks included strict typecheck, ESLint/Prettier, **390 unit tests, 3 snapshots, 85 integration tests**, build, export analysis, installed package workflows, and all three standalone workloads.

| Environment                | Architecture | Node    | npm     | Result |
| -------------------------- | ------------ | ------- | ------- | ------ |
| macOS 26.6.2               | arm64        | 22.0.0  | 10.9.2  | Pass   |
| macOS 26.6.2               | arm64        | 24.18.0 | 10.9.2  | Pass   |
| Linux, Debian 12 container | arm64        | 22.0.0  | 10.5.1  | Pass   |
| Linux, Debian 12 container | arm64        | 22.13.0 | 10.9.2  | Pass   |
| Linux, Debian 12 container | arm64        | 24.18.0 | 11.16.0 | Pass   |

Linux checks used the real `/proc` backend and native process/signal behavior inside isolated containers. macOS checks used `/bin/ps`.

Exact Node 22.0.0 emitted an engine warning for a transitive development lint dependency; lint, build, and tests passed. Runtime dependencies and the Node minimum were unchanged at that revision.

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

All **11 JavaScript/TypeScript README examples** ran on macOS arm64 with Node 22.17.0 using real saved inputs. The TypeScript example passed strict NodeNext checking.

Additional checks interrupted the signal example after `workload ready` and verified that the attach target survived. They validated every repeated-run artifact and full timeline CSV.

Bounded-structure tests replay **21,601 samples covering six synthetic hours** with a two-sample footer. They reduce **86,401 observations covering a synthetic day** into fixed chart bins.

Tests exercise the **20,000 process-detail row budget** while retaining numeric samples and peak evidence. Slow-disk tests bound the active write plus queued bytes and preserve an explicit incomplete artifact.

These accelerated synthetic histories are not six-hour or day-long wall-clock runs.

### Recorded overhead observations

After the verification jobs finished, `node scripts/overhead.mjs` measured its fixed CPU workload on macOS arm64 / Node 22.17.0. Three alternating bare/monitored pairs took 534.5/579.3 ms, 531.5/578.3 ms, and 530.4/575.3 ms: observed wall-time differences of 44.8, 46.9, and 44.9 ms.

A separate probe ran three fixed-work children, each performing 600,000,000 square-root loop iterations. Every mode used a real PTY; monitored modes used a 100 ms interval and quiet child output.

The probe ran three rounds, reversing mode order in the middle round. The table shows medians, with CPU and maximum RSS from the outer Node process's `process.resourceUsage()` at exit.

| Mode                                            | Wall time (ms) | Outer-process CPU time (ms) | Outer-process maximum RSS (MiB) |
| ----------------------------------------------- | -------------: | --------------------------: | ------------------------------: |
| Bare workload supervisor                        |         2685.2 |                        21.1 |                            40.6 |
| Ordinary monitor                                |         2722.8 |                       136.4 |                            80.9 |
| Monitor with `--live`                           |         2729.2 |                       140.3 |                            81.2 |
| Monitor with `--timeline` and `--max-samples 2` |         2717.9 |                       148.0 |                            80.4 |
| Monitor with `--top-processes 5`                |         2728.1 |                       140.1 |                            81.2 |

The outer process is the workload supervisor for bare runs and `run-chart` for monitored runs. Its CPU/RSS columns exclude workload children and separate `ps` helpers.

Wall time includes the complete command and reporting. Live output contained terminal control sequences, and all feature runs succeeded.

These small, host-specific samples show tested paths and observed cost. They establish no statistical significance, worst-case memory bound, or performance guarantee.

```sh
npm run check
node scripts/examples.mjs
node scripts/overhead.mjs
```

Rerun the checks after changing source or dependencies. Recheck native behavior on each release platform; historical or synthetic evidence alone does not establish a current native pass.

## Related projects

- [simple-ascii-chart](https://simple-ascii-chart.gtktsc.com): ASCII charts for the terminal in JavaScript and TypeScript.
- [simple-csv-tools](https://simple-csv-tools.gtktsc.com): csvkit-style CSV command-line tools and a typed API for Node.js.
- [More projects by the author](https://gtktsc.com/en/projects).

## License

MIT. See [LICENSE](LICENSE).
