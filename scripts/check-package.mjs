import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const temporary = await mkdtemp(join(tmpdir(), 'run-chart-package-'));
const npmPath = process.env.npm_execpath;
// Test an unpublished release tarball without changing the package's npm dependency contract.
const csvPackage = process.env.RUN_CHART_CSV_PACKAGE;

async function npm(args, cwd) {
  // Even a publication preview needs real temporary artifacts and consumer installs.
  const command = ['--dry-run=false', ...args];
  return execute(npmPath ? process.execPath : 'npm', npmPath ? [npmPath, ...command] : command, {
    cwd,
    env: { ...process.env, npm_config_cache: join(temporary, 'npm-cache') },
    timeout: 120000,
    maxBuffer: 4 * 1024 * 1024,
  });
}

async function node(args, cwd) {
  return execute(process.execPath, args, { cwd, timeout: 15000, maxBuffer: 1024 * 1024 });
}

try {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
  assert.equal(typeof manifest.dependencies['simple-ascii-chart'], 'string');
  assert.equal(manifest.dependencies['simple-csv-tools'], '1.0.0');
  if (csvPackage)
    assert.ok(
      isAbsolute(csvPackage) && csvPackage.endsWith('.tgz'),
      'RUN_CHART_CSV_PACKAGE must name an absolute local release tarball path',
    );
  assert.equal(manifest.scripts.prepare, undefined, 'Consumer installation must not run prepare');
  assert.equal(manifest.scripts.install, undefined, 'Consumer installation must not run checks');
  assert.equal(
    manifest.scripts.postinstall,
    undefined,
    'Consumer installation must not run checks',
  );
  const packed = await npm(
    ['pack', '--ignore-scripts', '--json', '--pack-destination', temporary],
    root,
  );
  const [tarball] = JSON.parse(packed.stdout);
  assert.ok(tarball?.filename, 'npm pack must create a tarball');
  assert.ok(tarball.files.some((file) => file.path === 'dist/cli.js'));
  for (const path of ['README.md', 'LICENSE'])
    assert.ok(
      tarball.files.some((file) => file.path === path),
      `Missing package documentation: ${path}`,
    );
  assert.deepEqual(
    tarball.files.filter((file) => /\.md$/i.test(file.path)).map((file) => file.path),
    ['README.md'],
    'README.md must contain all package Markdown documentation',
  );
  assert.ok(!tarball.files.some((file) => file.path.startsWith('node_modules/')));

  const consumer = join(temporary, 'consumer');
  await mkdir(consumer);
  await writeFile(
    join(consumer, 'package.json'),
    '{"name":"run-chart-consumer-test","version":"1.0.0","private":true}',
  );
  await npm(
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      join(temporary, tarball.filename),
      ...(csvPackage ? [csvPackage] : []),
    ],
    consumer,
  );
  const installed = join(consumer, 'node_modules', '@gtktsc', 'run-chart');
  const installedManifest = JSON.parse(await readFile(join(installed, 'package.json'), 'utf8'));
  assert.equal(
    installedManifest.dependencies['simple-ascii-chart'],
    manifest.dependencies['simple-ascii-chart'],
  );
  assert.equal(
    installedManifest.dependencies['simple-csv-tools'],
    manifest.dependencies['simple-csv-tools'],
  );
  const installedCsv = JSON.parse(
    await readFile(join(consumer, 'node_modules', 'simple-csv-tools', 'package.json'), 'utf8'),
  );
  assert.equal(installedCsv.name, 'simple-csv-tools');
  assert.equal(installedCsv.version, manifest.dependencies['simple-csv-tools']);

  const externalImports = { esm: false, cjs: false };
  const externalCsvImports = { esm: false, cjs: false };
  for (const name of await readdir(join(installed, 'dist'))) {
    if (!/\.(?:js|cjs)$/.test(name)) continue;
    const source = await readFile(join(installed, 'dist', name), 'utf8');
    const format = name.endsWith('.cjs') ? 'cjs' : 'esm';
    externalImports[format] ||= /(?:from\s*|require\s*\()\s*['"]simple-ascii-chart['"]/.test(
      source,
    );
    externalCsvImports[format] ||= /import\s*\(\s*['"]simple-csv-tools['"]\s*\)/.test(source);
    assert.ok(
      !/require\s*\(\s*['"]simple-csv-tools['"]\s*\)/.test(source),
      `The ESM CSV dependency must use dynamic import in ${name}`,
    );
    assert.ok(
      !/(?:from\s*|require\s*\()\s*['"]@(?:constants|services|helpers|model|cli|fixtures|run-chart|package)(?:\/|['"])/.test(
        source,
      ),
      `Unresolved source alias in ${name}`,
    );
  }
  assert.ok(
    externalImports.esm && externalImports.cjs,
    'simple-ascii-chart must remain external in both build formats',
  );
  assert.ok(
    externalCsvImports.esm && externalCsvImports.cjs,
    'simple-csv-tools must remain an external dynamic import in both build formats',
  );
  const cli = await readFile(join(installed, 'dist', 'cli.js'), 'utf8');
  assert.ok(cli.startsWith('#!/usr/bin/env node\n'), 'CLI must retain its executable shebang');

  // Fail immediately if evaluating either entry point starts work.
  const importCheck = `
    const assert = require('node:assert/strict');
    const cp = require('node:child_process');
    const fs = require('node:fs');
    const { sep } = require('node:path');
    const { fileURLToPath } = require('node:url');
    const { syncBuiltinESMExports } = require('node:module');
    const forbidden = () => { throw new Error('Import performed runtime work'); };
    for (const name of ['spawn', 'exec', 'execFile', 'spawnSync', 'execSync', 'execFileSync']) cp[name] = forbidden;
    for (const name of ['readdir', 'readlink', 'stat', 'lstat']) fs[name] = forbidden;
    for (const name of ['readdir', 'readlink', 'stat', 'lstat']) fs.promises[name] = forbidden;
    const restrictRead = (read) => function(path, ...args) {
      const filename = path instanceof URL ? fileURLToPath(path) : String(path);
      if (!filename.startsWith(process.cwd() + sep + 'node_modules' + sep) || !/\\.(?:[cm]?js|json)$/.test(filename)) forbidden();
      return read.call(this, path, ...args);
    };
    // The module loader must read JavaScript; resource files and process tables are forbidden.
    fs.readFile = restrictRead(fs.readFile);
    fs.readFileSync = restrictRead(fs.readFileSync);
    fs.promises.readFile = restrictRead(fs.promises.readFile);
    syncBuiltinESMExports();
    globalThis.setTimeout = forbidden;
    globalThis.setInterval = forbidden;
    globalThis.setImmediate = forbidden;
    const signals = ['SIGINT', 'SIGTERM', 'exit', 'beforeExit', 'uncaughtException', 'unhandledRejection'];
    const before = signals.map((name) => process.listenerCount(name));
    const verify = (api) => {
      for (const name of ['runCommand', 'renderReport', 'serializeResult', 'parseResult', 'RunChartError',
        'observeCommand', 'observeProcess', 'parseObservationResult', 'serializeObservationResult',
        'renderObservationReport', 'compareResults', 'renderComparisonResult', 'prepareTimeline',
        'validateTimeline', 'iterateTimelineSamples', 'renderTimelineReport', 'iterateTimelineCsv',
        'repeatCommand', 'parseSeries', 'serializeSeries', 'renderSeries', 'saveHistoryResult',
        'saveHistorySeries', 'importHistoryArtifact', 'listHistory', 'readHistoryResult', 'rebuildHistory',
        'exportHistoryCsv', 'renderHistoryEntries']) assert.equal(typeof api[name], 'function', name);
      assert.equal(api.DEFAULT_INTERVAL_MS, 250);
      assert.equal(api.DEFAULT_MAX_SAMPLES, 20000);
      assert.deepEqual(signals.map((name) => process.listenerCount(name)), before);
      assert.ok(require.resolve('simple-ascii-chart').includes('node_modules'));
    };
    verify(require('@gtktsc/run-chart'));
    import('@gtktsc/run-chart').then(verify).catch((error) => { console.error(error); process.exitCode = 1; });
  `;
  await writeFile(join(consumer, 'import-check.cjs'), importCheck);
  const imported = await node(['import-check.cjs'], consumer);
  assert.equal(imported.stdout, '');
  assert.equal(imported.stderr, '');

  const typesCheck = `
    import { runCommand, renderReport, serializeResult, parseResult, RunChartError, DEFAULT_INTERVAL_MS,
      observeCommand, observeProcess, parseObservationResult, serializeObservationResult, renderObservationReport,
      compareResults, renderComparisonResult, prepareTimeline, validateTimeline, iterateTimelineSamples,
      renderTimelineReport, iterateTimelineCsv, repeatCommand, parseSeries, serializeSeries, renderSeries,
      saveHistoryResult, saveHistorySeries, importHistoryArtifact, listHistory, readHistoryResult,
      rebuildHistory, exportHistoryCsv, renderHistoryEntries } from '@gtktsc/run-chart';
    import type { CommandSpec, RunOptions, RunResult, ReportOptions, CommandObservation, ProcessObservation,
      ObservationResult, LiveSample, ComparisonResult, TimelineWriter, RepeatOutcome, SeriesResult,
      HistoryEntry, HistoryQueryOptions, HistorySaveOptions } from '@gtktsc/run-chart';
    const command: CommandSpec = { program: 'node', args: ['--version'] };
    const options: RunOptions = { intervalMs: DEFAULT_INTERVAL_MS, stdio: 'quiet', timeoutMs: 5000 };
    const report: ReportOptions = { summary: true, color: false, width: 80 };
    const execute: Promise<RunResult> = runCommand(command, options);
    void execute.then((result) => renderReport(parseResult(serializeResult(result)), report));
    const error: typeof RunChartError = RunChartError;
    void error;
    async function extendedContracts() {
      const observing: CommandObservation = observeCommand(command, { ...options, topProcesses: 2 });
      for await (const event of observing.samples) {
        const live: LiveSample = event;
        const count: number = live.skippedSinceLast;
        void count;
      }
      const result: RunResult = await observing.result;
      const writer: TimelineWriter = await prepareTimeline('history.ndjson');
      result.samples.forEach((sample, i) => writer.add(sample, i + 1));
      await writer.finish(result);
      const recorded: RunResult = await validateTimeline('history.ndjson');
      for await (const sample of iterateTimelineSamples('history.ndjson')) void sample.observedRssBytes;
      for await (const csv of iterateTimelineCsv('history.ndjson')) csv.toUpperCase();
      const timelineReport: string = await renderTimelineReport('history.ndjson', report);
      void timelineReport;
      const target: ProcessObservation = observeProcess({ pid: 1, durationMs: 100 }, options);
      const observation: ObservationResult = parseObservationResult(serializeObservationResult(await target.result));
      renderObservationReport(observation, report);
      const comparison: ComparisonResult = compareResults(recorded, result, { check: true,
        thresholds: { durationMs: { absolute: 10, percent: 5 } } });
      renderComparisonResult(comparison, 'markdown');
      compareResults(observation, observation);
      const outcome: RepeatOutcome = await repeatCommand(command, { runs: 2, warmup: 1, outputDir: 'series', runOptions: options });
      const series: SeriesResult = parseSeries(serializeSeries(outcome.result));
      renderSeries(series);
      const historyOptions: HistorySaveOptions = { timeline: 'history.ndjson' };
      const historyEntry: HistoryEntry = await saveHistoryResult('history', result, historyOptions);
      const query: HistoryQueryOptions = {};
      const history: readonly HistoryEntry[] = await listHistory('history', query);
      const savedResult: RunResult | ObservationResult = await readHistoryResult('history', historyEntry.id);
      const importedHistory: readonly HistoryEntry[] = await importHistoryArtifact('history', 'run.json');
      const rebuiltHistory: readonly HistoryEntry[] = await rebuildHistory('history');
      const seriesHistory: readonly HistoryEntry[] = await saveHistorySeries('history', series, 'series');
      const historyCsv: string = await exportHistoryCsv(history);
      const historyReport: string = renderHistoryEntries(history);
      void [savedResult, importedHistory, rebuiltHistory, seriesHistory, historyCsv, historyReport];
    }
    void extendedContracts;
  `;
  await writeFile(join(consumer, 'consumer.mts'), typesCheck);
  await writeFile(join(consumer, 'consumer.cts'), typesCheck);
  await node(
    [
      resolve(root, 'node_modules/typescript/bin/tsc'),
      '--noEmit',
      '--strict',
      '--target',
      'ES2022',
      '--module',
      'NodeNext',
      '--moduleResolution',
      'NodeNext',
      'consumer.mts',
      'consumer.cts',
    ],
    consumer,
  );

  const bin = join(consumer, 'node_modules', '.bin', 'run-chart');
  const version = await execute(bin, ['--version'], { cwd: consumer, timeout: 15000 });
  assert.equal(version.stdout.trim(), manifest.version);
  const invocation = await execute(
    bin,
    ['--', process.execPath, '-e', 'process.stdout.write("consumer-ok")'],
    {
      cwd: consumer,
      timeout: 15000,
      env: { ...process.env, NO_COLOR: '1' },
    },
  );
  assert.equal(invocation.stdout, 'consumer-ok');
  assert.ok(invocation.stderr.includes('RSS'));
  const output = join(consumer, 'run.json');
  await execute(
    bin,
    ['run', '--summary', '--output', output, '--', process.execPath, '--version'],
    {
      cwd: consumer,
      timeout: 15000,
    },
  );
  const saved = JSON.parse(await readFile(output, 'utf8'));
  assert.equal(saved.toolVersion, manifest.version);
  assert.equal(saved.termination.timedOut, false);
  assert.ok(saved.summary.collection);
  const exported = await execute(bin, ['show', output, '--format', 'json'], {
    cwd: consumer,
    timeout: 15000,
  });
  assert.deepEqual(JSON.parse(exported.stdout), saved);
  await copyFile(
    join(root, 'scripts/package-workflows.mjs'),
    join(consumer, 'package-workflows.mjs'),
  );
  await execute(process.execPath, ['package-workflows.mjs'], {
    cwd: consumer,
    timeout: 45000,
    maxBuffer: 2 * 1024 * 1024,
    env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' },
  });
  console.log(
    'Tarball installation passed: ESM/CJS, NodeNext declarations, side-effect-free import, live/attach/timeline/compare/series/history APIs and installed CLI workflows.',
  );
} finally {
  await rm(temporary, { recursive: true, force: true });
}
