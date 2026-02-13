/**
 * Local retrieval feedback event store.
 *
 * Events are persisted as JSONL under `.cad/feedback/events.jsonl` with:
 * - append-only semantics,
 * - atomic file replacement on write,
 * - size-based rotation safeguards.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { withFileLock } from '../shared/fileLock.js';

const DEFAULT_FEEDBACK_FILE = '.cad/feedback/events.jsonl';
const DEFAULT_ROTATE_MAX_BYTES = 2 * 1024 * 1024;

function fnv1a32(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function hashHex8(text: string): string {
  return fnv1a32(text).toString(16).toUpperCase().padStart(8, '0');
}

const ContextId = z.string().regex(/^CTX-\d{3,}$/, 'Expected CTX-123 id');
const StrategySchema = z.enum(['legacy', 'hybrid-v2', 'adaptive-v1', 'adaptive-v2']);

function validateFeedbackIds(
  value: { accepted_ids: string[]; rejected_ids: string[] },
  ctx: z.RefinementCtx
): void {
  const acceptedSet = new Set(value.accepted_ids);
  if (acceptedSet.size !== value.accepted_ids.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'accepted_ids must be unique'
    });
  }
  const rejectedSet = new Set(value.rejected_ids);
  if (rejectedSet.size !== value.rejected_ids.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'rejected_ids must be unique'
    });
  }
  for (const id of acceptedSet) {
    if (rejectedSet.has(id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `accepted_ids and rejected_ids overlap on ${id}`
      });
      break;
    }
  }
}

export const RetrievalFeedbackEventSchema = z
  .object({
    id: z.string().regex(/^FDB-[A-Z0-9]{8}(?:-\d+)?$/, 'Expected FDB-XXXXXXXX'),
    recorded_at: z.string().datetime({ offset: true }),
    task: z.string().min(1),
    accepted_ids: z.array(ContextId),
    rejected_ids: z.array(ContextId),
    profile: z.string().min(1).optional(),
    strategy: StrategySchema.optional(),
    top_k: z.number().int().positive().optional(),
    notes: z.string().min(1).optional()
  })
  .strict()
  .superRefine((value, ctx) => validateFeedbackIds(value, ctx));

export type RetrievalFeedbackEvent = z.infer<typeof RetrievalFeedbackEventSchema>;

const RetrievalFeedbackInputSchema = z
  .object({
    task: z.string().min(1),
    accepted_ids: z.array(ContextId),
    rejected_ids: z.array(ContextId),
    profile: z.string().min(1).optional(),
    strategy: StrategySchema.optional(),
    top_k: z.number().int().positive().optional(),
    notes: z.string().min(1).optional()
  })
  .strict()
  .superRefine((value, ctx) => validateFeedbackIds(value, ctx));

export type RetrievalFeedbackInput = z.infer<typeof RetrievalFeedbackInputSchema> & {
  strategy?: 'legacy' | 'hybrid-v2' | 'adaptive-v1' | 'adaptive-v2' | undefined;
};

export type FeedbackAggregateMetrics = {
  total_events: number;
  accepted_total: number;
  rejected_total: number;
  acceptance_rate: number;
  by_profile: Record<string, number>;
  by_strategy: Record<string, number>;
  top_accepted: Array<{ id: string; count: number }>;
  top_rejected: Array<{ id: string; count: number }>;
};

export type FeedbackStoreOptions = {
  projectRoot?: string;
  filePath?: string;
  rotateMaxBytes?: number;
};

function resolveFeedbackFile(projectRoot: string, override?: string): string {
  return path.resolve(projectRoot, override ?? DEFAULT_FEEDBACK_FILE);
}

function feedbackLockPath(filePath: string): string {
  return `${filePath}.lock`;
}

function nowStamp(): string {
  return new Date().toISOString();
}

function idForInput(input: RetrievalFeedbackInput, existingIds: Set<string>): string {
  const base = `FDB-${hashHex8(
    JSON.stringify({
      task: input.task.trim(),
      accepted_ids: [...input.accepted_ids].sort(),
      rejected_ids: [...input.rejected_ids].sort(),
      profile: input.profile ?? null,
      strategy: input.strategy ?? null
    })
  )}`;
  if (!existingIds.has(base)) return base;
  let n = 2;
  while (existingIds.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

function parseLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

async function readExistingLines(filePath: string): Promise<string[]> {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return parseLines(raw);
  } catch {
    return [];
  }
}

async function rotateIfNeeded(filePath: string, maxBytes: number): Promise<void> {
  try {
    const stat = await fs.stat(filePath);
    if (stat.size < maxBytes) return;
  } catch {
    return;
  }

  const dir = path.dirname(filePath);
  const base = path.basename(filePath, path.extname(filePath));
  const ext = path.extname(filePath);
  const suffix = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
  const rotated = path.join(dir, `${base}.${suffix}${ext}`);
  await fs.mkdir(dir, { recursive: true });
  await fs.rename(filePath, rotated);
}

export async function readRetrievalFeedbackEvents(
  options?: FeedbackStoreOptions
): Promise<RetrievalFeedbackEvent[]> {
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const filePath = resolveFeedbackFile(projectRoot, options?.filePath);
  const lines = await readExistingLines(filePath);
  const events: RetrievalFeedbackEvent[] = [];
  for (const line of lines) {
    const parsed: unknown = JSON.parse(line);
    const result = RetrievalFeedbackEventSchema.safeParse(parsed);
    if (!result.success) {
      throw new Error(
        `Invalid feedback event in ${path.relative(projectRoot, filePath)}: ${result.error}`
      );
    }
    events.push(result.data);
  }
  return events.sort(
    (a, b) => a.recorded_at.localeCompare(b.recorded_at) || a.id.localeCompare(b.id)
  );
}

export async function recordRetrievalFeedback(
  input: RetrievalFeedbackInput,
  options?: FeedbackStoreOptions
): Promise<RetrievalFeedbackEvent> {
  const normalized = RetrievalFeedbackInputSchema.parse(input);
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const filePath = resolveFeedbackFile(projectRoot, options?.filePath);
  const rotateMaxBytes = options?.rotateMaxBytes ?? DEFAULT_ROTATE_MAX_BYTES;
  if (!Number.isFinite(rotateMaxBytes) || rotateMaxBytes <= 0) {
    throw new Error(`Invalid rotateMaxBytes ${String(rotateMaxBytes)}; expected a positive number`);
  }

  return withFileLock(
    filePath,
    async () => {
      await rotateIfNeeded(filePath, rotateMaxBytes);
      const existingLines = await readExistingLines(filePath);
      const existingEvents: RetrievalFeedbackEvent[] = [];
      for (const line of existingLines) {
        const parsed: unknown = JSON.parse(line);
        const result = RetrievalFeedbackEventSchema.safeParse(parsed);
        if (!result.success) {
          throw new Error(
            `Invalid feedback event in ${path.relative(projectRoot, filePath)}: ${result.error}`
          );
        }
        existingEvents.push(result.data);
      }

      const existingIds = new Set(existingEvents.map((event) => event.id));
      const event: RetrievalFeedbackEvent = RetrievalFeedbackEventSchema.parse({
        id: idForInput(normalized, existingIds),
        recorded_at: nowStamp(),
        task: normalized.task,
        accepted_ids: normalized.accepted_ids,
        rejected_ids: normalized.rejected_ids,
        ...(normalized.profile ? { profile: normalized.profile } : {}),
        ...(normalized.strategy ? { strategy: normalized.strategy } : {}),
        ...(normalized.top_k !== undefined ? { top_k: normalized.top_k } : {}),
        ...(normalized.notes ? { notes: normalized.notes } : {})
      });

      const nextLines = [...existingLines, JSON.stringify(event)];
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await atomicWriteFile(filePath, `${nextLines.join('\n')}\n`, { encoding: 'utf8' });
      return event;
    },
    { lockPath: feedbackLockPath(filePath) }
  );
}

function topCounts(counter: Map<string, number>, limit = 10): Array<{ id: string; count: number }> {
  return [...counter.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([id, count]) => ({ id, count }));
}

export function computeFeedbackAggregateMetrics(
  events: RetrievalFeedbackEvent[]
): FeedbackAggregateMetrics {
  const byProfile: Record<string, number> = {};
  const byStrategy: Record<string, number> = {};
  const acceptedCounter = new Map<string, number>();
  const rejectedCounter = new Map<string, number>();
  let acceptedTotal = 0;
  let rejectedTotal = 0;

  for (const event of events) {
    const profile = event.profile?.trim() || 'unprofiled';
    byProfile[profile] = (byProfile[profile] ?? 0) + 1;
    const strategy = event.strategy ?? 'legacy';
    byStrategy[strategy] = (byStrategy[strategy] ?? 0) + 1;

    for (const id of event.accepted_ids) {
      acceptedCounter.set(id, (acceptedCounter.get(id) ?? 0) + 1);
      acceptedTotal += 1;
    }
    for (const id of event.rejected_ids) {
      rejectedCounter.set(id, (rejectedCounter.get(id) ?? 0) + 1);
      rejectedTotal += 1;
    }
  }

  const denominator = acceptedTotal + rejectedTotal;
  const acceptanceRate = denominator === 0 ? 0 : acceptedTotal / denominator;

  return {
    total_events: events.length,
    accepted_total: acceptedTotal,
    rejected_total: rejectedTotal,
    acceptance_rate: acceptanceRate,
    by_profile: byProfile,
    by_strategy: byStrategy,
    top_accepted: topCounts(acceptedCounter),
    top_rejected: topCounts(rejectedCounter)
  };
}
