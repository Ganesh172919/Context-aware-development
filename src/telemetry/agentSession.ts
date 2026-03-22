import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import type { AgentRunSummary } from '../agent/runSchema.js';
import type { AgentRunTrace } from '../agent/efficiency/index.js';

const IsoDateTimeSchema = z.string().min(1);

export const AgentSessionSourceTypeSchema = z.enum([
  'contextos',
  'claude_code',
  'codex_cli',
  'github_copilot_cli',
  'cursor_cli',
  'custom'
]);

export type AgentSessionSourceType = z.infer<typeof AgentSessionSourceTypeSchema>;

export const AgentSessionStatusSchema = z.enum([
  'running',
  'completed',
  'failed',
  'canceled',
  'unknown'
]);

export type AgentSessionStatus = z.infer<typeof AgentSessionStatusSchema>;

export const AgentSessionTokenUsageSchema = z
  .object({
    input_tokens: z.number().int().nonnegative(),
    output_tokens: z.number().int().nonnegative(),
    total_tokens: z.number().int().nonnegative(),
    cached_tokens: z.number().int().nonnegative().default(0),
    tool_definition_tokens: z.number().int().nonnegative().default(0),
    mcp_output_tokens: z.number().int().nonnegative().default(0)
  })
  .strict();

export type AgentSessionTokenUsage = z.infer<typeof AgentSessionTokenUsageSchema>;

export const AgentSessionArtifactSchema = z
  .object({
    kind: z.string().min(1),
    path: z.string().min(1),
    summary: z.string().min(1).optional()
  })
  .strict();

export type AgentSessionArtifact = z.infer<typeof AgentSessionArtifactSchema>;

export const AgentSessionWasteEntrySchema = z
  .object({
    category: z.string().min(1),
    label: z.string().min(1),
    tokens: z.number().int().nonnegative().optional()
  })
  .strict();

export type AgentSessionWasteEntry = z.infer<typeof AgentSessionWasteEntrySchema>;

export const AgentSessionSchema = z
  .object({
    schema_version: z.literal('agent-session.v1'),
    id: z.string().min(1),
    title: z.string().min(1),
    source_type: AgentSessionSourceTypeSchema,
    import_source: z.string().min(1),
    status: AgentSessionStatusSchema.default('unknown'),
    created_at: IsoDateTimeSchema,
    updated_at: IsoDateTimeSchema,
    started_at: IsoDateTimeSchema.optional(),
    completed_at: IsoDateTimeSchema.optional(),
    requirement: z.string().min(1).optional(),
    provider: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    prompt_fingerprint: z.string().min(8).optional(),
    subagent_count: z.number().int().nonnegative().default(0),
    provider_cache_hint: z.string().min(1).optional(),
    token_usage: AgentSessionTokenUsageSchema,
    cost_usd: z.number().nonnegative().optional(),
    savings_tokens: z.number().int().nonnegative().optional(),
    savings_usd: z.number().nonnegative().optional(),
    top_waste_driver: z.string().min(1).optional(),
    waste_taxonomy: z.array(AgentSessionWasteEntrySchema).default([]),
    recommendations: z.array(z.string().min(1)).default([]),
    artifacts: z.array(AgentSessionArtifactSchema).default([]),
    metadata: z.record(z.string(), z.unknown()).default({})
  })
  .strict();

export type AgentSession = z.infer<typeof AgentSessionSchema>;

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function toPosixPath(p: string): string {
  return p.replaceAll('\\', '/');
}

function getString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function getFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function getObject(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function pickString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = getString(record[key]);
    if (value) return value;
  }
  return undefined;
}

function pickNumber(
  record: Record<string, unknown>,
  keys: readonly string[],
  fallback = 0
): number {
  for (const key of keys) {
    const value = getFiniteNumber(record[key]);
    if (value !== undefined) return Math.max(0, Math.round(value));
  }
  return fallback;
}

function detectSourceType(value: string): AgentSessionSourceType {
  const normalized = value.trim().toLowerCase();
  if (normalized.includes('claude')) return 'claude_code';
  if (normalized.includes('codex')) return 'codex_cli';
  if (normalized.includes('copilot')) return 'github_copilot_cli';
  if (normalized.includes('cursor')) return 'cursor_cli';
  if (normalized.includes('contextos')) return 'contextos';
  return 'custom';
}

function normalizeWasteCategory(label: string | undefined): string | undefined {
  const normalized = label?.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized.includes('context')) return 'context';
  if (normalized.includes('planning') || normalized.includes('system')) return 'prompt_overhead';
  if (normalized.includes('cache')) return 'cached_tokens';
  if (normalized.includes('tool')) return 'tool_definition';
  if (normalized.includes('mcp')) return 'mcp_output';
  if (normalized.includes('subagent') || normalized.includes('delegate')) return 'subagent_fanout';
  if (normalized.includes('output') || normalized.includes('completion')) return 'output';
  return 'other';
}

function agentSessionsDir(projectRoot: string): string {
  return path.join(projectRoot, '.cad', 'telemetry', 'sessions');
}

export function agentSessionPath(projectRoot: string, sessionId: string): string {
  return path.join(agentSessionsDir(projectRoot), `${sessionId}.json`);
}

export async function writeAgentSession(projectRoot: string, session: AgentSession): Promise<void> {
  const parsed = AgentSessionSchema.parse(session);
  const outPath = agentSessionPath(projectRoot, parsed.id);
  await fs.mkdir(path.dirname(outPath), { recursive: true });
  await atomicWriteFile(outPath, `${JSON.stringify(parsed, null, 2)}\n`, { encoding: 'utf8' });
}

export async function readAgentSession(
  projectRoot: string,
  sessionId: string
): Promise<AgentSession | null> {
  try {
    const raw = await fs.readFile(agentSessionPath(projectRoot, sessionId), 'utf8');
    const parsed = AgentSessionSchema.safeParse(JSON.parse(raw) as unknown);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function listAgentSessions(projectRoot: string): Promise<AgentSession[]> {
  let entries: Array<{ name: string; isFile: boolean }> = [];
  try {
    entries = (await fs.readdir(agentSessionsDir(projectRoot), { withFileTypes: true })).map(
      (entry) => ({
        name: entry.name,
        isFile: entry.isFile()
      })
    );
  } catch {
    return [];
  }

  const sessions: AgentSession[] = [];
  for (const entry of entries) {
    if (!entry.isFile || !entry.name.endsWith('.json')) continue;
    try {
      const raw = await fs.readFile(path.join(agentSessionsDir(projectRoot), entry.name), 'utf8');
      const parsed = AgentSessionSchema.safeParse(JSON.parse(raw) as unknown);
      if (parsed.success) sessions.push(parsed.data);
    } catch {
      // Skip malformed telemetry artifacts.
    }
  }

  return sessions.sort(
    (left, right) =>
      right.updated_at.localeCompare(left.updated_at) || left.id.localeCompare(right.id)
  );
}

function normalizeStatus(value: string | undefined): AgentSessionStatus {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'running') return 'running';
  if (normalized === 'completed' || normalized === 'success' || normalized === 'succeeded')
    return 'completed';
  if (normalized === 'failed' || normalized === 'error') return 'failed';
  if (normalized === 'canceled' || normalized === 'cancelled') return 'canceled';
  return 'unknown';
}

export function createImportedAgentSession(options: {
  raw: unknown;
  filePath: string;
  sourceHint?: string;
  now?: string;
}): AgentSession {
  const parsedNative = AgentSessionSchema.safeParse(options.raw);
  if (parsedNative.success) {
    return {
      ...parsedNative.data,
      updated_at: options.now ?? parsedNative.data.updated_at
    };
  }

  const record = getObject(options.raw) ?? {};
  const usage =
    getObject(record.token_usage) ??
    getObject(record.usage) ??
    getObject(record.metrics) ??
    getObject(record.summary) ??
    {};
  const sourceValue =
    options.sourceHint ??
    pickString(record, ['source_type', 'source', 'tool', 'app', 'client']) ??
    path.basename(options.filePath);
  const sourceType = detectSourceType(sourceValue);
  const provider =
    pickString(record, ['provider']) ??
    pickString(usage, ['provider']) ??
    pickString(record, ['model_provider']);
  const model = pickString(record, ['model']) ?? pickString(record, ['model_name']);
  const requirement =
    pickString(record, ['requirement', 'task', 'prompt', 'title']) ??
    pickString(getObject(record.metadata) ?? {}, ['requirement', 'task', 'prompt']);
  const inputTokens = pickNumber(usage, ['input_tokens', 'prompt_tokens', 'input', 'prompt'], 0);
  const outputTokens = pickNumber(
    usage,
    ['output_tokens', 'completion_tokens', 'output', 'completion'],
    0
  );
  const cachedTokens = pickNumber(usage, ['cached_tokens', 'cache_tokens'], 0);
  const toolDefinitionTokens = pickNumber(usage, ['tool_definition_tokens', 'tool_tokens'], 0);
  const mcpOutputTokens = pickNumber(usage, ['mcp_output_tokens', 'mcp_tokens'], 0);
  const totalTokens =
    pickNumber(usage, ['total_tokens', 'tokens_total'], inputTokens + outputTokens) ||
    inputTokens + outputTokens;
  const sourceMeta = getObject(record.metadata) ?? {};
  const idSeed = JSON.stringify({
    file: path.resolve(options.filePath),
    raw: options.raw
  });
  const id = `session_${sha256Hex(idSeed).slice(0, 16)}`;
  const importSource = toPosixPath(path.resolve(options.filePath));
  const now = options.now ?? new Date().toISOString();
  const topWasteDriver = pickString(record, ['top_waste_driver']);
  const wasteTaxonomy = topWasteDriver
    ? [
        {
          category: normalizeWasteCategory(topWasteDriver) ?? 'other',
          label: topWasteDriver
        }
      ]
    : [];

  return AgentSessionSchema.parse({
    schema_version: 'agent-session.v1',
    id,
    title:
      pickString(record, ['title', 'name']) ??
      `${sourceType.replaceAll('_', ' ')} session ${id.slice(-6)}`,
    source_type: sourceType,
    import_source: importSource,
    status: normalizeStatus(
      pickString(record, ['status']) ?? pickString(sourceMeta, ['status']) ?? 'unknown'
    ),
    created_at:
      pickString(record, ['created_at', 'timestamp', 'started_at']) ??
      pickString(sourceMeta, ['created_at']) ??
      now,
    updated_at:
      pickString(record, ['updated_at', 'completed_at', 'timestamp']) ??
      pickString(sourceMeta, ['updated_at']) ??
      now,
    ...(pickString(record, ['started_at'])
      ? { started_at: pickString(record, ['started_at']) }
      : {}),
    ...(pickString(record, ['completed_at'])
      ? { completed_at: pickString(record, ['completed_at']) }
      : {}),
    ...(requirement ? { requirement } : {}),
    ...(provider ? { provider } : {}),
    ...(model ? { model } : {}),
    ...(pickString(record, ['prompt_fingerprint'])
      ? { prompt_fingerprint: pickString(record, ['prompt_fingerprint']) }
      : {}),
    subagent_count: pickNumber(record, ['subagent_count', 'delegates', 'subagents'], 0),
    ...(pickString(record, ['provider_cache_hint'])
      ? { provider_cache_hint: pickString(record, ['provider_cache_hint']) }
      : {}),
    token_usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: totalTokens,
      cached_tokens: cachedTokens,
      tool_definition_tokens: toolDefinitionTokens,
      mcp_output_tokens: mcpOutputTokens
    },
    ...(getFiniteNumber(record.cost_usd) !== undefined
      ? { cost_usd: Math.max(0, getFiniteNumber(record.cost_usd) ?? 0) }
      : {}),
    ...(getFiniteNumber(record.savings_tokens) !== undefined
      ? { savings_tokens: Math.max(0, Math.round(getFiniteNumber(record.savings_tokens) ?? 0)) }
      : {}),
    ...(getFiniteNumber(record.savings_usd) !== undefined
      ? { savings_usd: Math.max(0, getFiniteNumber(record.savings_usd) ?? 0) }
      : {}),
    ...(topWasteDriver ? { top_waste_driver: topWasteDriver } : {}),
    waste_taxonomy: wasteTaxonomy,
    recommendations: Array.isArray(record.recommendations)
      ? record.recommendations
          .map((item) => getString(item))
          .filter((item): item is string => Boolean(item))
      : [],
    artifacts: [],
    metadata: {
      imported_with: 'compatibility-mapper.v1',
      source_hint: sourceValue,
      ...(model ? { imported_model: model } : {})
    }
  });
}

export function buildAgentSessionFromLocalRun(options: {
  projectRoot: string;
  summary: AgentRunSummary;
  trace: AgentRunTrace;
}): AgentSession {
  const totalTokens =
    options.trace.prompt.token_usage.actual_total_tokens ??
    options.trace.prompt.token_usage.estimated_total_tokens;
  const inputTokens =
    options.trace.prompt.token_usage.actual_input_tokens ??
    options.trace.prompt.token_usage.estimated_input_tokens;
  const outputTokens =
    options.trace.prompt.token_usage.actual_output_tokens ??
    options.trace.prompt.token_usage.estimated_output_tokens;

  return AgentSessionSchema.parse({
    schema_version: 'agent-session.v1',
    id: options.summary.id,
    title: `ContextOS local run ${options.summary.id.slice(0, 8)}`,
    source_type: 'contextos',
    import_source: 'contextos-local-run',
    status: normalizeStatus(options.summary.status),
    created_at: options.summary.created_at,
    updated_at: options.summary.updated_at,
    ...(options.summary.started_at ? { started_at: options.summary.started_at } : {}),
    ...(options.summary.completed_at ? { completed_at: options.summary.completed_at } : {}),
    requirement: options.summary.requirement,
    ...(options.trace.llm.provider ? { provider: options.trace.llm.provider } : {}),
    model: options.trace.llm.model,
    prompt_fingerprint: options.trace.prompt.prompt_fingerprint,
    subagent_count: options.trace.execution?.subagent_count ?? 0,
    ...(options.trace.optimization.provider_cache_hint?.summary
      ? { provider_cache_hint: options.trace.optimization.provider_cache_hint.summary }
      : {}),
    token_usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: totalTokens,
      cached_tokens: options.trace.prompt.cached_tokens,
      tool_definition_tokens: options.trace.prompt.tool_definition_tokens,
      mcp_output_tokens: options.trace.prompt.mcp_output_tokens
    },
    cost_usd:
      options.trace.cost.actual?.total_usd ?? options.trace.cost.estimated?.total_usd ?? undefined,
    savings_tokens: options.trace.optimization.savings_opportunity.tokens,
    savings_usd: options.trace.optimization.savings_opportunity.usd,
    top_waste_driver: options.trace.optimization.waste_drivers[0]?.label,
    waste_taxonomy: options.trace.optimization.waste_drivers.map((driver) => ({
      category: driver.category,
      label: driver.label,
      tokens: driver.tokens
    })),
    recommendations: options.trace.optimization.recommendations.map((item) => item.title),
    artifacts: [
      {
        kind: 'run.trace',
        path: `.cad/runs/${options.summary.id}/trace.json`,
        summary: 'Full token and optimization trace'
      },
      {
        kind: 'run.optimization',
        path: `.cad/runs/${options.summary.id}/optimization.json`,
        summary: 'Optimization report'
      },
      {
        kind: 'run.patch',
        path: `.cad/runs/${options.summary.id}/patch.diff`,
        summary: 'Reviewable patch diff'
      }
    ],
    metadata: {
      mode: options.trace.mode,
      run_id: options.summary.id,
      project_root: toPosixPath(options.projectRoot),
      ...(options.summary.status ? { run_status: options.summary.status } : {})
    }
  });
}

export async function syncAgentSessionFromLocalRun(options: {
  projectRoot: string;
  summary: AgentRunSummary;
  trace: AgentRunTrace;
}): Promise<AgentSession> {
  const session = buildAgentSessionFromLocalRun(options);
  await writeAgentSession(options.projectRoot, session);
  return session;
}
