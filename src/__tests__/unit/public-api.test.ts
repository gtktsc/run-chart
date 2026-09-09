import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as api from '@run-chart';
import { reportResult } from '@fixtures/report-result';
import type { ObservationResult } from '@model/observation';

describe('public runtime API contract', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-public-api-'));
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it('exports the documented runtime surface without exposing internal dependency seams', () => {
    const functions = [
      'RunChartError',
      'compareResults',
      'exportHistoryCsv',
      'importHistoryArtifact',
      'iterateTimelineCsv',
      'iterateTimelineSamples',
      'listHistory',
      'observeCommand',
      'observeProcess',
      'parseObservationResult',
      'parseResult',
      'parseSeries',
      'prepareTimeline',
      'readHistoryResult',
      'rebuildHistory',
      'renderComparisonResult',
      'renderHistoryEntries',
      'renderObservationReport',
      'renderReport',
      'renderSeries',
      'renderTimelineReport',
      'repeatCommand',
      'runCommand',
      'saveHistoryResult',
      'saveHistorySeries',
      'serializeObservationResult',
      'serializeResult',
      'serializeSeries',
      'validateTimeline',
    ];
    expect(Object.keys(api).sort()).toEqual(
      [
        ...functions,
        'DEFAULT_INTERVAL_MS',
        'DEFAULT_MAX_SAMPLES',
        'DEFAULT_REPORT_WIDTH',
        'ERROR_CODES',
      ].sort(),
    );
    for (const name of functions) expect(typeof api[name as keyof typeof api]).toBe('function');
    expect(api.DEFAULT_INTERVAL_MS).toBe(250);
    expect(api.DEFAULT_MAX_SAMPLES).toBe(20_000);
    expect(api.DEFAULT_REPORT_WIDTH).toBe(80);
    expect(new api.RunChartError(api.ERROR_CODES.IO, 'Cannot write output.')).toMatchObject({
      name: 'RunChartError',
      code: 'ERR_RUN_CHART_IO',
      message: 'Cannot write output.',
    });
  });

  it('round-trips measurements and renders an explicit comparison through package exports', () => {
    const result = reportResult();
    const parsed = api.parseResult(api.serializeResult(result));
    expect(parsed).toEqual(result);
    expect(api.renderReport(parsed, { summary: true })).toContain('example build');
    const comparison = api.compareResults(result, parsed, {
      check: true,
      thresholds: { durationMs: { absolute: 0 } },
    });
    expect(comparison.check.status).toBe('pass');
    expect(JSON.parse(api.renderComparisonResult(comparison, 'json'))).toEqual(comparison);
  });

  it('round-trips non-owning observations without introducing command termination', () => {
    const { termination: _termination, ...measurement } = reportResult();
    const result: ObservationResult = {
      ...measurement,
      kind: 'observation',
      target: { pid: 42, processId: 'a'.repeat(64) },
      observation: { reason: 'duration-elapsed', requestedDurationMs: 1000 },
    };
    expect(api.parseObservationResult(api.serializeObservationResult(result))).toEqual(result);
    expect(api.renderObservationReport(result, { summary: true })).toContain('duration-elapsed');
  });

  it('exposes cancellation before command launch through both command APIs', async () => {
    const command = { program: 'unused', args: [] };
    const options = { signal: AbortSignal.abort() };
    await expect(api.runCommand(command, options)).rejects.toMatchObject({
      code: api.ERROR_CODES.ABORTED,
    });
    const observation = api.observeCommand(command, options);
    await expect(observation.result).rejects.toMatchObject({ code: api.ERROR_CODES.ABORTED });
    expect(await observation.samples[Symbol.asyncIterator]().next()).toMatchObject({ done: true });
  });

  it('rejects invalid existing process targets through the exported observer', async () => {
    const observation = api.observeProcess({ pid: 0, durationMs: 1 });
    await expect(observation.result).rejects.toMatchObject({
      code: api.ERROR_CODES.INVALID_ARGUMENT,
    });
    expect(await observation.samples[Symbol.asyncIterator]().next()).toMatchObject({ done: true });
  });

  it('saves and renders a canceled series without launching a workload', async () => {
    const outputDir = join(directory, 'series');
    const outcome = await api.repeatCommand(
      { program: 'unused', args: [] },
      {
        runs: 1,
        outputDir,
        runOptions: { signal: AbortSignal.abort('SIGINT') },
      },
    );
    expect(outcome).toMatchObject({
      cliExitCode: 130,
      manifestSaved: true,
      result: { attempts: [] },
    });
    expect(await readdir(outputDir)).toEqual(['series.json']);
    expect(api.parseSeries(api.serializeSeries(outcome.result))).toEqual(outcome.result);
    expect(api.renderSeries(outcome.result)).toContain('interrupted; status 130');
  });

  it('writes, validates, iterates, and renders a timeline through the exported file API', async () => {
    const file = join(directory, 'timeline.ndjson');
    const result = reportResult();
    const writer = await api.prepareTimeline(file);
    for (const [index, sample] of result.samples.entries()) writer.add(sample, index + 1);
    await writer.finish(result);
    expect(await api.validateTimeline(file)).toEqual(result);
    const samples = [];
    for await (const sample of api.iterateTimelineSamples(file)) samples.push(sample);
    expect(samples).toEqual(result.samples);
    const csv = [];
    for await (const line of api.iterateTimelineCsv(file)) csv.push(line);
    expect(csv).toHaveLength(result.samples.length + 1);
    expect(csv[0]).toContain('elapsed_ms,interval_ms');
    expect(await api.renderTimelineReport(file)).toContain(
      'Timeline: 5 samples; entire observation window',
    );
  });
});
