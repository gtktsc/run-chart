import { mkdtemp, readdir, readFile, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { prepareRunArtifacts, validateArtifactPaths } from '@cli/artifacts';

describe('run artifacts', () => {
  let directory: string;
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-artifacts-'));
  });
  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  it('rejects colliding output paths through parent aliases before creating files', async () => {
    const alias = join(directory, 'alias');
    await symlink(directory, alias);
    await expect(
      validateArtifactPaths([join(directory, 'file'), join(alias, 'file')]),
    ).rejects.toThrow('Output paths must be different');
    expect(await readdir(directory)).toEqual(['alias']);
  });
  it.each([
    ['Report.json', 'report.json'],
    ['résumé.ndjson', 're\u0301sume\u0301.ndjson'],
  ])('uses actual filesystem name equivalence for %s and %s', async (first, second) => {
    const firstPath = join(directory, first);
    const secondPath = join(directory, second);
    await writeFile(firstPath, 'probe');
    const aliases = await stat(secondPath).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return false;
      },
    );
    await unlink(firstPath);
    if (aliases) {
      await expect(
        prepareRunArtifacts({ output: firstPath, childStdout: secondPath }),
      ).rejects.toThrow('Output paths must be different');
    } else {
      const artifacts = await prepareRunArtifacts({ output: firstPath, childStdout: secondPath });
      await artifacts.result!.publish('separate result');
      await artifacts.dispose(true);
      expect(await readFile(firstPath, 'utf8')).toBe('separate result');
      await unlink(firstPath);
    }
    expect(await readdir(directory)).toEqual([]);
  });

  it('cleans earlier reservations when a later log cannot be opened', async () => {
    const existing = join(directory, 'err.log');
    await writeFile(existing, 'keep');
    await expect(
      prepareRunArtifacts({
        output: join(directory, 'result'),
        childStdout: join(directory, 'out.log'),
        childStderr: existing,
      }),
    ).rejects.toMatchObject({ code: 'ERR_RUN_CHART_FILE_EXISTS' });
    expect(await readdir(directory)).toEqual(['err.log']);
    expect(await readFile(existing, 'utf8')).toBe('keep');
  });
  it('uses explicit files with quiet-child while leaving stdin inherited', async () => {
    const artifacts = await prepareRunArtifacts({
      childStdout: join(directory, 'out.log'),
      quiet: true,
    });
    expect(artifacts.stdio[0]).toBe('inherit');
    expect(typeof artifacts.stdio[1]).toBe('number');
    expect(artifacts.stdio[2]).toBe('ignore');
    await artifacts.dispose();
    await artifacts.dispose();
    expect(await readdir(directory)).toEqual(['out.log']);
  });
});
