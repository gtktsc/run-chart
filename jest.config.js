import { readFileSync } from 'node:fs';

const { compilerOptions } = JSON.parse(
  readFileSync(new URL('./tsconfig.json', import.meta.url), 'utf8'),
);

const shared = {
  roots: ['<rootDir>/src'],
  testEnvironment: 'node',
  transform: {
    '^.+\\.ts$': [
      'ts-jest',
      {
        tsconfig: {
          ...compilerOptions,
          module: 'CommonJS',
        },
      },
    ],
  },
  moduleNameMapper: {
    '^@run-chart$': '<rootDir>/src/index.ts',
    '^@cli/(.*)$': '<rootDir>/src/cli/$1',
    '^@constants$': '<rootDir>/src/constants/index.ts',
    '^@constants/(.*)$': '<rootDir>/src/constants/$1',
    '^@fixtures/(.*)$': '<rootDir>/src/__tests__/fixtures/$1',
    '^@helpers/(.*)$': '<rootDir>/src/helpers/$1',
    '^@services/(.*)$': '<rootDir>/src/services/$1',
    '^@model$': '<rootDir>/src/types/index.ts',
    '^@model/(.*)$': '<rootDir>/src/types/$1',
    '^@package$': '<rootDir>/package.json',
  },
};

export default {
  collectCoverage: true,
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/__tests__/**',
    '!src/types/**',
    '!src/**/types.ts',
    // The built CLI integration suite exercises this top-level-await launcher.
    '!src/cli.ts',
  ],
  coverageProvider: 'babel',
  coverageDirectory: '<rootDir>/coverage',
  coverageReporters: ['text', 'cobertura', 'json', 'json-summary', 'html'],
  coverageThreshold: {
    global: { statements: 93, branches: 87, functions: 96, lines: 94 },
  },
  projects: [
    { ...shared, displayName: 'unit', testMatch: ['<rootDir>/src/__tests__/unit/**/*.test.ts'] },
    {
      ...shared,
      displayName: 'integration',
      testMatch: ['<rootDir>/src/__tests__/integration/**/*.test.ts'],
      testTimeout: 20000,
    },
  ],
};
