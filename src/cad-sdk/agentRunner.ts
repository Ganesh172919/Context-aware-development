import process from 'node:process';
import { runLocalAgent, listLocalRuns, readRunSummary } from '../agent/localAgent.js';
import type { LlmProvider } from '../agent/llmClient.js';
import type { AgentPolicy } from '../agent/policy.js';
import type { AgentRunSummary } from '../agent/runSchema.js';

export type AgentRunnerOptions = {
  projectRoot?: string;
  provider?: LlmProvider;
  model?: string;
  modelPreference?: 'balanced' | 'quality' | 'cost';
  policy?: Partial<AgentPolicy>;
};

export type AgentRunResult = {
  ok: boolean;
  runId: string;
  runDir: string;
  summary: AgentRunSummary;
};

export class AgentRunner {
  private readonly projectRoot: string;
  private readonly provider: LlmProvider | undefined;
  private readonly model: string | undefined;
  private readonly modelPreference: 'balanced' | 'quality' | 'cost' | undefined;
  private readonly policy: Partial<AgentPolicy> | undefined;

  constructor(options?: AgentRunnerOptions) {
    this.projectRoot = options?.projectRoot ?? process.cwd();
    this.provider = options?.provider;
    this.model = options?.model;
    this.modelPreference = options?.modelPreference;
    this.policy = options?.policy;
  }

  async run(requirement: string, overrides?: AgentRunnerOptions): Promise<AgentRunResult> {
    const projectRoot = overrides?.projectRoot ?? this.projectRoot;
    const provider = overrides?.provider ?? this.provider;
    const model = overrides?.model ?? this.model;
    const modelPreference = overrides?.modelPreference ?? this.modelPreference;
    const policy = overrides?.policy ?? this.policy;
    return await runLocalAgent({
      projectRoot,
      requirement,
      ...(provider ? { provider } : {}),
      ...(model ? { model } : {}),
      ...(modelPreference ? { modelPreference } : {}),
      ...(policy ? { policy } : {})
    });
  }

  async listRuns(): Promise<AgentRunSummary[]> {
    return await listLocalRuns(this.projectRoot);
  }

  async getRun(runId: string): Promise<AgentRunSummary | null> {
    return await readRunSummary(this.projectRoot, runId);
  }
}
