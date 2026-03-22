import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

type RootPackageJson = {
  workspaces?: string[];
};

async function resolveWorkspacePaths(projectRoot: string): Promise<string[]> {
  const packageJsonPath = path.join(projectRoot, 'package.json');
  const parsed = JSON.parse(await fs.readFile(packageJsonPath, 'utf8')) as RootPackageJson;
  const workspaces = parsed.workspaces ?? [];
  const resolved: string[] = [];

  for (const workspace of workspaces) {
    if (workspace.endsWith('/*')) {
      const baseDir = path.join(projectRoot, workspace.slice(0, -2));
      const entries = await fs.readdir(baseDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isDirectory()) {
          resolved.push(path.join(baseDir, entry.name));
        }
      }
      continue;
    }
    resolved.push(path.join(projectRoot, workspace));
  }

  return resolved.sort();
}

describe('workspace integrity', () => {
  it('keeps every declared workspace backed by a package.json file', async () => {
    const projectRoot = path.resolve(process.cwd());
    const workspacePaths = await resolveWorkspacePaths(projectRoot);

    expect(workspacePaths.length).toBeGreaterThan(0);

    for (const workspacePath of workspacePaths) {
      const packageJsonPath = path.join(workspacePath, 'package.json');
      await expect(fs.access(packageJsonPath)).resolves.toBeUndefined();
    }
  });
});
