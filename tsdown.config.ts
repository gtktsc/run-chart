import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    fixedExtension: false,
    clean: true,
    external: ['simple-ascii-chart', 'simple-csv-tools'],
    target: 'node22',
    outputOptions: { exports: 'named' },
  },
  {
    entry: ['src/cli.ts'],
    format: ['esm'],
    dts: false,
    fixedExtension: false,
    clean: false,
    external: ['simple-ascii-chart', 'simple-csv-tools'],
    target: 'node22',
  },
]);
