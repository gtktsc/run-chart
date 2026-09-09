import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { createBackend } from '@services/sampling/backends';
import { parsePsOutput, parsePsTime } from '@services/sampling/backends/darwin';
import { createHelperCommands } from '@services/sampling/backends/helpers';
import { createLinuxBackend, parseProcStat } from '@services/sampling/backends/linux';

// Synthetic Linux stat: configurable comm includes whitespace, parentheses, and newline.
const procStat = (
  pid = 10,
  comm = 'test (with) spaces',
  overrides: Record<number, string> = {},
): string => {
  const values: Record<number, string> = {
    3: 'R',
    4: '1',
    5: '10',
    6: '10',
    14: '123',
    15: '45',
    22: '987654321123456789',
    24: '7',
    ...overrides,
  };
  return `${pid} (${comm}) ${Array.from({ length: 50 }, (_, index) => values[index + 3] ?? '0').join(' ')}\n`;
};

describe('Linux proc parsing', () => {
  it('uses configured ticks/pages and preserves exact start identity', () => {
    expect(parseProcStat(procStat(), 250, 16384)).toMatchObject({
      pid: 10,
      ppid: 1,
      pgid: 10,
      cpuTimeMs: 672,
      cpuUserTimeMs: 492,
      cpuSystemTimeMs: 180,
      rssBytes: 114688,
      startId: '987654321123456789',
    });
  });

  it('allows spaces, nested parentheses and newlines inside comm', () => {
    expect(parseProcStat(procStat(10, 'a ) (\n b)'), 100, 4096).cpuTimeMs).toBe(1680);
  });

  it.each(['', '10 missing delimiters', '10 (x) S 1 10', procStat(10, 'x', { 22: 'bad' })])(
    'rejects malformed process identity %#',
    (text) => {
      expect(() => parseProcStat(text, 100, 4096)).toThrow();
    },
  );

  it('preserves the other metric when one counter is malformed or unsafe', () => {
    expect(parseProcStat(procStat(10, 'x', { 14: 'bad' }), 100, 4096)).toMatchObject({
      cpuTimeMs: null,
      cpuUserTimeMs: null,
      cpuSystemTimeMs: 450,
      rssBytes: 28672,
    });
    expect(parseProcStat(procStat(10, 'x', { 24: '-1' }), 100, 4096).rssBytes).toBeNull();
    expect(
      parseProcStat(procStat(10, 'x', { 14: '90071992547409910000000' }), 100, 4096).cpuTimeMs,
    ).toBeNull();
  });

  it('bounds reads and distinguishes disappearing processes, permission, and parser failures', async () => {
    let concurrent = 0;
    let maximum = 0;
    const backend = createLinuxBackend({
      listPids: async () => Array.from({ length: 80 }, (_, index) => String(index + 10)),
      readStat: async (pid) => {
        concurrent += 1;
        maximum = Math.max(maximum, concurrent);
        await Promise.resolve();
        concurrent -= 1;
        if (pid === 11) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
        if (pid === 12) throw Object.assign(new Error('private'), { code: 'EACCES' });
        if (pid === 13) return 'invalid';
        return procStat(pid);
      },
      getconf: async (name) => (name === 'CLK_TCK' ? '250\n' : '16384\n'),
      dispose: async () => {},
    });
    try {
      await backend.preflight();
      const snapshot = await backend.snapshot();
      expect(snapshot.processes).toHaveLength(77);
      expect(snapshot.issues).toEqual([
        { pid: 12, kind: 'permission' },
        { pid: 13, kind: 'parse' },
      ]);
      expect(maximum).toBeLessThanOrEqual(32);
    } finally {
      await backend.dispose();
    }
  });

  it('rejects invalid getconf output during preflight', async () => {
    const backend = createLinuxBackend({
      listPids: async () => [],
      readStat: async (pid) => procStat(pid),
      getconf: async () => 'undefined',
      dispose: async () => {},
    });
    await expect(backend.preflight()).rejects.toMatchObject({ code: 'ERR_RUN_CHART_PREFLIGHT' });
    await backend.dispose();
  });
});

describe('macOS ps parsing', () => {
  it('reads a fixture collected on macOS with explicit columns and C locale', async () => {
    const fixture = await readFile(join(__dirname, '../fixtures/darwin-ps-collected.txt'), 'utf8');
    const result = parsePsOutput(fixture);
    expect(result.issues).toHaveLength(0);
    expect(result.processes).toHaveLength(1);
    expect(result.processes[0]).toMatchObject({
      ppid: 95457,
      cpuTimeMs: 20,
      cpuUserTimeMs: 20,
      cpuSystemTimeMs: 10,
      rssBytes: 1248 * 1024,
    });
  });

  it.each([
    ['0:00.00', 0],
    ['1:02.03', 62030],
    ['105063:35.05', 6303815050],
  ])('parses minutes without hours/days rollover: %s', (text, milliseconds) => {
    expect(parsePsTime(text)).toBe(milliseconds);
  });

  it.each(['', '12', '1:60.00', '1:00', '-1:00.00', '1-12:00:00', '1:00:00.00', '2:01.123'])(
    'rejects invalid CPU time %s',
    (text) => {
      expect(parsePsTime(text)).toBeNull();
    },
  );

  it('preserves metric partiality and attributes malformed records to their PID', () => {
    const result = parsePsOutput(
      '10 1 10 Sun Sep 6 12:35:24 2026 bad 0:00.01 0:00.00 1024 S\n11 malformed\n12 1 10 Sun Sep 6 12:35:24 2026 0:00.01 0:00.01 0:00.00 bad R\n',
    );
    expect(result.processes[0]).toMatchObject({ pid: 10, cpuTimeMs: null, rssBytes: 1048576 });
    expect(result.processes[1]).toMatchObject({ pid: 12, cpuTimeMs: 10, rssBytes: null });
    expect(result.issues.map(({ pid }) => pid)).toEqual([10, 11, 12]);
  });

  it('preserves total CPU and RSS when a component is unreadable', () => {
    const result = parsePsOutput('10 1 10 Sun Sep 6 12:35:24 2026 0:00.03 bad 0:00.01 1024 S\n');
    expect(result.processes[0]).toMatchObject({
      cpuTimeMs: 30,
      cpuUserTimeMs: null,
      cpuSystemTimeMs: 10,
      rssBytes: 1048576,
    });
    expect(result.issues).toEqual([{ pid: 10, kind: 'parse' }]);
  });

  it('rejects invalid calendar dates and ignores empty lines', () => {
    const result = parsePsOutput(
      '\n10 1 10 Sun Feb 31 12:35:24 2026 0:00.01 0:00.01 0:00.00 1024 S\n',
    );
    expect(result.processes).toHaveLength(0);
    expect(result.issues).toEqual([{ pid: 10, kind: 'parse' }]);
  });
});

describe('bounded helper lifecycle', () => {
  it('aborts a resistant helper and waits for its descriptors to close', async () => {
    const commands = createHelperCommands();
    const controller = new AbortController();
    const running = commands.run(
      process.execPath,
      ['-e', "process.on('SIGTERM',()=>{}); setInterval(()=>{},1000)"],
      controller.signal,
    );
    controller.abort();
    await expect(running).rejects.toMatchObject({ name: 'AbortError' });
    await commands.dispose();
  });

  it('times out helpers and rejects new work after disposal', async () => {
    const commands = createHelperCommands(30);
    await expect(
      commands.run(process.execPath, ['-e', 'setInterval(()=>{},1000)']),
    ).rejects.toThrow('timed out');
    await commands.dispose();
    await commands.dispose();
    await expect(commands.run(process.execPath, ['--version'])).rejects.toThrow('disposed');
  });

  it('rejects unsupported platforms without starting OS reads', () => {
    expect(() => createBackend('win32')).toThrow(
      expect.objectContaining({ code: 'ERR_RUN_CHART_UNSUPPORTED_PLATFORM' }),
    );
  });
});
