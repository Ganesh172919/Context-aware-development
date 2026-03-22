import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import type { AgentOptimizationRecommendation } from '../agent/efficiency/index.js';
import type { AgentSession } from '../telemetry/agentSession.js';

const RecommendationStatusSchema = z.enum(['open', 'accepted', 'dismissed']);
const RecommendationSourceKindSchema = z.enum(['run', 'session']);
const RecommendationImpactSchema = z.enum(['low', 'medium', 'high']);

export const RecommendationQueueItemSchema = z
  .object({
    id: z.string().min(1),
    status: RecommendationStatusSchema.default('open'),
    source_kind: RecommendationSourceKindSchema,
    source_id: z.string().min(1),
    created_at: z.string().min(1),
    updated_at: z.string().min(1),
    provider: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    action: z.string().min(1),
    title: z.string().min(1),
    rationale: z.string().min(1),
    impact: RecommendationImpactSchema.default('medium'),
    estimated_token_savings: z.number().int().nonnegative().default(0),
    estimated_cost_savings_usd: z.number().nonnegative().default(0),
    metadata: z.record(z.string(), z.unknown()).default({})
  })
  .strict();

export type RecommendationQueueItem = z.infer<typeof RecommendationQueueItemSchema>;

export const RecommendationQueueStateSchema = z
  .object({
    schema_version: z.literal(1),
    updated_at: z.string().min(1),
    items: z.array(RecommendationQueueItemSchema).default([])
  })
  .strict();

export type RecommendationQueueState = z.infer<typeof RecommendationQueueStateSchema>;

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function nowIso(): string {
  return new Date().toISOString();
}

function queuePath(projectRoot: string): string {
  return path.join(projectRoot, '.cad', 'recommendations', 'queue.json');
}

function toRecommendationId(options: {
  sourceKind: RecommendationQueueItem['source_kind'];
  sourceId: string;
  action: string;
  title: string;
}): string {
  return `rec_${sha256Hex(
    `${options.sourceKind}:${options.sourceId}:${options.action}:${options.title}`
  ).slice(0, 16)}`;
}

async function readQueueState(projectRoot: string): Promise<RecommendationQueueState> {
  try {
    const raw = await fs.readFile(queuePath(projectRoot), 'utf8');
    return RecommendationQueueStateSchema.parse(JSON.parse(raw) as unknown);
  } catch {
    return {
      schema_version: 1,
      updated_at: nowIso(),
      items: []
    };
  }
}

async function writeQueueState(
  projectRoot: string,
  state: RecommendationQueueState
): Promise<void> {
  const filePath = queuePath(projectRoot);
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await atomicWriteFile(filePath, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8' });
}

function impactFromSavings(tokens: number): RecommendationQueueItem['impact'] {
  if (tokens >= 1_500) return 'high';
  if (tokens >= 600) return 'medium';
  return 'low';
}

export async function listRecommendationQueue(
  projectRoot: string,
  options?: { status?: RecommendationQueueItem['status'] }
): Promise<RecommendationQueueItem[]> {
  const state = await readQueueState(projectRoot);
  const filtered = options?.status
    ? state.items.filter((item) => item.status === options.status)
    : state.items;
  const statusRank: Record<RecommendationQueueItem['status'], number> = {
    open: 0,
    accepted: 1,
    dismissed: 2
  };
  return [...filtered].sort(
    (left, right) =>
      statusRank[left.status] - statusRank[right.status] ||
      right.updated_at.localeCompare(left.updated_at) ||
      left.id.localeCompare(right.id)
  );
}

export async function updateRecommendationStatus(options: {
  projectRoot: string;
  id: string;
  status: RecommendationQueueItem['status'];
}): Promise<RecommendationQueueItem | null> {
  const state = await readQueueState(options.projectRoot);
  const index = state.items.findIndex((item) => item.id === options.id.trim());
  if (index < 0) return null;
  const previous = state.items[index]!;
  const nextMetadata = {
    ...(previous.metadata ?? {}),
    last_status_change_at: nowIso(),
    accepted_count:
      options.status === 'accepted'
        ? Number(previous.metadata?.accepted_count ?? 0) + 1
        : Number(previous.metadata?.accepted_count ?? 0),
    dismissed_count:
      options.status === 'dismissed'
        ? Number(previous.metadata?.dismissed_count ?? 0) + 1
        : Number(previous.metadata?.dismissed_count ?? 0)
  };
  const nextItem = RecommendationQueueItemSchema.parse({
    ...previous,
    status: options.status,
    updated_at: nowIso(),
    metadata: nextMetadata
  });
  state.items[index] = nextItem;
  state.updated_at = nextItem.updated_at;
  await writeQueueState(options.projectRoot, state);
  return nextItem;
}

async function upsertQueueItems(
  projectRoot: string,
  items: RecommendationQueueItem[]
): Promise<RecommendationQueueItem[]> {
  if (items.length === 0) return [];
  const state = await readQueueState(projectRoot);
  const byId = new Map(state.items.map((item) => [item.id, item]));
  const inserted: RecommendationQueueItem[] = [];

  for (const item of items) {
    const existing = byId.get(item.id);
    const next = RecommendationQueueItemSchema.parse({
      ...item,
      created_at: existing?.created_at ?? item.created_at,
      status: existing?.status ?? item.status,
      updated_at: nowIso(),
      metadata: {
        ...(existing?.metadata ?? {}),
        ...(item.metadata ?? {})
      }
    });
    byId.set(next.id, next);
    inserted.push(next);
  }

  const nextState: RecommendationQueueState = {
    schema_version: 1,
    updated_at: nowIso(),
    items: [...byId.values()].sort(
      (left, right) =>
        right.updated_at.localeCompare(left.updated_at) || left.id.localeCompare(right.id)
    )
  };
  await writeQueueState(projectRoot, nextState);
  return inserted;
}

export async function upsertRecommendationsFromRun(options: {
  projectRoot: string;
  runId: string;
  provider?: string;
  model?: string;
  recommendations: AgentOptimizationRecommendation[];
}): Promise<RecommendationQueueItem[]> {
  const now = nowIso();
  const items = options.recommendations.map((recommendation) =>
    RecommendationQueueItemSchema.parse({
      id: toRecommendationId({
        sourceKind: 'run',
        sourceId: options.runId,
        action: recommendation.action,
        title: recommendation.title
      }),
      status: 'open',
      source_kind: 'run',
      source_id: options.runId,
      created_at: now,
      updated_at: now,
      ...(options.provider ? { provider: options.provider } : {}),
      ...(options.model ? { model: options.model } : {}),
      action: recommendation.action,
      title: recommendation.title,
      rationale: recommendation.rationale,
      impact: recommendation.impact,
      estimated_token_savings: recommendation.estimated_token_savings,
      estimated_cost_savings_usd: recommendation.estimated_cost_savings_usd,
      metadata: {
        source: 'contextos-local-run'
      }
    })
  );
  return upsertQueueItems(options.projectRoot, items);
}

export async function upsertRecommendationsFromSession(options: {
  projectRoot: string;
  session: AgentSession;
}): Promise<RecommendationQueueItem[]> {
  const recommendations = options.session.recommendations;
  if (recommendations.length === 0) return [];

  const splitSavingsTokens = Math.round(
    (options.session.savings_tokens ?? 0) / Math.max(1, recommendations.length)
  );
  const splitSavingsUsd = Number(
    ((options.session.savings_usd ?? 0) / Math.max(1, recommendations.length)).toFixed(6)
  );
  const now = nowIso();

  const items = recommendations.map((title, index) =>
    RecommendationQueueItemSchema.parse({
      id: toRecommendationId({
        sourceKind: 'session',
        sourceId: options.session.id,
        action: 'imported_recommendation',
        title
      }),
      status: 'open',
      source_kind: 'session',
      source_id: options.session.id,
      created_at: now,
      updated_at: now,
      ...(options.session.provider ? { provider: options.session.provider } : {}),
      ...(options.session.model ? { model: options.session.model } : {}),
      action: 'imported_recommendation',
      title,
      rationale:
        options.session.provider_cache_hint ??
        options.session.top_waste_driver ??
        `Imported from ${options.session.source_type}`,
      impact: impactFromSavings(splitSavingsTokens),
      estimated_token_savings: splitSavingsTokens,
      estimated_cost_savings_usd: splitSavingsUsd,
      metadata: {
        source: 'agent-session.v1',
        source_type: options.session.source_type,
        import_source: options.session.import_source,
        recommendation_index: index
      }
    })
  );

  return upsertQueueItems(options.projectRoot, items);
}
