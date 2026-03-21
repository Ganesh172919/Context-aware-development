import path from 'node:path';
import process from 'node:process';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { createCloudClient } from '../cloud/cloudClient.js';
import { readCloudConfig, resolveCloudSetting } from '../runtime/cloudConfig.js';
import { AgentSessionSchema, writeAgentSession, type AgentSession } from '../telemetry/agentSession.js';

export type DemoSeedResult = {
  ok: boolean;
  seeded_sessions: string[];
  uploaded_usage_events: number;
  manifest_path: string;
  warnings: string[];
};

function nowIso(): string {
  return new Date().toISOString();
}

function buildDemoSessions(now: string): AgentSession[] {
  return [
    AgentSessionSchema.parse({
      schema_version: 'agent-session.v1',
      id: 'demo_claude_cache',
      title: 'Claude Code MCP-heavy refactor',
      source_type: 'claude_code',
      import_source: 'contextos-demo-seed',
      status: 'completed',
      created_at: now,
      updated_at: now,
      completed_at: now,
      requirement: 'Trace token hotspots in a multi-step repository refactor.',
      provider: 'anthropic',
      model: 'claude-3-5-sonnet-latest',
      prompt_fingerprint: 'demo_claude_cache_prefix_v1',
      subagent_count: 2,
      provider_cache_hint:
        'Use cache-control breakpoints and keep MCP output outside the cached prefix.',
      token_usage: {
        input_tokens: 11_400,
        output_tokens: 3_800,
        total_tokens: 15_200,
        cached_tokens: 5_600,
        tool_definition_tokens: 720,
        mcp_output_tokens: 2_200
      },
      cost_usd: 0.0912,
      savings_tokens: 2_900,
      savings_usd: 0.0174,
      top_waste_driver: 'MCP output overhead',
      recommendations: [
        'Add Anthropic cache-control boundaries',
        'Prefer CLI execution over chatty MCP calls',
        'Move repeated instructions into a reusable skill/template'
      ],
      artifacts: [],
      metadata: { seeded: true }
    }),
    AgentSessionSchema.parse({
      schema_version: 'agent-session.v1',
      id: 'demo_codex_prefix',
      title: 'Codex CLI test-hardening run',
      source_type: 'codex_cli',
      import_source: 'contextos-demo-seed',
      status: 'completed',
      created_at: now,
      updated_at: now,
      completed_at: now,
      requirement: 'Reduce token cost while adding reliability tests for the local agent loop.',
      provider: 'openai',
      model: 'gpt-5.4',
      prompt_fingerprint: 'demo_codex_prompt_prefix_v1',
      subagent_count: 1,
      provider_cache_hint:
        'Stabilize the system/tool prefix and reuse prompt-cache grouping across similar tasks.',
      token_usage: {
        input_tokens: 6_800,
        output_tokens: 2_400,
        total_tokens: 9_200,
        cached_tokens: 3_100,
        tool_definition_tokens: 540,
        mcp_output_tokens: 0
      },
      cost_usd: 0.0368,
      savings_tokens: 1_700,
      savings_usd: 0.0068,
      top_waste_driver: 'System and planning overhead',
      recommendations: [
        'Stabilize the OpenAI prompt prefix',
        'Trim oversized tool definitions'
      ],
      artifacts: [],
      metadata: { seeded: true }
    })
  ];
}

export async function seedDemoData(options: {
  projectRoot: string;
  includeCloud?: boolean;
}): Promise<DemoSeedResult> {
  const now = nowIso();
  const warnings: string[] = [];
  const sessions = buildDemoSessions(now);

  for (const session of sessions) {
    await writeAgentSession(options.projectRoot, session);
  }

  let uploadedUsageEvents = 0;
  if (options.includeCloud) {
    const config = await readCloudConfig({ projectRoot: options.projectRoot });
    const resolved = resolveCloudSetting({
      config,
      env: process.env
    });
    if (resolved.cloudUrl && resolved.apiKey && resolved.projectId) {
      try {
        const client = createCloudClient({
          baseUrl: resolved.cloudUrl,
          apiKey: resolved.apiKey
        });
        for (const session of sessions) {
          await client.ingestUsageEvent(
            {
              projectId: resolved.projectId,
              endpoint: '/v3/telemetry/session-import',
              idempotencyKey: `demo-seed-${session.id}`,
              inputTokens: session.token_usage.input_tokens,
              outputTokens: session.token_usage.output_tokens,
              metadata: {
                session_id: session.id,
                source_type: session.source_type,
                savings_tokens: session.savings_tokens ?? 0,
                savings_usd: session.savings_usd ?? 0,
                provider_cache_hint: session.provider_cache_hint ?? null,
                seeded: true
              },
              occurredAt: now,
              requestCount: 1,
              statusCode: 200
            },
            { apiVersion: 'v3' }
          );
          uploadedUsageEvents += 1;
        }
      } catch (error) {
        warnings.push(
          `Cloud demo usage upload failed: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    } else {
      warnings.push('Cloud config is not linked; demo usage events were kept local only.');
    }
  }

  const manifestPath = path.join(options.projectRoot, '.cad', 'demo', 'seed-manifest.json');
  await atomicWriteFile(
    manifestPath,
    `${JSON.stringify(
      {
        schema_version: 1,
        generated_at: now,
        seeded_sessions: sessions.map((session) => session.id),
        uploaded_usage_events: uploadedUsageEvents
      },
      null,
      2
    )}\n`,
    { encoding: 'utf8' }
  );

  return {
    ok: true,
    seeded_sessions: sessions.map((session) => session.id),
    uploaded_usage_events: uploadedUsageEvents,
    manifest_path: manifestPath,
    warnings
  };
}
