import { reportResult } from '@fixtures/report-result';
import type { ObservationResult } from '@model/observation';
import { projectHistoryEntry } from '@services/history/projection';

const reference = { id: 'run-1', artifact: 'runs/run-1.json', sha256: 'a'.repeat(64) };

describe('history projection', () => {
  it('preserves full-run summary evidence after retained samples are discarded', () => {
    const result = reportResult();
    const entry = projectHistoryEntry(
      {
        ...result,
        samples: [],
        history: { ...result.history, retained: 0, dropped: 5 },
        summary: {
          ...result.summary,
          rssAverage: { bytes: 12_345.5, coveredMs: 250, quality: 'partial' },
        },
      },
      { ...reference, seriesId: 'series-1', phase: 'measured', attempt: 2 },
    );
    expect(entry).toMatchObject({
      schemaVersion: 1,
      kind: 'run',
      observedCpuMs: 800,
      averageCpuPercent: 160,
      maxCpuPercent: 240,
      averageRssBytes: 12_345.5,
      maxObservedRssBytes: 48 * 1024 * 1024,
      cpuQuality: 'partial',
      rssQuality: 'partial',
      cpuCoverageRatio: 0.5,
      rssCoverageRatio: 0.25,
      samplesCollected: 5,
      samplesRetained: 0,
      samplesDropped: 5,
      timedOut: null,
      seriesId: 'series-1',
      phase: 'measured',
      attempt: 2,
    });
  });

  it('keeps legacy missing RSS averages and unavailable CPU separate from zero', () => {
    const result = reportResult();
    const entry = projectHistoryEntry(
      { ...result, summary: { ...result.summary, averageCpuPercent: null } },
      reference,
    );
    expect(entry.observedCpuMs).toBeNull();
    expect(entry.averageRssBytes).toBeNull();
    expect(entry.rssCoverageRatio).toBeNull();
    expect(entry.timeline).toBeNull();
    expect(entry.seriesId).toBeNull();
    expect(entry.phase).toBeNull();
    expect(entry.attempt).toBeNull();
  });

  it('keeps observation stop reasons without inventing target termination', () => {
    const { termination: _termination, ...measurements } = reportResult();
    const result: ObservationResult = {
      ...measurements,
      kind: 'observation',
      target: { pid: 123, processId: '123:start' },
      observation: { reason: 'requested-stop', requestedDurationMs: 5000 },
    };
    expect(projectHistoryEntry(result, reference)).toMatchObject({
      kind: 'observation',
      exitCode: null,
      signal: null,
      timedOut: null,
      interrupted: true,
      observationReason: 'requested-stop',
    });
  });
});
