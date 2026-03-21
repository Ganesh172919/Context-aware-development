import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildAgentSessionFromLocalRun,
  createImportedAgentSession,
  readAgentSession,
  syncAgentSessionFromLocalRun
} from '../src/telemetry/agentSession.js';
import type { AgentRunSummary } from '../src/agent/runSchema.js';
import type { AgentRunTrace } from '../src/agent/efficiency/index.js';

describe('agent-session telemetry', () => {
  it('maps loose external telemetry into agent-session.v1', () => {
    const session = createImportedAgentSession({
      raw: {
        source: 'claude_code',
        title: 'Claude cost audit',
        provider: 'anthropic',
        model: 'claude-3-5-sonnet-latest',
        status: 'completed',
        usage: {
          input_tokens: 1500,
          output_tokens: 400,
          cached_tokens: 300,
          tool_definition_tokens: 120,
          mcp_output_tokens: 80
        },
        recommendations: ['Prefer CLI over MCP']
      },
      filePath: path.join(process.cwd(), 'fixtures', 'claude.json')
    });

    expect(session.schema_version).toBe('agent-session.v1');
    expect(session.source_type).toBe('claude_code');
    expect(session.token_usage.total_tokens).toBe(1900);
    expect(session.token_usage.cached_tokens).toBe(300);
    expect(session.recommendations).toContain('Prefer CLI over MCP');
  });

  it('syncs native local runs into .cad/telemetry', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-agent-session-'));
    try {
      const summary: AgentRunSummary = {
        schema_version: 1,
        id: '8d9f1451-39b8-4eaf-85ed-a2b0c76bc0dc',
        requirement: 'Trace token hotspots in the local agent loop',
        status: 'completed',
        created_at: '2026-03-21T10:00:00.000Z',
        updated_at: '2026-03-21T10:02:00.000Z',
        completed_at: '2026-03-21T10:02:00.000Z'
      };
      const trace: AgentRunTrace = {
        schema_version: 1,
        generated_at: '2026-03-21T10:02:00.000Z',
        run_id: summary.id,
        mode: 'run',
        requirement: summary.requirement,
        llm: { provider: 'openai', model: 'gpt-5.4' },
        budget: { budget_tokens: 1200, budget_chars: 4800, chars_per_token: 4 },
        retrieval: {
          strategy: 'hybrid-v2',
          selected_units: 2,
          skipped_units: 1,
          truncated: false,
          selected_ids: ['CTX-001', 'CTX-002'],
          supplemental_sources_count: 1,
          supplemental_source_ids: ['run:demo:trace'],
          exclusion_reasons: { budget: 1 },
          chars_budget: 4800,
          chars_used: 3200,
          tokens_budget: 1200,
          tokens_used: 800,
          cache: {
            cache_enabled: true,
            retrieval_corpus_hit: true,
            context_index_hit: true,
            reuse_ratio: 1
          }
        },
        prompt: {
          prompt_fingerprint: 'abc123def456ghi789',
          included_segments: 4,
          compressed_segments: 0,
          pruned_segments: 1,
          compression_ratio: 0.2,
          cached_tokens: 240,
          tool_definition_tokens: 80,
          mcp_output_tokens: 0,
          token_usage: {
            system_tokens: 120,
            requirement_tokens: 50,
            context_tokens: 800,
            planning_tokens: 60,
            validation_tokens: 0,
            generation_input_tokens: 1030,
            generation_output_tokens: 220,
            generation_total_tokens: 1250,
            estimated_input_tokens: 1030,
            estimated_output_tokens: 220,
            estimated_total_tokens: 1250
          }
        },
        execution: {
          subagent_count: 0,
          import_source: 'contextos-local-run'
        },
        cost: {
          estimated: {
            provider: 'openai',
            model: 'gpt-5.4',
            input_tokens: 1030,
            output_tokens: 220,
            total_tokens: 1250,
            input_usd: 0.001,
            output_usd: 0.002,
            total_usd: 0.003,
            estimated: true
          },
          budget_status: 'near_budget'
        },
        optimization: {
          schema_version: 1,
          generated_at: '2026-03-21T10:02:00.000Z',
          recommended_profile: 'balanced',
          risk_level: 'medium',
          risk_reasons: ['Estimated token usage is close to the configured token budget.'],
          savings_opportunity: {
            tokens: 180,
            usd: 0.0004,
            percent: 0.144
          },
          provider_cache_hint: {
            provider: 'openai',
            summary: 'Stabilize the OpenAI prompt prefix.',
            estimated_cacheable_tokens: 240,
            opportunities: ['Reuse a stable system prefix']
          },
          recommendations: [
            {
              action: 'stabilize_prompt_prefix',
              title: 'Stabilize the OpenAI prompt prefix',
              rationale: 'Exact prefixes can be cached.',
              impact: 'high',
              estimated_token_savings: 120,
              estimated_cost_savings_usd: 0.0002
            }
          ],
          waste_drivers: [
            {
              category: 'context',
              label: 'Retrieved context',
              tokens: 800,
              share: 0.64
            }
          ]
        }
      };

      const built = buildAgentSessionFromLocalRun({
        projectRoot: tempDir,
        summary,
        trace
      });
      expect(built.id).toBe(summary.id);
      expect(built.token_usage.cached_tokens).toBe(240);
      expect(built.provider_cache_hint).toContain('OpenAI');

      await syncAgentSessionFromLocalRun({
        projectRoot: tempDir,
        summary,
        trace
      });
      const stored = await readAgentSession(tempDir, summary.id);
      expect(stored?.id).toBe(summary.id);
      expect(stored?.recommendations[0]).toContain('OpenAI prompt prefix');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
