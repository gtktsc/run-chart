import { reportResult } from '@fixtures/report-result';
import { serializeSamplesCsv } from '@services/serialization/csv';

describe('retained sample CSV', () => {
  it('writes raw numeric units, quality and empty unavailable cells with stable columns', () => {
    const result = reportResult();
    const output = serializeSamplesCsv({
      ...result,
      samples: [
        result.samples[0]!,
        {
          ...result.samples[1]!,
          cpuBreakdown: { userPercent: 200, systemPercent: 40, quality: 'complete' },
        },
      ],
    });
    expect(output).toBe(
      'elapsed_ms,interval_ms,cpu_percent,user_cpu_percent,system_cpu_percent,rss_bytes,process_count,collection_duration_ms,scheduling_delay_ms,cpu_quality,cpu_breakdown_quality,rss_quality\n' +
        '0,,,,,16777216,2,2,0,unavailable,unavailable,complete\n' +
        '250,250,240,200,40,33554432,2,2,0,complete,complete,complete\n',
    );
  });

  it('exports only retained samples and never embeds public labels or unknown execution fields', () => {
    const result = reportResult();
    const input = {
      ...result,
      commandLabel: '=secret,"label"\n',
      env: { SECRET: 'secret environment' },
      args: ['private argument'],
      samples: result.samples.slice(-2),
      history: { collected: 5, retained: 2, dropped: 3, fromElapsedMs: 750, toElapsedMs: 1000 },
    };
    const before = JSON.stringify(input);
    const output = serializeSamplesCsv(input);
    expect(output.trimEnd().split('\n')).toHaveLength(3);
    expect(output.split('\n')[1]).toMatch(/^750,/);
    expect(output).not.toMatch(/secret|label|private|undefined|null/);
    expect(JSON.stringify(input)).toBe(before);
    expect(serializeSamplesCsv({ ...result, samples: [] }).split('\n')).toHaveLength(2);
  });
});
