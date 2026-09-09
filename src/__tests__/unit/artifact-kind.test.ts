import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ERROR_CODES } from '@constants';
import { isTimelineFile } from '@services/serialization/artifact-kind';

describe('saved artifact recognition', () => {
  let directory: string;
  let file: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'run-chart-artifact-kind-'));
    file = join(directory, 'artifact');
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each([
    '',
    '{',
    'null',
    'false',
    '42',
    '"run-chart-timeline"',
    '[]',
    '{}',
    '{"kind":"series"}',
    '{"format":"another-format"}',
  ])('does not mistake other file contents for a timeline: %s', async (content) => {
    await writeFile(file, content);
    expect(await isTimelineFile(file)).toBe(false);
  });

  it('recognizes only the first record and leaves full validation to the timeline reader', async () => {
    await writeFile(file, '{"format":"run-chart-timeline"}\ninvalid remaining content');
    expect(await isTimelineFile(file)).toBe(true);
    await writeFile(file, '{}\n{"format":"run-chart-timeline"}');
    expect(await isTimelineFile(file)).toBe(false);
  });

  it('does not read beyond the bounded 4096-byte header window', async () => {
    await writeFile(
      file,
      JSON.stringify({ padding: 'a'.repeat(4096), format: 'run-chart-timeline' }),
    );
    expect(await isTimelineFile(file)).toBe(false);
  });

  it('reports missing input with its path and a stable operational error', async () => {
    await expect(isTimelineFile(file)).rejects.toMatchObject({
      code: ERROR_CODES.IO,
      message: 'Cannot read result file',
      path: file,
    });
  });

  it('rejects a directory before attempting to interpret bytes', async () => {
    await expect(isTimelineFile(directory)).rejects.toMatchObject({
      code: ERROR_CODES.IO,
      message: 'Result input must be a regular file',
      path: directory,
    });
  });
});
