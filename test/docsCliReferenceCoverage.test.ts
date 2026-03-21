import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import { runNode } from './helpers/exec.js';

const describeDocs = process.env.CAD_SKIP_DOCS_TESTS === '1' ? describe.skip : describe;

describeDocs('CLI reference coverage', () => {
  it('includes generated help snapshots for graph and plan command groups', async () => {
    await runNode(['scripts/docs/generate-cli-reference.mjs', '--check'], {
      timeoutMs: 60_000
    });
    const raw = await fs.readFile(path.resolve(process.cwd(), 'docs/CLI_REFERENCE.md'), 'utf8');
    expect(raw).toContain('### Help: graph');
    expect(raw).toContain('### Help: plan');
  }, 60_000);
});
