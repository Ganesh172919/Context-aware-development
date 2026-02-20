import fs from 'node:fs/promises';
import path from 'node:path';
import { execShell } from '../local/exec.js';

export type WorktreeCreateResult =
  | { ok: true; workspaceRoot: string; branch: string }
  | { ok: false; workspaceRoot: string; branch: string; error: string };

function worktreeRootDir(projectRoot: string): string {
  return path.join(projectRoot, '.cad', 'runner', 'worktrees');
}

export async function createRunnerWorktree(options: {
  projectRoot: string;
  runId: string;
}): Promise<WorktreeCreateResult> {
  const workspaceRoot = path.join(worktreeRootDir(options.projectRoot), options.runId);
  const short = options.runId.replace(/-/g, '').slice(0, 12);
  const branch = `cad-runner/${short}`;

  await fs.mkdir(path.dirname(workspaceRoot), { recursive: true });
  await fs.rm(workspaceRoot, { recursive: true, force: true });

  let res = await execShell(`git worktree add "${workspaceRoot}" -b "${branch}"`, {
    cwd: options.projectRoot,
    timeoutMs: 90_000
  });
  if (!res.ok) {
    // Best-effort cleanup for previous partial runs.
    await execShell(`git worktree remove "${workspaceRoot}" --force`, {
      cwd: options.projectRoot,
      timeoutMs: 60_000
    }).catch(() => undefined);
    await execShell(`git branch -D "${branch}"`, {
      cwd: options.projectRoot,
      timeoutMs: 20_000
    }).catch(() => undefined);
    res = await execShell(`git worktree add "${workspaceRoot}" -b "${branch}"`, {
      cwd: options.projectRoot,
      timeoutMs: 90_000
    });
  }

  if (!res.ok) {
    return {
      ok: false,
      workspaceRoot,
      branch,
      error: res.stderr.trim() || res.stdout.trim() || 'git worktree add failed'
    };
  }

  return { ok: true, workspaceRoot, branch };
}

export async function removeRunnerWorktree(options: {
  projectRoot: string;
  workspaceRoot: string;
  branch: string;
}): Promise<void> {
  await execShell(`git worktree remove "${options.workspaceRoot}" --force`, {
    cwd: options.projectRoot,
    timeoutMs: 90_000
  }).catch(() => undefined);
  await execShell(`git branch -D "${options.branch}"`, {
    cwd: options.projectRoot,
    timeoutMs: 30_000
  }).catch(() => undefined);
  await fs.rm(options.workspaceRoot, { recursive: true, force: true }).catch(() => undefined);
}
