import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterEach, describe, expect, it } from 'vitest';
import { acquireLease } from '../src/runtime/leases.js';
import { runTsxCli } from './helpers/exec.js';

const tempDirs: string[] = [];

async function createTempRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-leases-'));
  tempDirs.push(root);
  return root;
}

async function runCli(projectRoot: string, args: string[]) {
  return runTsxCli(['--project-root', projectRoot, ...args], {
    cwd: process.cwd(),
    timeoutMs: 30_000
  });
}

describe('leases CLI', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('lists and releases leases by resource id and lease id', async () => {
    const projectRoot = await createTempRoot();
    await acquireLease(
      {
        resource_type: 'task_session',
        resource_id: 'TSK-AAAABBBB',
        owner: 'agent-a'
      },
      { projectRoot }
    );
    const leaseB = await acquireLease(
      {
        resource_type: 'iteration',
        resource_id: 'ITER-001',
        owner: 'agent-a'
      },
      { projectRoot }
    );

    const listed = await runCli(projectRoot, ['leases', 'list', '--json']);
    const json = JSON.parse(listed.stdout) as Array<{ id: string; resource_id: string }>;
    expect(json.length).toBe(2);
    expect(json.some((entry) => entry.resource_id === 'TSK-AAAABBBB')).toBe(true);

    await runCli(projectRoot, ['leases', 'release', 'TSK-AAAABBBB', '--type', 'task_session']);
    const afterResourceRelease = JSON.parse(
      (await runCli(projectRoot, ['leases', 'list', '--json'])).stdout
    ) as Array<{ id: string; resource_id: string }>;
    expect(afterResourceRelease.length).toBe(1);
    expect(afterResourceRelease.some((entry) => entry.resource_id === 'TSK-AAAABBBB')).toBe(false);

    await runCli(projectRoot, ['leases', 'release', leaseB.id]);
    const empty = JSON.parse(
      (await runCli(projectRoot, ['leases', 'list', '--json'])).stdout
    ) as [];
    expect(empty.length).toBe(0);
  }, 40_000);
});
