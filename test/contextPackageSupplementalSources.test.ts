import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ContextProvider } from '../src/cad-sdk/contextProvider.js';
import { writeAgentSession } from '../src/telemetry/agentSession.js';

describe('supplemental context sources', () => {
  it('attaches local run and imported-session sources for token hotspot tasks', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-supplemental-sources-'));
    try {
      await fs.mkdir(path.join(tempDir, 'Context', 'units'), { recursive: true });
      await fs.mkdir(path.join(tempDir, 'agent-cognition-research', 'registries'), {
        recursive: true
      });
      await fs.mkdir(path.join(tempDir, '.cad', 'runs', '8d9f1451-39b8-4eaf-85ed-a2b0c76bc0dc'), {
        recursive: true
      });

      await fs.writeFile(
        path.join(tempDir, 'Context', 'units', 'CTX-001.md'),
        [
          '---',
          'id: CTX-001',
          'type: purpose',
          'scope:',
          '  level: system',
          '  components: [COMP-001]',
          '  applies_to: [all_work]',
          '  temporal: always',
          'statement: |',
          '  Keep token-cost workflows measurable.',
          'rationale: |',
          '  The product should show where token spend comes from.',
          'source:',
          '  origin: repository',
          '  references:',
          '    - README.md',
          'evidence:',
          '  kind: paraphrase',
          '  details: Measured run telemetry is part of the product.',
          'validity:',
          '  state: confirmed',
          '  reviewed: 2026-03-21',
          '  review_interval_days: 365',
          'confidence: high',
          'tags: [token, telemetry]',
          'related: []',
          'last_reviewed: 2026-03-21',
          ''
        ].join('\n'),
        'utf8'
      );

      await fs.writeFile(
        path.join(tempDir, 'agent-cognition-research', 'registries', 'goals_registry.md'),
        [
          '# Goals Registry',
          '',
          '## Current Goals',
          '',
          '```yaml',
          '- id: GOAL-001',
          '  statement: Surface token waste clearly',
          '  level: primary',
          '  parent_goal: null',
          '  status: active',
          '  priority: 1',
          '  success_criteria: ["Telemetry is visible"]',
          '  failure_modes: ["No trace data"]',
          '  non_goals: []',
          '  related_context: [CTX-001]',
          '  metadata:',
          '    created: 2026-03-21',
          '    updated: 2026-03-21',
          '    owner: test',
          '    tags: []',
          '```',
          ''
        ].join('\n'),
        'utf8'
      );

      await fs.writeFile(
        path.join(tempDir, '.cad', 'runs', '8d9f1451-39b8-4eaf-85ed-a2b0c76bc0dc', 'run.json'),
        `${JSON.stringify(
          {
            schema_version: 1,
            id: '8d9f1451-39b8-4eaf-85ed-a2b0c76bc0dc',
            requirement: 'Profile token hotspots in the local agent loop',
            status: 'completed',
            created_at: '2026-03-21T10:00:00.000Z',
            updated_at: '2026-03-21T10:01:00.000Z',
            changes: { files: 2, bytes_written: 480 }
          },
          null,
          2
        )}\n`,
        'utf8'
      );

      await fs.writeFile(
        path.join(tempDir, '.cad', 'runs', '8d9f1451-39b8-4eaf-85ed-a2b0c76bc0dc', 'trace.json'),
        `${JSON.stringify(
          {
            llm: { provider: 'openai', model: 'gpt-5.4' },
            prompt: {
              token_usage: {
                estimated_total_tokens: 1400
              }
            },
            optimization: {
              recommended_profile: 'balanced',
              waste_drivers: [{ label: 'Retrieved context' }],
              savings_opportunity: { tokens: 200 }
            }
          },
          null,
          2
        )}\n`,
        'utf8'
      );

      await writeAgentSession(tempDir, {
        schema_version: 'agent-session.v1',
        id: 'session_external_01',
        title: 'Claude imported session',
        source_type: 'claude_code',
        import_source: 'fixture',
        status: 'completed',
        created_at: '2026-03-21T10:00:00.000Z',
        updated_at: '2026-03-21T10:00:00.000Z',
        provider: 'anthropic',
        model: 'claude-3-5-sonnet-latest',
        token_usage: {
          input_tokens: 1000,
          output_tokens: 300,
          total_tokens: 1300,
          cached_tokens: 400,
          tool_definition_tokens: 90,
          mcp_output_tokens: 160
        },
        recommendations: ['Prefer CLI over MCP'],
        artifacts: [],
        metadata: {}
      });

      const provider = new ContextProvider({
        projectRoot: tempDir,
        contextRootDir: 'Context',
        goalsRegistryPath: 'agent-cognition-research/registries/goals_registry.md'
      });
      const pkg = await provider.buildPackage({
        task: 'Trace token hotspots in local agent runs and imported sessions',
        diagnostics: true
      });

      expect(pkg.supplemental_sources?.length ?? 0).toBeGreaterThan(0);
      expect(pkg.supplemental_sources?.some((source) => source.kind === 'run_trace')).toBe(true);
      expect(pkg.supplemental_sources?.some((source) => source.kind === 'imported_session')).toBe(
        true
      );
      expect(
        pkg.supplemental_sources?.some(
          (source) => source.kind === 'optimization_report' || source.kind === 'patch_diff'
        )
      ).toBe(true);
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});
