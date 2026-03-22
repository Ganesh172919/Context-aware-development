import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AgentSessionSchema } from '../src/telemetry/agentSession.js';
import {
  listRecommendationQueue,
  updateRecommendationStatus,
  upsertRecommendationsFromRun,
  upsertRecommendationsFromSession
} from '../src/runtime/recommendationQueue.js';

describe('recommendation queue', () => {
  it('persists run recommendations and preserves triage state on repeated upserts', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-rec-queue-'));
    try {
      await upsertRecommendationsFromRun({
        projectRoot: tempDir,
        runId: 'run_demo_01',
        provider: 'openai',
        model: 'gpt-5.4',
        recommendations: [
          {
            action: 'trim_tool_definitions',
            title: 'Trim oversized tool definitions',
            rationale: 'Tool schemas are inflating the prompt.',
            impact: 'medium',
            estimated_token_savings: 450,
            estimated_cost_savings_usd: 0.0012
          },
          {
            action: 'stabilize_prompt_prefix',
            title: 'Stabilize the prompt prefix',
            rationale: 'OpenAI exact-prefix caching becomes reusable.',
            impact: 'high',
            estimated_token_savings: 1_700,
            estimated_cost_savings_usd: 0.0044
          }
        ]
      });

      let items = await listRecommendationQueue(tempDir);
      expect(items).toHaveLength(2);
      expect(items[0]?.status).toBe('open');

      const accepted = await updateRecommendationStatus({
        projectRoot: tempDir,
        id: items[0]!.id,
        status: 'accepted'
      });
      expect(accepted?.status).toBe('accepted');

      await upsertRecommendationsFromRun({
        projectRoot: tempDir,
        runId: 'run_demo_01',
        provider: 'openai',
        model: 'gpt-5.4',
        recommendations: [
          {
            action: 'trim_tool_definitions',
            title: 'Trim oversized tool definitions',
            rationale: 'Tool schemas are inflating the prompt.',
            impact: 'medium',
            estimated_token_savings: 450,
            estimated_cost_savings_usd: 0.0012
          }
        ]
      });

      items = await listRecommendationQueue(tempDir);
      const preserved = items.find((item) => item.id === accepted?.id);
      expect(preserved?.status).toBe('accepted');
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('maps imported session recommendations into queue entries', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-rec-session-'));
    try {
      const session = AgentSessionSchema.parse({
        schema_version: 'agent-session.v1',
        id: 'session_demo_01',
        title: 'Imported Claude session',
        source_type: 'claude_code',
        import_source: 'fixture.json',
        status: 'completed',
        created_at: '2026-03-21T12:00:00.000Z',
        updated_at: '2026-03-21T12:05:00.000Z',
        provider: 'anthropic',
        model: 'claude-3-5-sonnet-latest',
        provider_cache_hint: 'Move MCP output outside the cached prefix.',
        token_usage: {
          input_tokens: 2_100,
          output_tokens: 600,
          total_tokens: 2_700,
          cached_tokens: 500,
          tool_definition_tokens: 160,
          mcp_output_tokens: 420
        },
        savings_tokens: 1_200,
        savings_usd: 0.0048,
        recommendations: [
          'Prefer CLI execution over chatty MCP calls',
          'Add Anthropic cache-control breakpoints'
        ],
        artifacts: [],
        metadata: {}
      });

      await upsertRecommendationsFromSession({
        projectRoot: tempDir,
        session
      });

      const items = await listRecommendationQueue(tempDir);
      expect(items).toHaveLength(2);
      expect(items[0]?.source_kind).toBe('session');
      expect(items[0]?.estimated_token_savings).toBeGreaterThan(0);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
