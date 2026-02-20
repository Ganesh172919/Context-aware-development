import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';

export const LocalStackProcessSchema = z
  .object({
    name: z.string().min(1),
    pid: z.number().int().positive(),
    cwd: z.string().min(1),
    command: z.string().min(1),
    started_at: z.string().min(1),
    log_path: z.string().min(1)
  })
  .strict();

export type LocalStackProcess = z.infer<typeof LocalStackProcessSchema>;

export const LocalStackStateSchema = z
  .object({
    schema_version: z.literal(1),
    updated_at: z.string().min(1),
    web_url: z.string().min(1).optional(),
    processes: z.array(LocalStackProcessSchema)
  })
  .strict();

export type LocalStackState = z.infer<typeof LocalStackStateSchema>;

export function localStackStatePath(projectRoot: string): string {
  return path.join(projectRoot, '.cad', 'local', 'stack.json');
}

export async function readLocalStackState(projectRoot: string): Promise<LocalStackState | null> {
  const filePath = localStackStatePath(projectRoot);
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    const json = JSON.parse(raw) as unknown;
    const parsed = LocalStackStateSchema.safeParse(json);
    if (!parsed.success) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

export async function writeLocalStackState(
  projectRoot: string,
  state: LocalStackState
): Promise<void> {
  const filePath = localStackStatePath(projectRoot);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await atomicWriteFile(filePath, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8' });
}
