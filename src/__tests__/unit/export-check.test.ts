import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

describe('export-check archive preservation', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-exports-test-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each([
    ['success', 0],
    ['pack-failure', 7],
    ['analyzer-failure', 9],
    ['invalid-metadata', 1],
  ] as const)(
    'preserves existing archives and cleans temporary files after %s',
    async (scenario, status) => {
      const script = join(directory, 'scripts/check-exports.mjs');
      const npm = join(directory, 'npm.cjs');
      const analyzer = join(directory, 'node_modules/@arethetypeswrong/cli/dist/index.js');
      const existing = join(directory, 'gtktsc-run-chart-0.1.0.tgz');
      const destinationFile = join(directory, 'destination.txt');
      const analyzedFile = join(directory, 'analyzer-called');
      await mkdir(join(directory, 'scripts'));
      await mkdir(join(directory, 'node_modules/@arethetypeswrong/cli/dist'), { recursive: true });
      await copyFile(resolve(__dirname, '../../../scripts/check-exports.mjs'), script);
      await writeFile(existing, 'existing-archive');
      await writeFile(
        npm,
        `
      const fs = require('node:fs');
      const path = require('node:path');
      const destination = process.argv[process.argv.indexOf('--pack-destination') + 1];
      fs.writeFileSync(${JSON.stringify(destinationFile)}, destination);
      fs.writeFileSync(path.join(destination, 'packed.tgz'), 'new-archive');
      if (${JSON.stringify(scenario)} === 'pack-failure') {
        process.stderr.write('pack-failed\\n');
        process.exit(7);
      }
      process.stdout.write(JSON.stringify(
        ${JSON.stringify(scenario)} === 'invalid-metadata' ? [] : [{ filename: 'packed.tgz' }]
      ));
    `,
      );
      await writeFile(
        analyzer,
        `
      const assert = require('node:assert/strict');
      const fs = require('node:fs');
      assert.equal(process.argv.length, 3);
      assert.equal(fs.readFileSync(process.argv[2], 'utf8'), 'new-archive');
      fs.writeFileSync(${JSON.stringify(analyzedFile)}, 'yes');
      if (${JSON.stringify(scenario)} === 'analyzer-failure') {
        process.stderr.write('analyzer-failed\\n');
        process.exit(9);
      }
      process.stdout.write('analyzed\\n');
    `,
      );

      const result = spawnSync(process.execPath, [script], {
        env: { ...process.env, npm_execpath: npm, TMPDIR: directory },
        encoding: 'utf8',
        timeout: 10000,
      });

      expect(result.error).toBeUndefined();
      expect(result.status).toBe(status);
      expect(await readFile(existing, 'utf8')).toBe('existing-archive');
      const destination = await readFile(destinationFile, 'utf8');
      await expect(stat(destination)).rejects.toMatchObject({ code: 'ENOENT' });
      if (scenario === 'pack-failure' || scenario === 'invalid-metadata')
        await expect(stat(analyzedFile)).rejects.toMatchObject({ code: 'ENOENT' });
      else expect(await readFile(analyzedFile, 'utf8')).toBe('yes');
      if (scenario === 'success') expect(result.stdout).toBe('analyzed\n');
      if (scenario === 'pack-failure') expect(result.stderr).toContain('pack-failed');
      if (scenario === 'analyzer-failure') expect(result.stderr).toContain('analyzer-failed');
      if (scenario === 'invalid-metadata')
        expect(result.stderr).toContain('npm pack did not return a tarball filename.');
    },
  );
});
