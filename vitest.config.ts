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
      include: ['src/**/*.ts'],
      exclude: ['src/cli.ts', 'src/cli/**', 'src/shared/git.ts'],
      thresholds: {
        lines: 70,
        branches: 60,
        functions: 70,
        statements: 70
      }
    }
  }
});
