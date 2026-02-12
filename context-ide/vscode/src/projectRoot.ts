import fs from 'node:fs/promises';
import path from 'node:path';

export const PROJECT_MANIFEST_RELATIVE_PATH = '.cad/project.json';

type PathExistsFn = (filePath: string) => Promise<boolean>;

async function defaultPathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function findProjectRoot(
  startDir: string,
  options?: {
    manifestRelativePath?: string;
    pathExists?: PathExistsFn;
  }
): Promise<string> {
  const pathExists = options?.pathExists ?? defaultPathExists;
  const manifestRelativePath = options?.manifestRelativePath ?? PROJECT_MANIFEST_RELATIVE_PATH;
  const initial = path.resolve(startDir);
  let current = initial;
  while (true) {
    const manifestPath = path.resolve(current, ...manifestRelativePath.split('/'));
    if (await pathExists(manifestPath)) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return initial;
    }
    current = parent;
  }
}

