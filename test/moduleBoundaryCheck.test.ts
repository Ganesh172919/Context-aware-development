/**
 * Tests for the core module boundary checker invariant.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkCoreModuleBoundaries } from '../src/architecture/moduleBoundaryCheck.js';

describe('checkCoreModuleBoundaries', () => {
  it('passes for the repository source tree', async () => {
    const result = await checkCoreModuleBoundaries();
    expect(result.ok).toBe(true);
  });

  it('detects cross-store imports in a temporary repo', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-boundaries-'));
    await fs.mkdir(path.join(tmpRoot, 'src', 'context-engine'), { recursive: true });
    await fs.mkdir(path.join(tmpRoot, 'src', 'goal-tracker'), { recursive: true });

    await fs.writeFile(
      path.join(tmpRoot, 'src', 'context-engine', 'store.ts'),
      "import { x } from '../goal-tracker/model.js';\nexport const y = x;\n",
      'utf8'
    );
    await fs.writeFile(
      path.join(tmpRoot, 'src', 'goal-tracker', 'model.ts'),
      'export const x = 1;\n',
      'utf8'
    );

    const result = await checkCoreModuleBoundaries({ repoRoot: tmpRoot });
    expect(result.ok).toBe(false);
    expect(
      result.violations.some(
        (v) =>
          v.file.includes('src/context-engine/store.ts') &&
          v.reason.includes('context-engine must not import goal-tracker directly')
      )
    ).toBe(true);
  });
});
