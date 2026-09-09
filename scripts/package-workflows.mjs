// Copied into an isolated installed consumer by check-package.mjs.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { readdir, readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

import * as esm from '@gtktsc/run-chart';

const cjs = createRequire(import.meta.url)('@gtktsc/run-chart');
const execute = promisify(execFile);
const bin = resolve('node_modules/.bin/run-chart');
const cli = (args) => execute(bin, args, { timeout: 12000, maxBuffer: 2 * 1024 * 1024 });
const command = { program: process.execPath, args: ['-e', 'setTimeout(() => {}, 450)'] };
const failingCommand = { program: process.execPath, args: ['-e', 'process.exitCode = 7'] };

// Invoke both installed build formats; checking export names alone cannot prove their runtime paths.
async function verifyApi(format, api, pid) {
  const shortRun = await api.runCommand(
    { program: process.execPath, args: ['--version'] },
    { stdio: 'quiet' },
  );
  assert.equal(shortRun.termination.exitCode, 0);
  assert.deepEqual(api.parseResult(api.serializeResult(shortRun)), shortRun);
  assert.ok(api.renderReport(shortRun, { summary: true }).includes('RSS'));
  const observing = api.observeCommand(command, {
    intervalMs: 100,
    topProcesses: 2,
    stdio: 'quiet',
  });
  const subscriber = observing.samples[Symbol.asyncIterator]();
  assert.equal((await subscriber.next()).done, false);
  await subscriber.return();
  const result = await observing.result;
  assert.ok(result.history.collected >= 2);
  assert.ok(result.samples.some((sample) => sample.processes?.rss.length > 0));
  assert.ok(result.summary.peaks.rss);
  const comparison = api.compareResults(result, result, {
    check: true,
    thresholds: { durationMs: { absolute: 0 } },
  });
  assert.equal(comparison.check.status, 'pass');
  assert.ok(api.renderComparisonResult(comparison, 'markdown').includes('|'));
  assert.equal(JSON.parse(api.renderComparisonResult(comparison, 'json')).kind, 'comparison');

  const timeline = `${format}-api-history.ndjson`;
  const writer = await api.prepareTimeline(timeline);
  for (const [index, sample] of result.samples.entries()) writer.add(sample, index + 1);
  await writer.finish(result);
  assert.deepEqual(await api.validateTimeline(timeline), result);
  const samples = [];
  for await (const sample of api.iterateTimelineSamples(timeline)) samples.push(sample);
  assert.deepEqual(samples, result.samples);
  assert.ok((await api.renderTimelineReport(timeline)).includes('RSS'));
  let csv = '';
  for await (const row of api.iterateTimelineCsv(timeline)) csv += row;
  assert.equal(csv.trim().split('\n').length, samples.length + 1);

  const historyDirectory = `${format}-saved-history`;
  const historyEntry = await api.saveHistoryResult(historyDirectory, result, { timeline });
  const history = await api.listHistory(historyDirectory);
  assert.equal(history.length, 1);
  assert.equal(history[0].id, historyEntry.id);
  assert.deepEqual(await api.readHistoryResult(historyDirectory, historyEntry.id), result);
  assert.ok((await api.exportHistoryCsv(history)).includes(historyEntry.id));
  assert.ok(api.renderHistoryEntries(history).includes(historyEntry.id));
  assert.deepEqual(await api.rebuildHistory(historyDirectory), history);

  const observed = await api.observeProcess({ pid, durationMs: 450 }, { intervalMs: 100 }).result;
  assert.equal(observed.observation.reason, 'duration-elapsed');
  assert.equal(Object.hasOwn(observed, 'termination'), false);
  assert.deepEqual(api.parseObservationResult(api.serializeObservationResult(observed)), observed);
  assert.ok(api.renderObservationReport(observed).includes('RSS'));
  assert.equal(api.compareResults(observed, observed).baseline.kind, 'observation');
  process.kill(pid, 0);

  const outputDir = `${format}-api-series`;
  const repeated = await api.repeatCommand(command, {
    runs: 2,
    warmup: 1,
    outputDir,
    runOptions: { stdio: 'quiet' },
  });
  assert.equal(repeated.manifestSaved, true);
  assert.equal(repeated.cliExitCode, 0);
  assert.equal(repeated.result.statistics.durationMs.count, 2);
  assert.deepEqual(api.parseSeries(api.serializeSeries(repeated.result)), repeated.result);
  assert.deepEqual(
    api.parseSeries(await readFile(`${outputDir}/series.json`, 'utf8')),
    repeated.result,
  );
  assert.ok(api.renderSeries(repeated.result).includes('2 measured / 2 requested'));

  const failedDir = `${format}-api-series-failed`;
  const failed = await api.repeatCommand(failingCommand, {
    runs: 3,
    outputDir: failedDir,
    runOptions: { stdio: 'quiet' },
  });
  assert.equal(failed.cliExitCode, 7);
  assert.equal(failed.manifestSaved, true);
  assert.equal(failed.result.completion.reason, 'run-failed');
  assert.equal(failed.result.attempts.length, 1);
  assert.equal(failed.result.statistics.durationMs.count, 0);
  assert.equal(failed.result.statistics.durationMs.excluded, 1);
  assert.deepEqual((await readdir(failedDir)).sort(), ['run-0001.json', 'series.json']);
  assert.deepEqual(
    api.parseSeries(await readFile(`${failedDir}/series.json`, 'utf8')),
    failed.result,
  );
}

const target = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
const exited = once(target, 'exit');
await once(target, 'spawn');
try {
  for (const [format, api] of [
    ['esm', esm],
    ['cjs', cjs],
  ])
    await verifyApi(format, api, target.pid);
  const attached = await cli([
    'attach',
    '--pid',
    String(target.pid),
    '--duration',
    '300',
    '--output',
    'attached.json',
    '--summary',
  ]);
  assert.ok(attached.stderr.includes('duration-elapsed'));
  assert.equal(
    JSON.parse((await cli(['show', 'attached.json', '--format', 'json'])).stdout).kind,
    'observation',
  );
  process.kill(target.pid, 0);
} finally {
  target.kill('SIGTERM');
  await exited;
}

const captured = await cli([
  '--interval',
  '100',
  '--max-samples',
  '2',
  '--top-processes',
  '2',
  '--live',
  '--timeline',
  'cli-history.ndjson',
  '--output',
  'cli-run.json',
  '--quiet-child',
  '--child-stdout',
  'stdout.log',
  '--child-stderr',
  'stderr.log',
  '--summary',
  '--',
  process.execPath,
  '-e',
  'console.log("out"); console.error("err"); setTimeout(() => {}, 600)',
]);
assert.equal(captured.stdout, '');
assert.equal(captured.stderr.includes('\x1b'), false);
assert.equal(await readFile('stdout.log', 'utf8'), 'out\n');
assert.equal(await readFile('stderr.log', 'utf8'), 'err\n');
assert.equal((await stat('stdout.log')).mode & 0o777, 0o600);
const run = JSON.parse(await readFile('cli-run.json', 'utf8'));
assert.ok(run.history.collected > 2);
assert.equal(run.samples.length, 2);
const fullCsv = (await cli(['show', 'cli-history.ndjson', '--format', 'csv'])).stdout;
assert.equal(fullCsv.trim().split('\n').length, run.history.collected + 1);
assert.deepEqual(
  JSON.parse((await cli(['show', 'cli-history.ndjson', '--format', 'json'])).stdout),
  run,
);
const checked = await cli([
  'compare',
  'cli-run.json',
  'cli-run.json',
  '--format',
  'json',
  '--check',
  '--max-duration-increase-ms',
  '0',
]);
assert.equal(JSON.parse(checked.stdout).check.exitCode, 0);
assert.ok(
  (await cli(['compare', 'cli-run.json', 'cli-run.json', '--format', 'markdown'])).stdout.includes(
    '|',
  ),
);
await cli([
  'repeat',
  '--runs',
  '2',
  '--output-dir',
  'cli-series',
  '--quiet-child',
  '--',
  process.execPath,
  '--version',
]);
const series = JSON.parse(
  (await cli(['show', 'cli-series/series.json', '--format', 'json'])).stdout,
);
assert.equal(series.kind, 'series');
assert.equal(series.completion.reason, 'completed');
assert.equal(series.attempts.length, 2);

await assert.rejects(
  cli([
    'repeat',
    '--runs',
    '3',
    '--output-dir',
    'cli-series-failed',
    '--quiet-child',
    '--',
    failingCommand.program,
    ...failingCommand.args,
  ]),
  (error) => error.code === 7,
);
const failedSeries = esm.parseSeries(
  (await cli(['show', 'cli-series-failed/series.json', '--format', 'json'])).stdout,
);
assert.equal(failedSeries.completion.reason, 'run-failed');
assert.equal(failedSeries.completion.exitCode, 7);
assert.equal(failedSeries.attempts.length, 1);
assert.deepEqual((await readdir('cli-series-failed')).sort(), ['run-0001.json', 'series.json']);

async function withDeadline(promise, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), 12000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const interrupted = spawn(
  bin,
  [
    'repeat',
    '--runs',
    '3',
    '--output-dir',
    'cli-series-interrupted',
    '--interval',
    '100',
    '--summary',
    '--',
    process.execPath,
    '-e',
    'console.log("repeat-workload-ready"); setTimeout(() => {}, 15000)',
  ],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);
let interruptedStdout = '';
let interruptedStderr = '';
let markReady;
const ready = new Promise((resolve) => {
  markReady = resolve;
});
interrupted.stdout.setEncoding('utf8').on('data', (chunk) => {
  interruptedStdout += chunk;
  if (interruptedStdout.includes('repeat-workload-ready\n')) markReady();
});
interrupted.stderr.setEncoding('utf8').on('data', (chunk) => {
  interruptedStderr += chunk;
});
const stopped = once(interrupted, 'close');
try {
  await withDeadline(
    Promise.race([
      ready,
      stopped.then(() => {
        throw new Error('Installed repeat exited before workload readiness');
      }),
    ]),
    'Installed repeat did not reach workload readiness',
  );
  assert.equal(interrupted.kill('SIGINT'), true);
  const [code, signal] = await withDeadline(
    stopped,
    'Installed repeat did not finish SIGINT cleanup',
  );
  assert.equal(code, 130, interruptedStderr);
  assert.equal(signal, null);
  const saved = esm.parseSeries(
    (await cli(['show', 'cli-series-interrupted/series.json', '--format', 'json'])).stdout,
  );
  assert.equal(saved.completion.reason, 'interrupted');
  assert.equal(saved.completion.exitCode, 130);
  assert.equal(saved.attempts.length, 1);
  assert.equal(saved.attempts[0].termination.requestedSignal, 'SIGINT');
  const attempt = cjs.parseResult(await readFile('cli-series-interrupted/run-0001.json', 'utf8'));
  assert.equal(attempt.termination.interrupted, true);
  assert.equal(attempt.termination.requestedSignal, 'SIGINT');
  assert.deepEqual((await readdir('cli-series-interrupted')).sort(), [
    'run-0001.json',
    'series.json',
  ]);
} finally {
  if (interrupted.exitCode === null && interrupted.signalCode === null) {
    interrupted.kill('SIGKILL');
    await stopped;
  }
}
