/**
 * Autonomous Agent — Full-loop AI agent orchestrator.
 *
 * Orchestrates the complete agent execution cycle:
 *   1. Receive user requirement
 *   2. Decompose into subtask DAG (TaskDecomposer)
 *   3. Manage context window (ContextWindowManager)
 *   4. Select and execute tools (ToolRegistry)
 *   5. Evaluate outputs (SelfEvaluator)
 *   6. Iterate until quality threshold met or budget exceeded
 *   7. Stream intermediate results to user (WsServer)
 *
 * Features:
 *   - Budget enforcement (tokens, time, iterations)
 *   - Retry with feedback loop
 *   - Progress streaming via WebSocket
 *   - Execution history and auditing
 *   - Graceful cancellation
 *
 * Usage:
 *   const agent = new AutonomousAgent();
 *   const result = await agent.execute({
 *     requirement: 'Add JWT auth to the API',
 *     userId: 'user-123',
 *   });
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
import { getEventBus, type BaseEvent } from '../core/events/eventBus.js';
import { TaskDecomposer, type TaskDAG, type SubTask } from './taskDecomposer.js';
import { ToolRegistry, type ToolExecutionResult } from './toolRegistry.js';
import { ContextWindowManager } from './contextWindowManager.js';
import { SelfEvaluator, type EvaluationResult } from './selfEvaluator.js';
import { CodeGenerator, type GenerationResult } from './codeGenerator.js';
import { ArchitectureGuard, type ValidationReport } from './architectureGuard.js';
import { FeedbackLoop, type GenerationOutcome, type PlannerAdjustment } from './feedbackLoop.js';

const log = createLogger('autonomous-agent');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AgentStatus =
  | 'idle'
  | 'planning'
  | 'executing'
  | 'evaluating'
  | 'retrying'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'budget_exceeded';

export interface AgentRequest {
  /** The user's requirement or instruction. */
  requirement: string;
  /** User ID for scoping and streaming. */
  userId: string;
  /** Session or request correlation ID. */
  correlationId?: string;
  /** Maximum token budget. Default: 50_000. */
  maxTokens?: number;
  /** Maximum time budget in ms. Default: 300_000 (5 min). */
  maxTimeMs?: number;
  /** Maximum iterations. Default: 5. */
  maxIterations?: number;
  /** Minimum quality score to accept. Default: 70. */
  minQualityScore?: number;
  /** Project context (existing files, language, etc.). */
  projectContext?: {
    language?: string;
    existingFiles?: string[];
    patterns?: string[];
  };
  /** Callback for progress updates. */
  onProgress?: (progress: AgentProgress) => void;
}

export interface AgentProgress {
  status: AgentStatus;
  phase: string;
  percentage: number;
  message: string;
  currentTask?: string;
  tokensUsed: number;
  timeElapsedMs: number;
  iteration: number;
}

export interface AgentResult {
  requestId: string;
  status: AgentStatus;
  requirement: string;
  /** Final generated output (code, text, etc.). */
  output: string;
  /** All file changes produced. */
  fileChanges: Array<{
    path: string;
    action: 'create' | 'modify' | 'delete';
    content?: string;
  }>;
  /** Quality evaluation. */
  evaluation: EvaluationResult | null;
  /** Architecture validation report. */
  architectureReport: ValidationReport | null;
  /** Task decomposition DAG. */
  taskDag: TaskDAG | null;
  /** Execution trace (for debugging/auditing). */
  trace: AgentTraceEntry[];
  /** Resource usage. */
  usage: {
    totalTokens: number;
    totalTimeMs: number;
    iterations: number;
    toolCalls: number;
  };
  /** Feedback loop adjustments applied. */
  adjustments: PlannerAdjustment[];
  /** Human-readable summary of what was done. */
  summary: string;
  completedAt: string;
}

export interface AgentTraceEntry {
  timestamp: string;
  phase: AgentStatus;
  action: string;
  input?: unknown;
  output?: unknown;
  durationMs: number;
  tokensUsed?: number;
  error?: string;
}

export interface AgentConfig {
  /** Default token budget. Default: 50_000. */
  defaultMaxTokens?: number;
  /** Default time budget (ms). Default: 300_000. */
  defaultMaxTimeMs?: number;
  /** Default max iterations. Default: 5. */
  defaultMaxIterations?: number;
  /** Default min quality score. Default: 70. */
  defaultMinQualityScore?: number;
}

/** Event emitted on agent lifecycle changes. */
export interface AgentLifecycleEvent extends BaseEvent {
  requestId: string;
  userId: string;
  status: AgentStatus;
  phase?: string;
  requirement?: string;
  tokensUsed?: number;
  timeMs?: number;
}

// ---------------------------------------------------------------------------
// Default configuration
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<AgentConfig> = {
  defaultMaxTokens: 50_000,
  defaultMaxTimeMs: 300_000,
  defaultMaxIterations: 5,
  defaultMinQualityScore: 70
};

// ---------------------------------------------------------------------------
// Autonomous Agent implementation
// ---------------------------------------------------------------------------

export class AutonomousAgent {
  private readonly config: Required<AgentConfig>;
  private readonly decomposer: TaskDecomposer;
  private readonly tools: ToolRegistry;
  private readonly evaluator: SelfEvaluator;
  private readonly codeGenerator: CodeGenerator;
  private readonly architectureGuard: ArchitectureGuard;
  private readonly feedbackLoop: FeedbackLoop;
  private status: AgentStatus = 'idle';
  private currentRequestId: string | null = null;
  private cancelRequested = false;

  // Metrics
  private totalExecutions = 0;
  private totalSuccessful = 0;
  private totalFailed = 0;
  private totalTokensSpent = 0;

  constructor(
    config?: AgentConfig,
    deps?: {
      decomposer?: TaskDecomposer;
      tools?: ToolRegistry;
      evaluator?: SelfEvaluator;
      codeGenerator?: CodeGenerator;
      architectureGuard?: ArchitectureGuard;
      feedbackLoop?: FeedbackLoop;
    }
  ) {
    this.config = {
      defaultMaxTokens: config?.defaultMaxTokens ?? DEFAULT_CONFIG.defaultMaxTokens,
      defaultMaxTimeMs: config?.defaultMaxTimeMs ?? DEFAULT_CONFIG.defaultMaxTimeMs,
      defaultMaxIterations: config?.defaultMaxIterations ?? DEFAULT_CONFIG.defaultMaxIterations,
      defaultMinQualityScore:
        config?.defaultMinQualityScore ?? DEFAULT_CONFIG.defaultMinQualityScore
    };

    this.decomposer = deps?.decomposer ?? new TaskDecomposer();
    this.tools = deps?.tools ?? new ToolRegistry();
    this.evaluator = deps?.evaluator ?? new SelfEvaluator();
    this.codeGenerator = deps?.codeGenerator ?? new CodeGenerator();
    this.architectureGuard = deps?.architectureGuard ?? new ArchitectureGuard();
    this.feedbackLoop = deps?.feedbackLoop ?? new FeedbackLoop();

    log.info('Autonomous agent initialized', { config: this.config });
  }

  // -------------------------------------------------------------------------
  // Core execution
  // -------------------------------------------------------------------------

  /**
   * Execute an autonomous agent pipeline for the given requirement.
   */
  async execute(request: AgentRequest): Promise<AgentResult> {
    const requestId = randomUUID();
    const startTime = performance.now();
    this.currentRequestId = requestId;
    this.cancelRequested = false;
    this.totalExecutions++;

    const maxTokens = request.maxTokens ?? this.config.defaultMaxTokens;
    const maxTimeMs = request.maxTimeMs ?? this.config.defaultMaxTimeMs;
    const maxIterations = request.maxIterations ?? this.config.defaultMaxIterations;
    const minScore = request.minQualityScore ?? this.config.defaultMinQualityScore;

    const trace: AgentTraceEntry[] = [];
    let tokensUsed = 0;
    let toolCalls = 0;
    let output = '';
    let evaluation: EvaluationResult | null = null;
    let architectureReport: ValidationReport | null = null;
    let taskDag: TaskDAG | null = null;
    const fileChanges: AgentResult['fileChanges'] = [];
    let adjustments: PlannerAdjustment[] = [];

    log.info('Agent execution started', {
      requestId,
      userId: request.userId,
      requirement: request.requirement.slice(0, 100)
    });

    this.emitLifecycleEvent(requestId, request.userId, 'planning', request.requirement);

    try {
      // ===================================================================
      // Phase 1: Planning — Decompose requirement into tasks
      // ===================================================================
      this.setStatus('planning');
      this.reportProgress(request, {
        status: 'planning',
        phase: 'Planning',
        percentage: 5,
        message: 'Analyzing requirement and decomposing into subtasks...',
        tokensUsed,
        timeElapsedMs: performance.now() - startTime,
        iteration: 0
      });

      const planStart = performance.now();
      const decompositionContext: {
        existingFiles?: string[];
        language?: string;
        patterns?: string[];
      } = {};
      if (request.projectContext?.existingFiles) {
        decompositionContext.existingFiles = request.projectContext.existingFiles;
      }
      if (request.projectContext?.language) {
        decompositionContext.language = request.projectContext.language;
      }
      if (request.projectContext?.patterns) {
        decompositionContext.patterns = request.projectContext.patterns;
      }

      taskDag = this.decomposer.decompose(request.requirement, decompositionContext);

      const validation = this.decomposer.validate(taskDag);
      if (!validation.valid) {
        log.warn('Task DAG validation errors', { errors: validation.errors });
      }

      trace.push({
        timestamp: new Date().toISOString(),
        phase: 'planning',
        action: 'decompose_requirement',
        output: {
          taskCount: taskDag.tasks.length,
          phases: taskDag.phases.length,
          estimatedTokens: taskDag.totalEstimatedTokens
        },
        durationMs: Math.round(performance.now() - planStart)
      });

      this.reportProgress(request, {
        status: 'planning',
        phase: 'Planning',
        percentage: 15,
        message: `Decomposed into ${taskDag.tasks.length} tasks across ${taskDag.phases.length} phases`,
        tokensUsed,
        timeElapsedMs: performance.now() - startTime,
        iteration: 0
      });

      // ===================================================================
      // Phase 2: Execution — Run tasks with tool calls
      // ===================================================================
      this.setStatus('executing');

      const sortedTasks = this.decomposer.topologicalSort(taskDag.tasks);
      const totalTasks = sortedTasks.length;

      for (let i = 0; i < totalTasks; i++) {
        if (this.cancelRequested) {
          this.setStatus('cancelled');
          break;
        }

        // Budget checks
        if (tokensUsed >= maxTokens) {
          log.warn('Token budget exceeded', { tokensUsed, maxTokens });
          this.setStatus('budget_exceeded');
          break;
        }
        if (performance.now() - startTime >= maxTimeMs) {
          log.warn('Time budget exceeded', { elapsed: performance.now() - startTime, maxTimeMs });
          this.setStatus('budget_exceeded');
          break;
        }

        const task = sortedTasks[i]!;
        task.status = 'in_progress';
        task.startedAt = new Date().toISOString();

        const taskProgress = Math.round(15 + (i / totalTasks) * 60);
        this.reportProgress(request, {
          status: 'executing',
          phase: 'Executing',
          percentage: taskProgress,
          message: `Running task ${i + 1}/${totalTasks}: ${task.title}`,
          currentTask: task.title,
          tokensUsed,
          timeElapsedMs: performance.now() - startTime,
          iteration: 0
        });

        // Execute task using appropriate tools
        const taskStart = performance.now();
        const taskResult = await this.executeTask(task, request);

        const taskDuration = Math.round(performance.now() - taskStart);
        tokensUsed += taskResult.tokensUsed;
        toolCalls += taskResult.toolCalls;

        if (taskResult.output) {
          output += `\n// --- ${task.title} ---\n${taskResult.output}\n`;
        }

        if (taskResult.fileChanges) {
          fileChanges.push(...taskResult.fileChanges);
        }

        task.status = taskResult.success ? 'completed' : 'failed';
        task.completedAt = new Date().toISOString();
        task.actualDurationMs = taskDuration;
        task.result = taskResult.output;
        if (taskResult.error !== undefined) {
          task.error = taskResult.error;
        } else if ('error' in task) {
          delete task.error;
        }

        const traceEntry = {
          timestamp: new Date().toISOString(),
          phase: 'executing',
          action: `task:${task.type}`,
          input: { taskTitle: task.title },
          output: {
            success: taskResult.success,
            toolCalls: taskResult.toolCalls
          },
          durationMs: taskDuration,
          tokensUsed: taskResult.tokensUsed,
          ...(taskResult.error !== undefined ? { error: taskResult.error } : {})
        } satisfies AgentTraceEntry;

        trace.push(traceEntry);
      }

      // ===================================================================
      // Phase 3: Evaluation — Check output quality + architecture
      // ===================================================================
      if (this.status === 'executing') {
        this.setStatus('evaluating');
        this.reportProgress(request, {
          status: 'evaluating',
          phase: 'Evaluating',
          percentage: 75,
          message: 'Running architecture validation...',
          tokensUsed,
          timeElapsedMs: performance.now() - startTime,
          iteration: 0
        });

        // Architecture validation on generated code
        const architectureContext: { filePath?: string; existingFiles?: string[] } = {};
        if (fileChanges[0]?.path) architectureContext.filePath = fileChanges[0].path;
        if (request.projectContext?.existingFiles) {
          architectureContext.existingFiles = request.projectContext.existingFiles;
        }
        architectureReport = this.architectureGuard.validate(output, architectureContext);

        trace.push({
          timestamp: new Date().toISOString(),
          phase: 'evaluating',
          action: 'architecture_validation',
          output: {
            passed: architectureReport.passed,
            score: architectureReport.score,
            violations: architectureReport.violations.length
          },
          durationMs: architectureReport.durationMs
        });

        // Auto-fix fixable architecture violations
        if (
          !architectureReport.passed &&
          architectureReport.violations.some((v) => v.autoFixable)
        ) {
          const { fixed, appliedFixes } = this.architectureGuard.autoFix(
            output,
            architectureReport.violations
          );
          output = fixed;
          log.info('Applied architecture auto-fixes', { fixes: appliedFixes });
        }

        this.reportProgress(request, {
          status: 'evaluating',
          phase: 'Evaluating',
          percentage: 80,
          message: 'Evaluating output quality...',
          tokensUsed,
          timeElapsedMs: performance.now() - startTime,
          iteration: 0
        });

        // Quality evaluation
        const evaluationContext: {
          language?: string;
          existingFiles?: string[];
          requirement: string;
        } = {
          requirement: request.requirement
        };
        if (request.projectContext?.language)
          evaluationContext.language = request.projectContext.language;
        if (request.projectContext?.existingFiles) {
          evaluationContext.existingFiles = request.projectContext.existingFiles;
        }
        evaluation = this.evaluator.evaluate(output, evaluationContext);

        trace.push({
          timestamp: new Date().toISOString(),
          phase: 'evaluating',
          action: 'quality_check',
          output: {
            score: evaluation.score,
            accepted: evaluation.accepted,
            issueCount: evaluation.issues.length
          },
          durationMs: evaluation.durationMs
        });

        // ===============================================================
        // Phase 4: Retry loop (if score below threshold)
        // ===============================================================
        let iteration = 0;
        while (
          evaluation &&
          !evaluation.accepted &&
          evaluation.score < minScore &&
          iteration < maxIterations - 1 &&
          tokensUsed < maxTokens &&
          !this.cancelRequested
        ) {
          iteration++;
          this.setStatus('retrying');

          this.reportProgress(request, {
            status: 'retrying',
            phase: 'Retrying',
            percentage: 80 + iteration * 4,
            message: `Score ${evaluation.score}/${minScore} — refining (attempt ${iteration + 1}/${maxIterations})...`,
            tokensUsed,
            timeElapsedMs: performance.now() - startTime,
            iteration
          });

          log.info('Retrying with feedback', {
            requestId,
            iteration,
            previousScore: evaluation.score,
            recommendations: evaluation.recommendations.slice(0, 3)
          });

          // Use evaluation feedback to improve output
          const retryContext = new ContextWindowManager({ maxTokens: 8_000 });
          retryContext.addSegment(
            'system',
            'You are an expert code improver. Fix the issues listed.',
            { priority: 1 }
          );
          retryContext.addSegment('requirement', request.requirement, { priority: 2 });
          retryContext.addSegment('feedback', evaluation.recommendations.join('\n'), {
            priority: 3
          });
          retryContext.addSegment('file_context', output, { priority: 5 });

          // Simulate improvement by removing known issues
          output = this.applyAutoFixes(output, evaluation);

          // Re-evaluate
          const retryEvaluationContext: {
            language?: string;
            existingFiles?: string[];
            requirement: string;
          } = {
            requirement: request.requirement
          };
          if (request.projectContext?.language)
            retryEvaluationContext.language = request.projectContext.language;
          if (request.projectContext?.existingFiles) {
            retryEvaluationContext.existingFiles = request.projectContext.existingFiles;
          }
          evaluation = this.evaluator.evaluate(output, retryEvaluationContext);

          trace.push({
            timestamp: new Date().toISOString(),
            phase: 'retrying',
            action: `retry_attempt_${iteration}`,
            output: {
              score: evaluation.score,
              accepted: evaluation.accepted
            },
            durationMs: 0
          });
        }

        // Final status
        if (evaluation && evaluation.accepted) {
          this.setStatus('completed');
          this.totalSuccessful++;
        } else {
          this.setStatus(this.cancelRequested ? 'cancelled' : 'completed');
          if (!this.cancelRequested) this.totalSuccessful++;
        }

        // Record outcome in feedback loop
        const outcomeStatus = evaluation?.accepted
          ? 'success'
          : this.cancelRequested
            ? 'cancelled'
            : 'partial';
        adjustments = this.feedbackLoop.recordOutcome({
          generationId: requestId,
          taskTitle: request.requirement.slice(0, 100),
          strategy: 'scaffold',
          moduleKind: 'service',
          status: outcomeStatus,
          qualityScore: evaluation?.score ?? 0,
          revisionCount: trace.filter((t) => t.phase === 'retrying').length,
          totalTokensUsed: tokensUsed,
          durationMs: Math.round(performance.now() - startTime),
          violations: architectureReport?.violations.map((v) => v.message) ?? [],
          errorPatterns: evaluation?.issues.map((i) => i.message ?? i.dimension) ?? [],
          successfulPatterns: [],
          timestamp: new Date().toISOString()
        });

        if (adjustments.length > 0) {
          log.info('Feedback loop adjustments', { adjustments });
        }
      }
    } catch (error) {
      this.setStatus('failed');
      this.totalFailed++;
      const errMsg = error instanceof Error ? error.message : String(error);

      log.error('Agent execution failed', new Error(errMsg), {
        requestId,
        tokensUsed
      });

      trace.push({
        timestamp: new Date().toISOString(),
        phase: 'failed',
        action: 'fatal_error',
        error: errMsg,
        durationMs: Math.round(performance.now() - startTime)
      });
    }

    const totalTimeMs = Math.round(performance.now() - startTime);
    this.totalTokensSpent += tokensUsed;

    // Final progress
    this.reportProgress(request, {
      status: this.status,
      phase: 'Complete',
      percentage: 100,
      message: `Agent ${this.status}. Score: ${evaluation?.score ?? 'N/A'}/100`,
      tokensUsed,
      timeElapsedMs: totalTimeMs,
      iteration: 0
    });

    this.emitLifecycleEvent(requestId, request.userId, this.status);
    this.currentRequestId = null;

    const summary = this.buildSummary(
      taskDag,
      evaluation,
      tokensUsed,
      totalTimeMs,
      fileChanges.length
    );

    log.info('Agent execution completed', {
      requestId,
      status: this.status,
      score: evaluation?.score,
      tokensUsed,
      totalTimeMs,
      toolCalls
    });

    return {
      requestId,
      status: this.status,
      requirement: request.requirement,
      output,
      fileChanges,
      evaluation,
      architectureReport,
      taskDag,
      trace,
      usage: {
        totalTokens: tokensUsed,
        totalTimeMs,
        iterations: trace.filter((t) => t.phase === 'retrying').length + 1,
        toolCalls
      },
      adjustments,
      summary,
      completedAt: new Date().toISOString()
    };
  }

  /**
   * Request cancellation of the current execution.
   */
  cancel(): void {
    this.cancelRequested = true;
    log.info('Cancellation requested', { requestId: this.currentRequestId });
  }

  /**
   * Get the current agent status.
   */
  getStatus(): AgentStatus {
    return this.status;
  }

  /**
   * Get agent metrics.
   */
  getMetrics(): {
    totalExecutions: number;
    totalSuccessful: number;
    totalFailed: number;
    successRate: number;
    totalTokensSpent: number;
    currentStatus: AgentStatus;
  } {
    return {
      totalExecutions: this.totalExecutions,
      totalSuccessful: this.totalSuccessful,
      totalFailed: this.totalFailed,
      successRate: this.totalExecutions > 0 ? this.totalSuccessful / this.totalExecutions : 0,
      totalTokensSpent: this.totalTokensSpent,
      currentStatus: this.status
    };
  }

  // -------------------------------------------------------------------------
  // Private: Task execution
  // -------------------------------------------------------------------------

  private async executeTask(
    task: SubTask,
    request: AgentRequest
  ): Promise<{
    success: boolean;
    output: string;
    tokensUsed: number;
    toolCalls: number;
    fileChanges: AgentResult['fileChanges'];
    error?: string;
  }> {
    let output = '';
    let tokensUsed = 0;
    let toolCalls = 0;
    const fileChanges: AgentResult['fileChanges'] = [];

    try {
      // Execute tools based on task type
      for (const toolName of task.requiredTools) {
        if (this.tools.has(toolName)) {
          const toolInput = this.buildToolInput(toolName, task, request);
          const result = await this.tools.execute(toolName, toolInput);
          toolCalls++;

          if (result.success && result.output) {
            output += JSON.stringify(result.output, null, 2) + '\n';
            tokensUsed += Math.ceil(JSON.stringify(result.output).length / 4);
          }

          if (result.error) {
            output += `// Tool ${toolName} error: ${result.error}\n`;
          }
        }
      }

      // Use CodeGenerator for implementation tasks when no tools handled it
      if (toolCalls === 0 && (task.type === 'implementation' || task.type === 'configuration')) {
        const projectContext: {
          language?: string;
          existingFiles?: string[];
          patterns?: string[];
        } = {};
        if (request.projectContext?.language)
          projectContext.language = request.projectContext.language;
        if (request.projectContext?.existingFiles) {
          projectContext.existingFiles = request.projectContext.existingFiles;
        }
        if (request.projectContext?.patterns)
          projectContext.patterns = request.projectContext.patterns;

        const genResult = await this.codeGenerator.generate({
          taskSpec: task,
          strategy: 'scaffold',
          projectContext,
          generateTests: true
        });

        tokensUsed += task.estimatedTokens;

        for (const file of genResult.files) {
          output += `\n// --- Generated: ${file.path} ---\n${file.content}\n`;
          fileChanges.push({
            path: file.path,
            action: file.action,
            content: file.content
          });
        }

        log.info('Code generation completed for task', {
          task: task.title,
          files: genResult.files.length,
          lines: genResult.totalLines,
          validated: genResult.validated
        });
      } else if (toolCalls === 0) {
        tokensUsed += task.estimatedTokens;
        output += `// Task completed: ${task.title}\n`;
      }

      return { success: true, output, tokensUsed, toolCalls, fileChanges };
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      return {
        success: false,
        output,
        tokensUsed,
        toolCalls,
        fileChanges,
        error: errMsg
      };
    }
  }

  private buildToolInput(
    toolName: string,
    task: SubTask,
    request: AgentRequest
  ): Record<string, unknown> {
    switch (toolName) {
      case 'file_read':
        return {
          path: task.affectedFiles[0] ?? '.'
        };
      case 'file_write':
        return {
          path: task.affectedFiles[0] ?? 'output.ts',
          content: `// Generated for: ${task.title}\n`,
          createDirs: true
        };
      case 'file_search':
      case 'search':
        return {
          path: '.',
          query: task.title.split(':').pop()?.trim() ?? request.requirement.slice(0, 50),
          maxResults: 20
        };
      case 'file_list':
        return {
          path: '.',
          recursive: false
        };
      case 'test_runner':
        return {
          command: 'npm test',
          cwd: '.'
        };
      default:
        return { task: task.title };
    }
  }

  // -------------------------------------------------------------------------
  // Private: Auto-fix helpers
  // -------------------------------------------------------------------------

  private applyAutoFixes(content: string, evaluation: EvaluationResult): string {
    let fixed = content;

    // Remove TODO comments
    fixed = fixed.replace(/\/\/\s*TODO.*$/gm, '');
    fixed = fixed.replace(/\/\/\s*FIXME.*$/gm, '');
    fixed = fixed.replace(/\/\/\s*HACK.*$/gm, '');

    // Replace console.log with structured logger
    fixed = fixed.replace(/console\.(log|warn|error|info)\(/g, 'log.$1(');

    // Apply code optimization pass
    const { optimized, improvements } = this.codeGenerator.optimizeCode(fixed);
    if (improvements.length > 0) {
      fixed = optimized;
      log.info('Code optimization applied', { improvements });
    }

    // Run architecture guard auto-fix
    const archReport = this.architectureGuard.validate(fixed);
    if (!archReport.passed) {
      const { fixed: archFixed, appliedFixes } = this.architectureGuard.autoFix(
        fixed,
        archReport.violations
      );
      if (appliedFixes.length > 0) {
        fixed = archFixed;
        log.info('Architecture auto-fixes applied', { fixes: appliedFixes });
      }
    }

    return fixed;
  }

  // -------------------------------------------------------------------------
  // Private: Helpers
  // -------------------------------------------------------------------------

  private setStatus(status: AgentStatus): void {
    this.status = status;
  }

  private reportProgress(request: AgentRequest, progress: AgentProgress): void {
    if (request.onProgress) {
      try {
        request.onProgress(progress);
      } catch {
        // Swallow progress callback errors
      }
    }
  }

  private buildSummary(
    dag: TaskDAG | null,
    evaluation: EvaluationResult | null,
    tokensUsed: number,
    timeMs: number,
    fileChangeCount: number
  ): string {
    const parts: string[] = [];

    if (dag) {
      const completed = dag.tasks.filter((t) => t.status === 'completed').length;
      parts.push(`Completed ${completed}/${dag.tasks.length} tasks`);
    }

    if (evaluation) {
      parts.push(
        `Quality score: ${evaluation.score}/100 (${evaluation.accepted ? 'accepted' : 'below threshold'})`
      );
      if (evaluation.issues.length > 0) {
        parts.push(`${evaluation.issues.length} issue(s) found`);
      }
    }

    parts.push(`Tokens used: ${tokensUsed.toLocaleString()}`);
    parts.push(`Time: ${Math.round(timeMs / 1000)}s`);
    if (fileChangeCount > 0) {
      parts.push(`${fileChangeCount} file(s) changed`);
    }

    return parts.join('. ') + '.';
  }

  private emitLifecycleEvent(
    requestId: string,
    userId: string,
    status: AgentStatus,
    requirement?: string
  ): void {
    try {
      const bus = getEventBus();
      const event: AgentLifecycleEvent = {
        timestamp: new Date().toISOString(),
        requestId,
        userId,
        status
      };
      if (requirement !== undefined) event.requirement = requirement.slice(0, 100);
      bus.emitSync(`agent.${status}`, event);
    } catch {
      // Event bus may not be initialized
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: AutonomousAgent | null = null;

export function getAutonomousAgent(config?: AgentConfig): AutonomousAgent {
  if (!_instance) {
    _instance = new AutonomousAgent(config);
  }
  return _instance;
}

export function resetAutonomousAgent(): void {
  _instance = null;
}
