import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

const execFileAsync = promisify(execFile);

async function runGit(args: string[], cwd: string): Promise<void> {
  await execFileAsync('git', args, { cwd });
}

describe('cad agent local run (mock provider)', () => {
  it('runs staged by default, writes artifacts, and applies only on explicit command', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-agent-mock-'));
    await fs.mkdir(path.join(tmpRoot, 'src'), { recursive: true });

    await fs.writeFile(
      path.join(tmpRoot, 'package.json'),
      `${JSON.stringify(
        {
          name: 'cad-agent-mock',
          version: '1.0.0',
          type: 'module',
          scripts: {
            test: 'node -e "process.exit(0)"'
          }
        },
        null,
        2
      )}\n`,
      'utf8'
    );

    await fs.writeFile(
      path.join(tmpRoot, 'src', 'index.ts'),
      'export const meaning = 42;\n',
      'utf8'
    );

    await fs.writeFile(
      path.join(tmpRoot, '.gitignore'),
      ['node_modules/', 'dist/', '.cad/*', '!.cad/project.json', ''].join('\n'),
      'utf8'
    );

    const cli = path.resolve(process.cwd(), 'dist', 'cli.js');

    await runGit(['init'], tmpRoot);
    await runGit(['config', 'user.email', 'test@example.com'], tmpRoot);
    await runGit(['config', 'user.name', 'ContextOS Test'], tmpRoot);

    await runNode([cli, 'init', '--no-index'], { cwd: tmpRoot, timeoutMs: 120_000 });

    await runGit(['add', '-A'], tmpRoot);
    await runGit(['commit', '-m', 'init'], tmpRoot);

    const { stdout } = await runNode(
      [cli, 'agent', 'local', 'run', '--requirement', 'Add a hello helper and export it', '--json'],
      {
        cwd: tmpRoot,
        timeoutMs: 120_000,
        env: {
          ...process.env,
          CAD_LLM_PROVIDER: 'mock',
          CAD_MOCK_LLM_SCENARIO: 'local_agent_smoke_v1'
        }
      }
    );

    const parsed = JSON.parse(stdout) as {
      ok: boolean;
      run_id: string;
      run_dir: string;
      summary: { status: string };
    };

    expect(parsed.ok).toBe(true);
    expect(parsed.run_id.length).toBeGreaterThan(10);
    expect(parsed.summary.status).toBe('completed');

    await fs.access(path.join(parsed.run_dir, 'run.json'));
    await fs.access(path.join(parsed.run_dir, 'events.jsonl'));
    await fs.access(path.join(parsed.run_dir, 'evidence.json'));
    await fs.access(path.join(parsed.run_dir, 'patch.diff'));
    await fs.access(path.join(parsed.run_dir, 'trace.json'));
    await fs.access(path.join(parsed.run_dir, 'budget.json'));
    await fs.access(path.join(parsed.run_dir, 'retrieval.json'));
    await fs.access(path.join(parsed.run_dir, 'cache.json'));
    await fs.access(path.join(parsed.run_dir, 'optimization.json'));

    const indexNext = await fs.readFile(path.join(tmpRoot, 'src', 'index.ts'), 'utf8');
    expect(indexNext).toBe('export const meaning = 42;\n');
    await expect(fs.access(path.join(tmpRoot, 'src', 'hello.ts'))).rejects.toBeDefined();

    const patchDiff = await fs.readFile(path.join(parsed.run_dir, 'patch.diff'), 'utf8');
    expect(patchDiff).toContain("export { hello } from './hello.js';");
    const trace = JSON.parse(
      await fs.readFile(path.join(parsed.run_dir, 'trace.json'), 'utf8')
    ) as {
      mode: string;
      retrieval: { selected_units: number };
      optimization: { recommendations: Array<{ title: string }> };
    };
    expect(trace.mode).toBe('run');
    expect(trace.retrieval.selected_units).toBeGreaterThan(0);
    expect(trace.optimization.recommendations.length).toBeGreaterThan(0);

    const optimizeReport = JSON.parse(
      (
        await runNode([cli, 'optimize', 'report', '--id', parsed.run_id, '--json'], {
          cwd: tmpRoot,
          timeoutMs: 120_000
        })
      ).stdout
    ) as {
      run_id: string;
      report: { recommended_profile: string };
    };
    expect(optimizeReport.run_id).toBe(parsed.run_id);
    expect(optimizeReport.report.recommended_profile).toMatch(/safe|balanced|lean/);

    const queue = JSON.parse(
      (
        await runNode([cli, 'optimize', 'queue', 'list', '--json'], {
          cwd: tmpRoot,
          timeoutMs: 120_000
        })
      ).stdout
    ) as {
      items: Array<{ id: string; status: string; title: string }>;
    };
    expect(queue.items.length).toBeGreaterThan(0);
    expect(queue.items[0]?.status).toBe('open');

    const costProfiles = JSON.parse(
      (
        await runNode([cli, 'cost', 'profiles', '--json'], {
          cwd: tmpRoot,
          timeoutMs: 120_000
        })
      ).stdout
    ) as {
      default_profile: string;
      profiles: Array<{ name: string }>;
    };
    expect(costProfiles.default_profile).toBe('balanced');
    expect(costProfiles.profiles.some((profile) => profile.name === 'lean')).toBe(true);

    const profilePreview = JSON.parse(
      (
        await runNode(
          [
            cli,
            'agent',
            'local',
            'profile',
            '--requirement',
            'Profile a lean run',
            '--cost-profile',
            'lean',
            '--json'
          ],
          {
            cwd: tmpRoot,
            timeoutMs: 120_000
          }
        )
      ).stdout
    ) as {
      budget: { budget_tokens?: number };
    };
    expect(profilePreview.budget.budget_tokens).toBe(8_000);

    await runNode([cli, 'agent', 'local', 'apply', '--id', parsed.run_id, '--yes'], {
      cwd: tmpRoot,
      timeoutMs: 120_000
    });

    const indexApplied = await fs.readFile(path.join(tmpRoot, 'src', 'index.ts'), 'utf8');
    expect(indexApplied).toContain("export { hello } from './hello.js';");
    await fs.access(path.join(tmpRoot, 'src', 'hello.ts'));

    const rerun = JSON.parse(
      (
        await runNode(
          [
            cli,
            'agent',
            'local',
            'run',
            '--requirement',
            'Add a hello helper and export it',
            '--json'
          ],
          {
            cwd: tmpRoot,
            timeoutMs: 120_000,
            env: {
              ...process.env,
              CAD_LLM_PROVIDER: 'mock',
              CAD_MOCK_LLM_SCENARIO: 'local_agent_smoke_v1'
            }
          }
        )
      ).stdout
    ) as {
      ok: boolean;
      summary: { status: string };
    };

    expect(rerun.ok).toBe(true);
    expect(rerun.summary.status).toBe('completed');
  }, 180_000);

  it('falls back to another source file when src/index.ts is absent', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-agent-mock-fallback-'));
    await fs.mkdir(path.join(tmpRoot, 'src'), { recursive: true });

    await fs.writeFile(
      path.join(tmpRoot, 'package.json'),
      `${JSON.stringify(
        {
          name: 'cad-agent-mock-fallback',
          version: '1.0.0',
          type: 'module',
          scripts: {
            test: 'node -e "process.exit(0)"'
          }
        },
        null,
        2
      )}\n`,
      'utf8'
    );

    await fs.writeFile(
      path.join(tmpRoot, 'src', 'cli.ts'),
      'export function main(): void {}\n',
      'utf8'
    );

    await fs.writeFile(
      path.join(tmpRoot, '.gitignore'),
      ['node_modules/', 'dist/', '.cad/*', '!.cad/project.json', ''].join('\n'),
      'utf8'
    );

    const cli = path.resolve(process.cwd(), 'dist', 'cli.js');

    await runGit(['init'], tmpRoot);
    await runGit(['config', 'user.email', 'test@example.com'], tmpRoot);
    await runGit(['config', 'user.name', 'ContextOS Test'], tmpRoot);

    await runNode([cli, 'init', '--no-index'], { cwd: tmpRoot, timeoutMs: 120_000 });

    await runGit(['add', '-A'], tmpRoot);
    await runGit(['commit', '-m', 'init'], tmpRoot);

    const { stdout } = await runNode(
      [cli, 'agent', 'local', 'run', '--requirement', 'Add a hello helper and export it', '--json'],
      {
        cwd: tmpRoot,
        timeoutMs: 120_000,
        env: {
          ...process.env,
          CAD_LLM_PROVIDER: 'mock',
          CAD_MOCK_LLM_SCENARIO: 'local_agent_smoke_v1'
        }
      }
    );

    const parsed = JSON.parse(stdout) as {
      ok: boolean;
      run_id: string;
      run_dir: string;
      summary: { status: string };
    };

    expect(parsed.ok).toBe(true);
    expect(parsed.summary.status).toBe('completed');

    const patchDiff = await fs.readFile(path.join(parsed.run_dir, 'patch.diff'), 'utf8');
    expect(patchDiff).toContain('src/cli.ts');
    expect(patchDiff).toContain("export { hello } from './hello.js';");

    await runNode([cli, 'agent', 'local', 'apply', '--id', parsed.run_id, '--yes'], {
      cwd: tmpRoot,
      timeoutMs: 120_000
    });

    const cliApplied = await fs.readFile(path.join(tmpRoot, 'src', 'cli.ts'), 'utf8');
    expect(cliApplied).toContain("export { hello } from './hello.js';");
    await fs.access(path.join(tmpRoot, 'src', 'hello.ts'));
  }, 180_000);
});
