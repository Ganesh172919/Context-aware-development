import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveCadFromProjectRoot } from '../context-ide/vscode/src/cadResolution.js';
import { findProjectRoot } from '../context-ide/vscode/src/projectRoot.js';

const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('VS Code extension project root discovery', () => {
  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('walks up to nearest .cad/project.json from nested folders', async () => {
    const projectRoot = await makeTempDir('cad-vscode-root-');
    const nested = path.join(projectRoot, 'packages', 'app', 'src');
    await fs.mkdir(path.join(projectRoot, '.cad'), { recursive: true });
    await fs.mkdir(nested, { recursive: true });
    await fs.writeFile(
      path.join(projectRoot, '.cad', 'project.json'),
      '{ "version": 1 }\n',
      'utf8'
    );

    const resolved = await findProjectRoot(nested);
    expect(resolved).toBe(path.resolve(projectRoot));
  });

  it('falls back to start directory when no manifest exists', async () => {
    const nested = await makeTempDir('cad-vscode-no-manifest-');
    const resolved = await findProjectRoot(nested);
    expect(resolved).toBe(path.resolve(nested));
  });
});

describe('VS Code extension cad resolution', () => {
  it('prefers configured cad command', async () => {
    const resolved = await resolveCadFromProjectRoot({
      projectRoot: '/repo',
      configuredCommand: 'cad-custom',
      pathExists: () => Promise.resolve(false)
    });
    expect(resolved).toEqual({ command: 'cad-custom', args: [] });
  });

  it('uses dist/cli.js when available', async () => {
    const projectRoot = path.resolve('/repo');
    const resolved = await resolveCadFromProjectRoot({
      projectRoot,
      pathExists: (candidate) =>
        Promise.resolve(candidate.replaceAll('\\', '/').endsWith('/dist/cli.js'))
    });
    expect(resolved.command).toBe('node');
    expect(resolved.args).toEqual([path.join(projectRoot, 'dist', 'cli.js')]);
  });

  it('falls back to node_modules/.bin/cad variants', async () => {
    const projectRoot = path.resolve('/repo');
    const resolved = await resolveCadFromProjectRoot({
      projectRoot,
      platform: 'linux',
      pathExists: (candidate) =>
        Promise.resolve(candidate.replaceAll('\\', '/').endsWith('/node_modules/.bin/cad'))
    });
    expect(resolved).toEqual({
      command: path.join(projectRoot, 'node_modules', '.bin', 'cad'),
      args: []
    });
  });

  it('throws when no candidate is available', async () => {
    await expect(
      resolveCadFromProjectRoot({
        projectRoot: '/repo',
        pathExists: () => Promise.resolve(false)
      })
    ).rejects.toThrow('cad CLI not found in this project root');
  });
});
