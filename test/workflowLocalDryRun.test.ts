import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

describe('cad workflow run-due (local mode)', () => {
  it('returns due schedules in dry-run mode without executing', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-workflow-'));
    const cadDir = path.join(tmpRoot, '.cad');
    await fs.mkdir(cadDir, { recursive: true });

    const now = new Date();
    const scheduleId = randomUUID();
    const state = {
      schema_version: 1 as const,
      schedules: [
        {
          id: scheduleId,
          name: 'daily-smoke',
          requirement: 'Run a local workflow smoke test',
          cadence: 'daily',
          project_id: null,
          enabled: true,
          next_run_at: new Date(now.getTime() - 60_000).toISOString(),
          last_run_at: null,
          created_at: now.toISOString(),
          updated_at: now.toISOString()
        }
      ]
    };
    await fs.writeFile(
      path.join(cadDir, 'workflow-schedules.json'),
      `${JSON.stringify(state, null, 2)}\n`,
      'utf8'
    );

    const cli = path.resolve(process.cwd(), 'dist', 'cli.js');
    const { stdout } = await runNode(
      [cli, 'workflow', 'run-due', '--mode', 'local', '--dry-run', '--json'],
      { cwd: tmpRoot, timeoutMs: 60_000 }
    );

    const parsed = JSON.parse(stdout) as {
      dry_run: boolean;
      due_count: number;
      schedules: Array<{ id: string }>;
    };
    expect(parsed.dry_run).toBe(true);
    expect(parsed.due_count).toBe(1);
    expect(parsed.schedules[0]?.id).toBe(scheduleId);
  });
});
