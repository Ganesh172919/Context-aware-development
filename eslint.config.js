import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.dirname(fileURLToPath(import.meta.url));

const vitestGlobals = {
  afterAll: 'readonly',
  afterEach: 'readonly',
  beforeAll: 'readonly',
  beforeEach: 'readonly',
  describe: 'readonly',
  expect: 'readonly',
  it: 'readonly',
  vi: 'readonly'
};

const dynamicBoundaryRules = {
  '@typescript-eslint/consistent-type-imports': 'off',
  '@typescript-eslint/no-explicit-any': 'off',
  '@typescript-eslint/no-unsafe-assignment': 'off',
  '@typescript-eslint/no-unsafe-argument': 'off',
  '@typescript-eslint/no-unsafe-call': 'off',
  '@typescript-eslint/no-unsafe-member-access': 'off',
  '@typescript-eslint/no-unsafe-return': 'off',
  '@typescript-eslint/no-unnecessary-type-assertion': 'off',
  '@typescript-eslint/require-await': 'off',
  '@typescript-eslint/no-base-to-string': 'off',
  '@typescript-eslint/restrict-template-expressions': 'off',
  '@typescript-eslint/no-floating-promises': 'off',
  '@typescript-eslint/no-misused-promises': 'off',
  'no-empty': 'off'
};

const legacyAgentRules = {
  ...dynamicBoundaryRules,
  '@typescript-eslint/no-unused-vars': 'off',
  '@typescript-eslint/prefer-promise-reject-errors': 'off',
  'no-useless-escape': 'off'
};

const testRules = {
  '@typescript-eslint/consistent-type-imports': 'off',
  '@typescript-eslint/no-explicit-any': 'off',
  '@typescript-eslint/no-unsafe-assignment': 'off',
  '@typescript-eslint/no-unsafe-member-access': 'off',
  '@typescript-eslint/no-unsafe-argument': 'off',
  '@typescript-eslint/require-await': 'off',
  '@typescript-eslint/no-unused-vars': 'off'
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      'context-ide/vscode/out/**',
      'Context/**',
      'Iterations/**',
      'agent-cognition-research/registries/**',
      'docs/examples/**',
      'docs/experiment-logs/**',
      '.cad/**',
      'cloud/**',
      'website/**',
      'eslint.config.js',
      'scripts/**'
    ]
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    files: ['**/*.{ts,tsx,mts,cts}'],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.eslint.json'],
        tsconfigRootDir: repoRoot
      },
      globals: {
        ...globals.node
      }
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }
      ],
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' }
      ],
      'no-console': 'off'
    }
  },
  {
    files: ['test/**/*.ts'],
    languageOptions: {
      globals: {
        ...vitestGlobals
      }
    },
    rules: testRules
  },
  {
    files: [
      'context-ide/vscode/src/**/*.ts',
      'packages/adapters/**/*.ts',
      'src/cloud/cloudClient.ts',
      'src/context-engine/embeddings/cache.ts',
      'src/context-engine/embeddings/providers/**/*.ts',
      'src/context-engine/incrementalCache.ts',
      'src/core/events/eventBus.ts',
      'src/daemon/daemonServer.ts',
      'src/runner/**/*.ts'
    ],
    rules: dynamicBoundaryRules
  },
  {
    files: ['src/agent/**/*.ts', 'src/cad-sdk/contextProvider.ts', 'src/cli/agentCommands.ts'],
    rules: legacyAgentRules
  },
  {
    files: [
      'src/cli.ts',
      'src/cli/context/embedCommands.ts',
      'src/cli/context/searchCommands.ts',
      'src/cli/daemonCli.ts'
    ],
    rules: {
      '@typescript-eslint/consistent-type-imports': 'off',
      '@typescript-eslint/no-unnecessary-type-assertion': 'off',
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-misused-promises': 'off',
      'no-empty': 'off'
    }
  },
  prettier
);
