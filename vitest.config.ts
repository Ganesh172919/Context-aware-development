import { defineConfig } from 'vitest/config';

// Notes:
// - On Windows, Vite may call `net use` during safe realpath optimization unless
//   `resolve.preserveSymlinks` is enabled. In restricted sandboxes where process
//   spawning is blocked, that can cause `spawn EPERM` errors.
// - Vitest's default pool may use forks (child processes). Use threads to avoid
//   child process spawning in constrained environments.

export default defineConfig({
  resolve: {
    preserveSymlinks: true
  },
  test: {
    include: ['test/**/*.test.ts'],
    pool: 'threads',
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: [
        'src/analytics/**/*.ts',
        'src/bundle/**/*.ts',
        'src/cad-sdk/contextProvider.ts',
        'src/cloud/cloudClient.ts',
        'src/component-registry/**/*.ts',
        'src/context-engine/*.ts',
        'src/context-engine/embeddings/cache.ts',
        'src/context-engine/embeddings/contextText.ts',
        'src/context-engine/embeddings/hashed.ts',
        'src/context-engine/embeddings/math.ts',
        'src/daemon/**/*.ts',
        'src/decision-recorder/**/*.ts',
        'src/goal-tracker/**/*.ts',
        'src/infra/disasterRecovery.ts',
        'src/infra/multiRegion.ts',
        'src/invariant-guardian/**/*.ts',
        'src/iteration-memory/**/*.ts',
        'src/observability/alertRules.ts',
        'src/observability/dashboardApi.ts',
        'src/observability/sloMonitor.ts',
        'src/planning/**/*.ts',
        'src/plugins/artifactSignature.ts',
        'src/plugins/marketplaceInstaller.ts',
        'src/runtime/**/*.ts',
        'src/security/securityHardening.ts',
        'src/shared/**/*.ts'
      ],
      exclude: [
        'src/cli.ts',
        'src/cli/**',
        'src/cloud/generated/**',
        'src/context-engine/embeddings/providers/**',
        'src/shared/git.ts'
      ],
      thresholds: {
        lines: 70,
        branches: 60,
        functions: 70,
        statements: 70
      }
    }
  }
});
