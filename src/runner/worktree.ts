import path from 'node:path';
import { createGitWorktree, removeGitWorktree } from '../shared/gitWorktree.js';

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
  return await createGitWorktree({
    projectRoot: options.projectRoot,
    workspaceRoot,
    branch
  });
}

export async function removeRunnerWorktree(options: {
  projectRoot: string;
  workspaceRoot: string;
  branch: string;
}): Promise<void> {
  await removeGitWorktree({
    projectRoot: options.projectRoot,
    workspaceRoot: options.workspaceRoot,
    branch: options.branch
  });
}
