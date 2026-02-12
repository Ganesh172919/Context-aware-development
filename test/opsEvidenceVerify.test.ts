/**
 * CLI integration tests for `cad ops evidence verify`.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCadCli, runNodeExpectFailure } from './helpers/exec.js';

const tempDirs: string[] = [];

async function makeTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-ops-evidence-'));
  tempDirs.push(root);
  return root;
}

async function runCadCliExpectFailure(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const cwd = process.cwd();
  const distCli = path.resolve(cwd, 'dist', 'cli.js');
  try {
    await fs.access(distCli);
    return runNodeExpectFailure([distCli, ...args], { cwd, timeoutMs: 40_000 });
  } catch {
    const tsxCli = path.resolve(cwd, 'node_modules', 'tsx', 'dist', 'cli.mjs');
    return runNodeExpectFailure([tsxCli, 'src/cli.ts', ...args], { cwd, timeoutMs: 40_000 });
  }
}

describe.sequential('cad ops evidence verify', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('verifies a valid manifest and returns command/artifact counts', async () => {
    const root = await makeTempRoot();
    const artifactPath = path.join(root, 'docs', 'eval', 'latest', 'artifact.json');
    const manifestPath = path.join(root, 'docs', 'eval', 'latest', 'evidence-manifest.json');
    await fs.mkdir(path.dirname(artifactPath), { recursive: true });
    await fs.writeFile(
      artifactPath,
      `${JSON.stringify({ generated_at: '2026-02-11T10:00:00.000Z' })}\n`,
      'utf8'
    );

    const manifest = {
      version: 'evidence-manifest.v1',
      generated_at: '2026-02-11T11:00:00.000Z',
      git: { head: 'abc123', dirty: false },
      environment: {
        node: 'v22.14.0',
        platform: 'linux',
        release: '6.8.0',
        arch: 'x64'
      },
      commands: [
        {
          id: 'release_evidence',
          command: 'node scripts/release-evidence.mjs --top-k 10',
          args: { top_k: 10 },
          artifacts: ['docs/eval/latest/artifact.json']
        }
      ],
      artifacts: [{ path: 'docs/eval/latest/artifact.json', size_bytes: 1 }]
    };
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    const res = await runCadCli(
      ['ops', 'evidence', 'verify', '--manifest', manifestPath, '--project-root', root, '--json'],
      { timeoutMs: 40_000 }
    );
    const parsed = JSON.parse(res.stdout) as {
      ok: boolean;
      command_count: number;
      artifact_count: number;
      elapsed_ms: number;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.command_count).toBe(1);
    expect(parsed.artifact_count).toBe(1);
    expect(parsed.elapsed_ms).toBeGreaterThanOrEqual(0);
  });

  it('fails with JSON output when artifact references are missing on disk', async () => {
    const root = await makeTempRoot();
    const manifestPath = path.join(root, 'evidence-manifest.json');
    const manifest = {
      version: 'evidence-manifest.v1',
      generated_at: '2026-02-11T11:00:00.000Z',
      git: { head: 'abc123', dirty: false },
      environment: {
        node: 'v22.14.0',
        platform: 'linux',
        release: '6.8.0',
        arch: 'x64'
      },
      commands: [
        {
          id: 'ctx_eval_all',
          command: 'node scripts/run-retrieval-evals.mjs --mode both --top-k 10',
          args: { mode: 'both', top_k: 10 },
          artifacts: ['docs/eval/latest/missing.json']
        }
      ],
      artifacts: [{ path: 'docs/eval/latest/missing.json', size_bytes: 1 }]
    };
    await fs.writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    const failed = await runCadCliExpectFailure([
      'ops',
      'evidence',
      'verify',
      '--manifest',
      manifestPath,
      '--project-root',
      root,
      '--json'
    ]);
    const parsed = JSON.parse(failed.stdout) as {
      ok: boolean;
      errors: string[];
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.errors.some((item) => item.includes('Missing artifact file'))).toBe(true);
  });
});
