import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readLocalStackState, writeLocalStackState } from '../src/local/stackState.js';

describe('local stack state', () => {
  it('reads legacy state files and applies full/supabase defaults', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-stack-state-'));
    try {
      const filePath = path.join(tempDir, '.cad', 'local', 'stack.json');
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(
        filePath,
        `${JSON.stringify(
          {
            schema_version: 1,
            updated_at: '2026-03-21T12:00:00.000Z',
            web_url: 'http://localhost:3000',
            processes: []
          },
          null,
          2
        )}\n`,
        'utf8'
      );

      const state = await readLocalStackState(tempDir);
      expect(state?.mode).toBe('full');
      expect(state?.backend).toBe('supabase');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('round-trips lite mode state', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-stack-state-lite-'));
    try {
      await writeLocalStackState(tempDir, {
        schema_version: 1,
        updated_at: '2026-03-21T12:00:00.000Z',
        mode: 'lite',
        backend: 'lite',
        web_url: 'http://localhost:3000',
        processes: []
      });

      const state = await readLocalStackState(tempDir);
      expect(state?.mode).toBe('lite');
      expect(state?.backend).toBe('lite');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
