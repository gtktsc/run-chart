describe('release version', () => {
  it('uses the manifest version for CLI help after a version bump', async () => {
    jest.doMock('@package', () => ({ version: '2.3.4-next.5' }));
    try {
      await jest.isolateModulesAsync(async () => {
        const { TOOL_VERSION } = await import('@constants');
        const { helpText } = await import('@cli/help');
        expect(TOOL_VERSION).toBe('2.3.4-next.5');
        expect(helpText()).toContain('run-chart 2.3.4-next.5');
      });
    } finally {
      jest.dontMock('../../../package.json');
    }
  });
});
