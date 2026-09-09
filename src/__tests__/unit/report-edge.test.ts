import { ERROR_CODES } from '@constants';
import type { ReportOptions } from '@model';
import { reportResult } from '@fixtures/report-result';
import { safeTerminalText, wrapTerminalText } from '@helpers/terminal-text';
import { minMaxTimeBins } from '@services/reporting/charts';
import { renderReport } from '@services/reporting/render';

const freeze = (value: unknown): void => {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
};

describe('report boundary cases', () => {
  it.each([0, Number.MIN_VALUE, 1e-9, 1e-6, 1e12])(
    'renders finite edge CPU magnitude %p',
    (value) => {
      const result = reportResult();
      const samples = result.samples.map((sample) => ({
        ...sample,
        observedCpuPercent: sample.observedCpuPercent === null ? null : value,
      }));
      const output = renderReport({ ...result, samples }, { width: 48 });
      expect(output).not.toMatch(/NaN|Infinity|undefined/);
      expect(output.split('\n').every((line) => line.length <= 48)).toBe(true);
    },
  );
  it('renders frozen inputs identically across terminal widths without reading the environment', () => {
    const result = reportResult();
    const options = { width: 80, color: true };
    freeze(result);
    freeze(options);
    const original = JSON.stringify(result);
    const plain = renderReport(result, { width: 80 });
    const columns = Object.getOwnPropertyDescriptor(process.stdout, 'columns');
    // The dependency reads columns unconditionally; fixed layout must not depend on its value.
    Object.defineProperty(process.stdout, 'columns', { configurable: true, value: 7 });
    const environment = process.env;
    process.env = new Proxy(environment, {
      get: () => {
        throw new Error('environment read');
      },
    });
    let output: string;
    try {
      output = renderReport(result, options);
    } finally {
      process.env = environment;
      if (columns) Object.defineProperty(process.stdout, 'columns', columns);
      else Reflect.deleteProperty(process.stdout, 'columns');
    }
    expect(output!.replace(/\x1b\[[0-9;]*m/g, '')).toBe(plain);
    expect(JSON.stringify(result)).toBe(original);
  });

  it('stays within every supported width with very large values and elapsed times', () => {
    const base = reportResult();
    const result = {
      ...base,
      durationMs: Number.MAX_SAFE_INTEGER,
      samples: base.samples.map((sample, index) => ({
        ...sample,
        elapsedMs: (index / 4) * Number.MAX_SAFE_INTEGER,
        observedCpuPercent: sample.observedCpuPercent === null ? null : Number.MAX_SAFE_INTEGER,
        observedRssBytes: sample.observedRssBytes === null ? null : Number.MAX_SAFE_INTEGER,
      })),
    };
    const overflow: number[] = [];
    for (let width = 20; width <= 240; width++) {
      const output = renderReport(result, { width });
      if (output.split('\n').some((line) => line.length > width)) overflow.push(width);
    }
    expect(overflow).toEqual([]);
  });

  it('keeps CJK and emoji labels within narrow terminal columns', () => {
    expect(wrapTerminalText('界'.repeat(20), 20).split('\n')).toEqual([
      '界'.repeat(10),
      '界'.repeat(10),
    ]);
    expect(wrapTerminalText('😀'.repeat(20), 20).split('\n')).toEqual([
      '😀'.repeat(10),
      '😀'.repeat(10),
    ]);
  });

  it.each([null, [], 'wide', 20, { width: null }, { color: null }])(
    'rejects malformed options %p with a stable error',
    (options) => {
      expect(() => renderReport(reportResult(), options as ReportOptions)).toThrow(
        expect.objectContaining({ code: ERROR_CODES.INVALID_ARGUMENT }),
      );
    },
  );

  it('bounds reduction output while preserving extrema and every gap boundary', () => {
    const points = Array.from(
      { length: 100_000 },
      (_, index) => [index, index % 7 === 0 ? null : index % 997] as const,
    );
    const reduced = minMaxTimeBins(points, 40);
    expect(reduced.length).toBeLessThanOrEqual(8 * 40 + 3);
    expect(Math.max(...reduced.map((point) => point[1] ?? 0))).toBe(996);
    for (let index = 1; index < reduced.length; index++) {
      const before = reduced[index - 1]!;
      const after = reduced[index]!;
      if (before[1] !== null && after[1] !== null)
        expect(Math.floor(after[0] / 7)).toBe(Math.floor(before[0] / 7));
    }
  });

  it('never leaves terminal controls after mixed malformed escape sequences', () => {
    const controls = Array.from({ length: 160 }, (_, index) => String.fromCharCode(index)).join('');
    const safe = safeTerminalText(
      `${controls}\x1b[2J\x1b]52;c;secret\x07\x1bPdata\x1b\\\x1b(Btext\u202e`,
    );
    expect(safe).not.toMatch(/[\x00-\x1f\x7f-\x9f\u202e]/);
    expect(safeTerminalText('\x1b]52;c;secret\x07visible')).toBe('visible');
  });
});
