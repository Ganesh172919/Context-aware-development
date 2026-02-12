import fs from 'node:fs/promises';
import path from 'node:path';

export type CadInvocation = { command: string; args: string[] };

type PathExistsFn = (filePath: string) => Promise<boolean>;

async function defaultPathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export function cadBinaryCandidates(projectRoot: string, platform = process.platform): string[] {
  const distCli = path.join(projectRoot, 'dist', 'cli.js');
  const binDir = path.join(projectRoot, 'node_modules', '.bin');
  const names =
    platform === 'win32' ? ['cad.cmd', 'cad.ps1', 'cad.exe', 'cad'] : ['cad'];
  return [distCli, ...names.map((name) => path.join(binDir, name))];
}

export async function resolveCadFromProjectRoot(options: {
  projectRoot: string;
  configuredCommand?: string;
  platform?: NodeJS.Platform;
  pathExists?: PathExistsFn;
}): Promise<CadInvocation> {
  const configured = options.configuredCommand?.trim();
  if (configured && configured.length > 0) {
    return { command: configured, args: [] };
  }

  const candidates = cadBinaryCandidates(options.projectRoot, options.platform);
  const pathExists = options.pathExists ?? defaultPathExists;

  const distCli = candidates[0];
  if (distCli && (await pathExists(distCli))) {
    return { command: 'node', args: [distCli] };
  }

  for (const candidate of candidates.slice(1)) {
    if (await pathExists(candidate)) {
      return { command: candidate, args: [] };
    }
  }

  throw new Error(
    'cad CLI not found in this project root. Run `npm install` and `npm run build`, or set `contextos.cadCommand` in settings.'
  );
}
