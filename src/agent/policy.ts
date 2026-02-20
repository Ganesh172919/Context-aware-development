import path from 'node:path';

export type AgentPolicy = {
  protectedPaths: string[];
  allowedCommandPrefixes: string[];
  maxFilesChanged: number;
  maxTotalBytesWritten: number;
  maxRepairs: number;
};

export const DEFAULT_AGENT_POLICY: AgentPolicy = {
  protectedPaths: [
    '.env',
    '.env.local',
    '.env.production',
    '.env.development',
    '.git/',
    'cloud/supabase/'
  ],
  allowedCommandPrefixes: ['npm ', 'node ', 'git ', 'pnpm ', 'yarn '],
  maxFilesChanged: 40,
  maxTotalBytesWritten: 400_000,
  maxRepairs: 3
};

export function isProtectedPath(relPath: string, policy: AgentPolicy): boolean {
  const normalized = relPath.replaceAll('\\', '/').replace(/^\.\//, '');
  return policy.protectedPaths.some((prefix) => {
    const p = prefix.replaceAll('\\', '/');
    if (p.endsWith('/')) return normalized.startsWith(p);
    return normalized === p || normalized.startsWith(`${p}/`);
  });
}

export function isAllowedCommand(command: string, policy: AgentPolicy): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;
  return policy.allowedCommandPrefixes.some((prefix) => trimmed.startsWith(prefix));
}

export function resolveProjectPath(projectRoot: string, relPath: string): string {
  const safe = relPath.replaceAll('\\', '/').replace(/^\.\//, '');
  const full = path.resolve(projectRoot, safe);
  const rel = path.relative(projectRoot, full);
  if (rel.startsWith('..')) {
    throw new Error(`Path escapes project root: ${relPath}`);
  }
  return full;
}
