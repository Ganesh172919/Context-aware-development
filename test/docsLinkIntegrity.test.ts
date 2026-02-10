import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);

async function runNode(args: string[]): Promise<{ stdout: string; stderr: string }> {
  const { stdout, stderr } = await execFileAsync('node', args, {
    cwd: process.cwd(),
    maxBuffer: 10 * 1024 * 1024
  });
  return {
    stdout,
    stderr
  };
}

describe('documentation integrity checks', () => {
  it('has no broken internal markdown links', async () => {
    await expect(runNode(['scripts/docs/check-links.mjs', '--enforce'])).resolves.toBeDefined();
  }, 20000);

  it('has no broken markdown anchors', async () => {
    await expect(runNode(['scripts/docs/check-anchors.mjs', '--enforce'])).resolves.toBeDefined();
  }, 20000);
});
