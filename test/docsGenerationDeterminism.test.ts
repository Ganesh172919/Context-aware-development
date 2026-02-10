import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

async function runGenerateCheck(): Promise<void> {
  await execFileAsync('node', ['scripts/docs/generate-all.mjs', '--check'], {
    cwd: process.cwd(),
    maxBuffer: 10 * 1024 * 1024
  });
}

describe('generated docs determinism', () => {
  it('requires no generated-doc updates on repeated checks', async () => {
    await expect(runGenerateCheck()).resolves.toBeUndefined();
    await expect(runGenerateCheck()).resolves.toBeUndefined();
  }, 30000);
});
