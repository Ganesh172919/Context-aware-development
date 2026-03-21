/**
 * Agent Facade — Unified entry point for the ContextOS agent.
 *
 * This facade automatically selects the appropriate execution engine
 * based on task complexity and environment:
 * - `localAgent`: for straightforward file patching/refactoring.
 * - `autonomousAgent`: for complex, multi-step explorations (future default).
 */

import { runLocalAgent, type LocalAgentRunOptions } from './localAgent.js';
import { AutonomousAgent } from './autonomousAgent.js';
import { createLogger } from '../core/logging/logger.js';
import { randomUUID } from 'node:crypto';

const log = createLogger('agent-facade');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CadAgentRunOptions {
  /** The project root directory. */
  projectRoot: string;
  /** The high-level task requirement. */
  requirement: string;
  /** Whether to use the advanced autonomous agent (defaults to false for now, preferring localAgent). */
  useAdvancedAgent?: boolean;
  /** Workspace execution mode (for localAgent). */
  mode?: 'staged' | 'inplace';
  /** Provider override. */
  provider?: string;
  /** Model override. */
  model?: string;
  /** Model preference. */
  modelPreference?: 'balanced' | 'quality' | 'cost';
  /** Validation configuration. */
  validate?: boolean;
  validation?: string[];
  analytics?: boolean;
  budgetTokens?: number;
  budgetUsd?: number;
  maxContextUnits?: number;
  /** Progress callback. */
  progress?: (update: { phase: string; pct: number; message: string }) => void | Promise<void>;
}

// ---------------------------------------------------------------------------
// Facade
// ---------------------------------------------------------------------------

export class CadAgent {
  /**
   * Run the agent to fulfill a requirement.
   */
  static async run(options: CadAgentRunOptions): Promise<{
    ok: boolean;
    runId: string;
    artifactsDir?: string;
    summary: unknown;
  }> {
    log.info(`Starting agent run: ${options.requirement.slice(0, 50)}...`);

    // For now, if the user explicitly requests the advanced agent, we route to AutonomousAgent.
    // Otherwise, we default to the battle-tested localAgent (file patcher).
    if (options.useAdvancedAgent) {
      log.info('Routing to AutonomousAgent (complex multi-step)');
      return this.runAutonomous(options);
    } else {
      log.info('Routing to LocalAgent (file patcher)');
      return this.runLocal(options);
    }
  }

  private static async runLocal(options: CadAgentRunOptions) {
    const localOptions: LocalAgentRunOptions = {
      projectRoot: options.projectRoot,
      requirement: options.requirement,
      mode: options.mode ?? 'staged',
      validate: options.validate ?? true,
      validation: options.validation ?? [],
      ...(options.analytics !== undefined ? { analytics: options.analytics } : {}),
      ...(options.budgetTokens !== undefined ? { budgetTokens: options.budgetTokens } : {}),
      ...(options.budgetUsd !== undefined ? { budgetUsd: options.budgetUsd } : {}),
      ...(options.maxContextUnits !== undefined
        ? { maxContextUnits: options.maxContextUnits }
        : {}),
      ...(options.provider ? { provider: options.provider as any } : {}),
      ...(options.model ? { model: options.model } : {}),
      ...(options.modelPreference ? { modelPreference: options.modelPreference } : {}),
      ...(options.progress ? { progress: options.progress } : {})
    };

    const result = await runLocalAgent(localOptions);

    return {
      ok: result.ok,
      runId: result.runId,
      artifactsDir: result.runDir,
      summary: result.summary
    };
  }

  private static async runAutonomous(options: CadAgentRunOptions) {
    const agent = new AutonomousAgent();
    const requestId = randomUUID();

    let lastPhase = '';
    const result = await agent.execute({
      requirement: options.requirement,
      userId: 'local-user',
      correlationId: requestId,
      onProgress: (p) => {
        if (options.progress) {
          lastPhase = p.phase;
          options.progress({
            phase: p.phase,
            pct: p.percentage,
            message: p.message
          });
        }
      }
    });

    return {
      ok: result.status === 'completed',
      runId: requestId,
      summary: {
        status: result.status,
        totalTokens: result.usage.totalTokens,
        totalTimeMs: result.usage.totalTimeMs,
        iterations: result.usage.iterations,
        finalMessage: result.summary
      }
    };
  }
}
