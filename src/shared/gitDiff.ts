import { execShell } from '../local/exec.js';

export async function gitDiffWithUntracked(projectRoot: string): Promise<string> {
  await execShell('git add -N .', { cwd: projectRoot, timeoutMs: 60_000 }).catch(() => undefined);
  const res = await execShell('git diff --no-color', { cwd: projectRoot, timeoutMs: 90_000 });
  await execShell('git reset', { cwd: projectRoot, timeoutMs: 60_000 }).catch(() => undefined);
  return res.ok ? res.stdout : '';
}

