import fs from 'node:fs/promises';
import path from 'node:path';
import { execShell } from '../local/exec.js';

export type GitWorktreeCreateResult =
  | { ok: true; workspaceRoot: string; branch: string }
  | { ok: false; workspaceRoot: string; branch: string; error: string };

export async function createGitWorktree(options: {
  projectRoot: string;
  workspaceRoot: string;
  branch: string;
}): Promise<GitWorktreeCreateResult> {
  await fs.mkdir(path.dirname(options.workspaceRoot), { recursive: true });
  await fs.rm(options.workspaceRoot, { recursive: true, force: true });

  let res = await execShell(`git worktree add "${options.workspaceRoot}" -b "${options.branch}"`, {
    cwd: options.projectRoot,
    timeoutMs: 90_000
  });

  if (!res.ok) {
    // Best-effort cleanup for previous partial runs.
    await execShell(`git worktree remove "${options.workspaceRoot}" --force`, {
      cwd: options.projectRoot,
      timeoutMs: 60_000
    }).catch(() => undefined);
    await execShell(`git branch -D "${options.branch}"`, {
      cwd: options.projectRoot,
      timeoutMs: 20_000
    }).catch(() => undefined);

    res = await execShell(`git worktree add "${options.workspaceRoot}" -b "${options.branch}"`, {
      cwd: options.projectRoot,
      timeoutMs: 90_000
    });
  }

  if (!res.ok) {
    return {
      ok: false,
      workspaceRoot: options.workspaceRoot,
      branch: options.branch,
      error: res.stderr.trim() || res.stdout.trim() || 'git worktree add failed'
    };
  }

  return { ok: true, workspaceRoot: options.workspaceRoot, branch: options.branch };
}

export async function removeGitWorktree(options: {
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

