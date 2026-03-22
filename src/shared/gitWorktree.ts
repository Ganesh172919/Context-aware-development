import fs from 'node:fs/promises';
import path from 'node:path';
import { execShell } from '../local/exec.js';
import { parseGitStatusPorcelainPaths, tryGetGitStatusPorcelain } from './git.js';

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

  await overlayDirtyWorkingTree({
    projectRoot: options.projectRoot,
    workspaceRoot: options.workspaceRoot
  });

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

function shouldOverlayPath(relPath: string): boolean {
  const normalized = relPath.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!normalized) return false;
  if (normalized === '.git') return false;
  if (normalized.startsWith('.git/')) return false;
  if (normalized === '.cad/agent/worktrees') return false;
  if (normalized.startsWith('.cad/agent/worktrees/')) return false;
  return true;
}

async function overlayDirtyWorkingTree(options: {
  projectRoot: string;
  workspaceRoot: string;
}): Promise<void> {
  const lines = await tryGetGitStatusPorcelain(options.projectRoot);
  if (!lines || lines.length === 0) return;

  const changedPaths = parseGitStatusPorcelainPaths(lines).filter(shouldOverlayPath);
  for (const relPath of changedPaths) {
    const sourcePath = path.join(options.projectRoot, relPath);
    const destPath = path.join(options.workspaceRoot, relPath);
    try {
      const stat = await fs.lstat(sourcePath);
      await fs.mkdir(path.dirname(destPath), { recursive: true });
      if (stat.isDirectory()) {
        await fs.rm(destPath, { recursive: true, force: true }).catch(() => undefined);
        await fs.cp(sourcePath, destPath, { recursive: true, force: true });
        continue;
      }
      await fs.cp(sourcePath, destPath, { force: true, recursive: false });
    } catch {
      await fs.rm(destPath, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
