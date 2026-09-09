import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { RunResult } from '@model';

import { commandArgs, runCli } from './helpers';

describe('real resource observation', () => {
  it.each(['cpu', 'memory', 'tree'])(
    'collects %s workload without asserting host-specific precision',
    async (mode) => {
      const directory = await mkdtemp(join(tmpdir(), 'run-chart-workload-'));
      try {
        const output = join(directory, 'result.json');
        const result = await runCli([
          '--interval',
          '100',
          '--max-samples',
          '3',
          '--output',
          output,
          ...commandArgs(mode),
        ]);
        expect(result.code).toBe(0);
        const saved = JSON.parse(await readFile(output, 'utf8')) as RunResult;
        expect(saved.backend).toBe(process.platform === 'darwin' ? 'darwin-ps' : 'linux-proc');
        expect(saved.history.collected).toBeGreaterThan(3);
        expect(saved.history.retained).toBe(3);
        expect(saved.history.dropped).toBe(saved.history.collected - 3);
        expect(saved.samples).toHaveLength(3);
        expect(saved.summary.maxObservedRssBytes).toBeGreaterThan(0);
        expect(saved.summary.cpuBreakdown?.userMs).toBeGreaterThanOrEqual(0);
        expect(saved.summary.cpuBreakdown?.systemMs).toBeGreaterThanOrEqual(0);
        expect(saved.summary.cpuBreakdown?.coveredMs).toBeGreaterThan(0);
        expect(saved.summary.rssAverage?.bytes).toBeGreaterThan(0);
        expect(saved.summary.rssAverage?.coveredMs).toBeGreaterThan(0);
        expect(saved.summary.collection?.meanDurationMs).toBeGreaterThanOrEqual(0);
        expect(saved.summary.collection?.maxDurationMs).toBeGreaterThanOrEqual(
          saved.summary.collection?.meanDurationMs ?? 0,
        );
        if (mode === 'cpu') expect(saved.summary.maxCpuPercent).toBeGreaterThan(0);
        if (mode === 'memory')
          expect(saved.summary.maxObservedRssBytes).toBeGreaterThan(32 * 1024 * 1024);
        if (mode === 'tree')
          expect(saved.summary.maxObservedProcessCount).toBeGreaterThanOrEqual(3);
        expect(saved.samples[0]?.elapsedMs).toBeGreaterThan(0);
        expect(saved.history.fromElapsedMs).toBe(saved.samples[0]?.elapsedMs);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );
});
