import fs from 'node:fs/promises';
import path from 'node:path';
import { execShell } from '../local/exec.js';

async function gitStatusPorcelain(projectRoot: string): Promise<string> {
  const res = await execShell('git status --porcelain', { cwd: projectRoot, timeoutMs: 20_000 });
  return res.ok ? res.stdout : '';
}

async function isInsideGitWorkTree(projectRoot: string): Promise<boolean> {
  const res = await execShell('git rev-parse --is-inside-work-tree', {
    cwd: projectRoot,
    timeoutMs: 10_000
  });
  if (!res.ok) return false;
  return res.stdout.trim().toLowerCase() === 'true';
}

export async function applyPatchToGitRoot(options: {
  projectRoot: string;
  patchDiff: string;
  patchDir?: string;
  patchNamePrefix?: string;
  requireClean?: boolean;
  threeWay?: boolean;
}): Promise<{ ok: true; patchPath: string } | { ok: false; error: string; patchPath?: string }> {
  const patchDiff = options.patchDiff ?? '';
  const patchDir =
    options.patchDir ?? path.join(options.projectRoot, '.cad', 'patches');
  const prefix = options.patchNamePrefix ?? 'patch';
  const requireClean = options.requireClean ?? true;

  const insideRepo = await isInsideGitWorkTree(options.projectRoot);

  if (requireClean) {
    if (insideRepo && (await gitStatusPorcelain(options.projectRoot)).trim().length > 0) {
      return {
        ok: false,
        error: 'Project has uncommitted changes; refusing to apply patch to root.'
      };
    }
  }

  await fs.mkdir(patchDir, { recursive: true });
  const patchPath = path.join(patchDir, `${prefix}-${Date.now()}.diff`);
  await fs.writeFile(patchPath, patchDiff, 'utf8');

  const useThreeWay = options.threeWay ?? insideRepo;
  const args = useThreeWay ? `git apply --3way "${patchPath}"` : `git apply "${patchPath}"`;
  const res = await execShell(args, {
    cwd: options.projectRoot,
    timeoutMs: 90_000
  });
  if (!res.ok) {
    return {
      ok: false,
      patchPath,
      error: res.stderr.trim() || res.stdout.trim() || 'git apply failed'
    };
  }
  return { ok: true, patchPath };
}
