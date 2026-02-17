import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { withFileLock } from '../shared/fileLock.js';

const DEFAULT_LEASES_DIR = '.cad/leases';

const LeaseIdSchema = z
  .string()
  .regex(/^LSE-[A-Z0-9]{8}(?:-\d+)?$/, 'Expected LSE-XXXXXXXX or LSE-XXXXXXXX-N');
export const LeaseResourceTypeSchema = z.enum(['task_session', 'iteration']);
export type LeaseResourceType = z.infer<typeof LeaseResourceTypeSchema>;

const LeaseResourceIdSchema = z.string().min(1);

export const LeaseSchema = z
  .object({
    id: LeaseIdSchema,
    resource_type: LeaseResourceTypeSchema,
    resource_id: LeaseResourceIdSchema,
    owner: z.string().min(1),
    acquired_at: z.string().datetime({ offset: true }),
    note: z.string().min(1).optional()
  })
  .strict();

export type LeaseRecord = z.infer<typeof LeaseSchema>;

function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hashHex8(text: string): string {
  return fnv1a32(text).toString(16).toUpperCase().padStart(8, '0');
}

function resolveLeasesDir(projectRoot: string, override?: string): string {
  return path.resolve(projectRoot, override ?? DEFAULT_LEASES_DIR);
}

function leasesLockPath(leasesDir: string): string {
  return path.join(leasesDir, '.leases.lock');
}

function leaseFileForResource(
  leasesDir: string,
  type: LeaseResourceType,
  resourceId: string
): string {
  const safeResourceId = resourceId.replaceAll(/[^\w.-]/g, '_');
  return path.join(leasesDir, `${type}.${safeResourceId}.json`);
}

async function listLeaseFiles(leasesDir: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(leasesDir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
      .map((entry) => path.join(leasesDir, entry.name))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

async function readLeaseFile(filePath: string): Promise<LeaseRecord> {
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  return LeaseSchema.parse(parsed);
}

function sortLeases(leases: LeaseRecord[]): LeaseRecord[] {
  return leases
    .slice()
    .sort(
      (left, right) =>
        left.acquired_at.localeCompare(right.acquired_at) || left.id.localeCompare(right.id)
    );
}

export async function listLeases(options?: {
  projectRoot?: string;
  leasesDir?: string;
}): Promise<LeaseRecord[]> {
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const leasesDir = resolveLeasesDir(projectRoot, options?.leasesDir);
  const files = await listLeaseFiles(leasesDir);
  const leases: LeaseRecord[] = [];
  for (const filePath of files) {
    leases.push(await readLeaseFile(filePath));
  }
  return sortLeases(leases);
}

export async function acquireLease(
  input: {
    resource_type: LeaseResourceType;
    resource_id: string;
    owner: string;
    note?: string;
  },
  options?: {
    projectRoot?: string;
    leasesDir?: string;
  }
): Promise<LeaseRecord> {
  const parsedType = LeaseResourceTypeSchema.parse(input.resource_type);
  const parsedResourceId = LeaseResourceIdSchema.parse(input.resource_id);
  const owner = input.owner.trim();
  if (!owner) throw new Error('Lease owner must not be empty');

  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const leasesDir = resolveLeasesDir(projectRoot, options?.leasesDir);
  await fs.mkdir(leasesDir, { recursive: true });

  return withFileLock(
    leasesDir,
    async () => {
      const filePath = leaseFileForResource(leasesDir, parsedType, parsedResourceId);
      try {
        const existing = await readLeaseFile(filePath);
        if (existing.owner !== owner) {
          throw new Error(
            `Lease already held for ${parsedType}:${parsedResourceId} by ${existing.owner}`
          );
        }
        return existing;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw error;
        }
      }

      const lease: LeaseRecord = LeaseSchema.parse({
        id: `LSE-${hashHex8(`${parsedType}:${parsedResourceId}`)}`,
        resource_type: parsedType,
        resource_id: parsedResourceId,
        owner,
        acquired_at: new Date().toISOString(),
        ...(input.note ? { note: input.note } : {})
      });
      await atomicWriteFile(filePath, `${JSON.stringify(lease, null, 2)}\n`, { encoding: 'utf8' });
      return lease;
    },
    { lockPath: leasesLockPath(leasesDir) }
  );
}

export async function releaseLeaseByResource(
  input: {
    resource_type: LeaseResourceType;
    resource_id: string;
  },
  options?: {
    projectRoot?: string;
    leasesDir?: string;
  }
): Promise<boolean> {
  const parsedType = LeaseResourceTypeSchema.parse(input.resource_type);
  const parsedResourceId = LeaseResourceIdSchema.parse(input.resource_id);
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const leasesDir = resolveLeasesDir(projectRoot, options?.leasesDir);
  await fs.mkdir(leasesDir, { recursive: true });
  return withFileLock(
    leasesDir,
    async () => {
      const filePath = leaseFileForResource(leasesDir, parsedType, parsedResourceId);
      try {
        await fs.rm(filePath, { force: false });
        return true;
      } catch {
        return false;
      }
    },
    { lockPath: leasesLockPath(leasesDir) }
  );
}

export async function releaseLeaseById(
  input: { id: string },
  options?: {
    projectRoot?: string;
    leasesDir?: string;
  }
): Promise<boolean> {
  const id = LeaseIdSchema.parse(input.id);
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const leasesDir = resolveLeasesDir(projectRoot, options?.leasesDir);
  await fs.mkdir(leasesDir, { recursive: true });
  return withFileLock(
    leasesDir,
    async () => {
      const files = await listLeaseFiles(leasesDir);
      for (const filePath of files) {
        const lease = await readLeaseFile(filePath);
        if (lease.id !== id) continue;
        await fs.rm(filePath, { force: true });
        return true;
      }
      return false;
    },
    { lockPath: leasesLockPath(leasesDir) }
  );
}
