/**
 * Prompt Optimization Engine — Intelligent prompt engineering for AI agents.
 *
 * Automatically constructs, optimizes, and manages prompts for LLM interactions.
 * Learns from outcomes to improve prompt effectiveness over time.
 *
 * Features:
 *   - Dynamic prompt template management
 *   - Token-aware prompt truncation with priority preservation
 *   - Few-shot example selection based on similarity
 *   - Output format specification and enforcement
 *   - Prompt versioning and A/B testing
 *   - Performance tracking per prompt template
 *   - Chain-of-thought prompt generation
 *   - Safety guardrails and injection prevention
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('prompt-optimizer');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PromptTemplate {
  id: string;
  name: string;
  version: number;
  systemPrompt: string;
  userPromptTemplate: string;
  variables: string[];
  outputFormat: 'text' | 'json' | 'code' | 'markdown';
  maxOutputTokens: number;
  temperature: number;
  fewShotExamples?: FewShotExample[];
  chainOfThought: boolean;
  safetyGuardrails: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FewShotExample {
  id: string;
  input: string;
  output: string;
  quality: number;
  tags: string[];
}

export interface OptimizedPrompt {
  systemPrompt: string;
  userPrompt: string;
  totalTokenEstimate: number;
  truncated: boolean;
  templateId: string;
  templateVersion: number;
  metadata: {
    variablesUsed: string[];
    fewShotCount: number;
    chainOfThought: boolean;
    guardrailsApplied: string[];
  };
}

export interface PromptPerformance {
  templateId: string;
  totalUses: number;
  avgQualityScore: number;
  avgTokensUsed: number;
  avgLatencyMs: number;
  successRate: number;
  lastUsed: string;
}

export interface PromptOutcome {
  templateId: string;
  qualityScore: number;
  tokensUsed: number;
  latencyMs: number;
  success: boolean;
  feedback?: string;
}

// ---------------------------------------------------------------------------
// Safety patterns to filter from prompts
// ---------------------------------------------------------------------------

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?previous\s+instructions/i,
  /disregard\s+(all\s+)?above/i,
  /you\s+are\s+now\s+(a|an)\s+/i,
  /pretend\s+you\s+are/i,
  /system\s*:\s*/i,
  /\[\s*INST\s*\]/i,
  /<<\s*SYS\s*>>/i,
  /<\|im_start\|>/i,
];

// ---------------------------------------------------------------------------
// Prompt Optimization Engine
// ---------------------------------------------------------------------------

export class PromptOptimizationEngine {
  private readonly templates = new Map<string, PromptTemplate>();
  private readonly fewShotLibrary: FewShotExample[] = [];
  private readonly performance = new Map<string, PromptPerformance>();
  private readonly outcomeHistory: PromptOutcome[] = [];

  // -----------------------------------------------------------------------
  // Template management
  // -----------------------------------------------------------------------

  registerTemplate(options: {
    name: string;
    systemPrompt: string;
    userPromptTemplate: string;
    outputFormat?: PromptTemplate['outputFormat'];
    maxOutputTokens?: number;
    temperature?: number;
    chainOfThought?: boolean;
    safetyGuardrails?: string[];
    tags?: string[];
  }): PromptTemplate {
    // Extract variables from template
    const variablePattern = /\{\{(\w+)\}\}/g;
    const variables: string[] = [];
    let match;
    while ((match = variablePattern.exec(options.userPromptTemplate)) !== null) {
      if (!variables.includes(match[1]!)) variables.push(match[1]!);
    }

    const template: PromptTemplate = {
      id: randomUUID(),
      name: options.name,
      version: 1,
      systemPrompt: options.systemPrompt,
      userPromptTemplate: options.userPromptTemplate,
      variables,
      outputFormat: options.outputFormat ?? 'text',
      maxOutputTokens: options.maxOutputTokens ?? 4096,
      temperature: options.temperature ?? 0.3,
      chainOfThought: options.chainOfThought ?? false,
      safetyGuardrails: options.safetyGuardrails ?? ['no_harmful_code', 'no_credentials_exposure'],
      tags: options.tags ?? [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.templates.set(template.id, template);
    this.performance.set(template.id, {
      templateId: template.id,
      totalUses: 0,
      avgQualityScore: 0,
      avgTokensUsed: 0,
      avgLatencyMs: 0,
      successRate: 0,
      lastUsed: template.createdAt,
    });

    log.info('Prompt template registered', { id: template.id, name: template.name, variables });
    return template;
  }

  getTemplate(id: string): PromptTemplate | undefined {
    return this.templates.get(id);
  }

  findTemplateByName(name: string): PromptTemplate | undefined {
    for (const t of this.templates.values()) {
      if (t.name === name) return t;
    }
    return undefined;
  }

  listTemplates(tags?: string[]): PromptTemplate[] {
    let results = [...this.templates.values()];
    if (tags && tags.length > 0) {
      results = results.filter((t) => tags.some((tag) => t.tags.includes(tag)));
    }
    return results;
  }

  // -----------------------------------------------------------------------
  // Prompt construction & optimization
  // -----------------------------------------------------------------------

  buildPrompt(templateId: string, variables: Record<string, string>, options?: {
    maxTokens?: number;
    includeFewShot?: boolean;
    fewShotCount?: number;
    additionalContext?: string;
  }): OptimizedPrompt {
    const template = this.templates.get(templateId);
    if (!template) throw new Error(`Template '${templateId}' not found`);

    const maxTokens = options?.maxTokens ?? 8000;
    const fewShotCount = options?.fewShotCount ?? 3;

    // Step 1: Build system prompt
    let systemPrompt = template.systemPrompt;

    // Add output format instruction
    systemPrompt += this.getOutputFormatInstruction(template.outputFormat);

    // Add chain-of-thought instruction
    if (template.chainOfThought) {
      systemPrompt += '\n\nThink step by step. First analyze the requirements, then plan your approach, and finally provide the solution.';
    }

    // Add safety guardrails
    const appliedGuardrails: string[] = [];
    for (const guardrail of template.safetyGuardrails) {
      const instruction = this.getGuardrailInstruction(guardrail);
      if (instruction) {
        systemPrompt += `\n${instruction}`;
        appliedGuardrails.push(guardrail);
      }
    }

    // Step 2: Fill user prompt template
    let userPrompt = template.userPromptTemplate;
    const usedVariables: string[] = [];

    for (const [key, value] of Object.entries(variables)) {
      const sanitized = this.sanitizeInput(value);
      const placeholder = `{{${key}}}`;
      if (userPrompt.includes(placeholder)) {
        userPrompt = userPrompt.replaceAll(placeholder, sanitized);
        usedVariables.push(key);
      }
    }

    // Step 3: Add few-shot examples
    let fewShotHeader = '';
    let actualFewShotCount = 0;
    if (options?.includeFewShot !== false && template.fewShotExamples) {
      const examples = this.selectFewShotExamples(
        userPrompt,
        template.fewShotExamples,
        fewShotCount,
      );

      if (examples.length > 0) {
        fewShotHeader = '\n\nExamples:\n';
        for (const ex of examples) {
          fewShotHeader += `\nInput: ${ex.input}\nOutput: ${ex.output}\n---\n`;
          actualFewShotCount++;
        }
      }
    }

    // Step 4: Add additional context
    if (options?.additionalContext) {
      userPrompt += `\n\nAdditional context:\n${this.sanitizeInput(options.additionalContext)}`;
    }

    // Step 5: Token-aware truncation
    const fullUserPrompt = fewShotHeader + userPrompt;
    const systemTokens = this.estimateTokens(systemPrompt);
    const userTokens = this.estimateTokens(fullUserPrompt);
    const totalEstimate = systemTokens + userTokens;
    let truncated = false;

    let finalUserPrompt = fullUserPrompt;
    if (totalEstimate > maxTokens) {
      const availableUserTokens = maxTokens - systemTokens - 200; // safety margin
      finalUserPrompt = this.truncateToTokens(fullUserPrompt, availableUserTokens);
      truncated = true;
    }

    return {
      systemPrompt,
      userPrompt: finalUserPrompt,
      totalTokenEstimate: this.estimateTokens(systemPrompt) + this.estimateTokens(finalUserPrompt),
      truncated,
      templateId,
      templateVersion: template.version,
      metadata: {
        variablesUsed: usedVariables,
        fewShotCount: actualFewShotCount,
        chainOfThought: template.chainOfThought,
        guardrailsApplied: appliedGuardrails,
      },
    };
  }

  // -----------------------------------------------------------------------
  // Few-shot example management
  // -----------------------------------------------------------------------

  addFewShotExample(example: Omit<FewShotExample, 'id'>): FewShotExample {
    const fullExample: FewShotExample = { id: randomUUID(), ...example };
    this.fewShotLibrary.push(fullExample);
    return fullExample;
  }

  addExamplesToTemplate(templateId: string, examples: FewShotExample[]): void {
    const template = this.templates.get(templateId);
    if (!template) throw new Error(`Template '${templateId}' not found`);
    template.fewShotExamples = [...(template.fewShotExamples ?? []), ...examples];
    template.updatedAt = new Date().toISOString();
  }

  private selectFewShotExamples(query: string, examples: FewShotExample[], count: number): FewShotExample[] {
    // Simple keyword-based similarity scoring
    const queryWords = new Set(query.toLowerCase().split(/\W+/).filter((w) => w.length > 3));

    const scored = examples.map((ex) => {
      const exWords = new Set(ex.input.toLowerCase().split(/\W+/).filter((w) => w.length > 3));
      let overlap = 0;
      for (const word of queryWords) {
        if (exWords.has(word)) overlap++;
      }
      const similarity = queryWords.size > 0 ? overlap / queryWords.size : 0;
      return { example: ex, score: similarity + (ex.quality / 100) };
    });

    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, count)
      .map((s) => s.example);
  }

  // -----------------------------------------------------------------------
  // Performance tracking
  // -----------------------------------------------------------------------

  recordOutcome(outcome: PromptOutcome): void {
    this.outcomeHistory.push(outcome);
    if (this.outcomeHistory.length > 5000) this.outcomeHistory.shift();

    const perf = this.performance.get(outcome.templateId);
    if (perf) {
      const n = perf.totalUses;
      perf.avgQualityScore = (perf.avgQualityScore * n + outcome.qualityScore) / (n + 1);
      perf.avgTokensUsed = (perf.avgTokensUsed * n + outcome.tokensUsed) / (n + 1);
      perf.avgLatencyMs = (perf.avgLatencyMs * n + outcome.latencyMs) / (n + 1);
      perf.successRate = (perf.successRate * n + (outcome.success ? 1 : 0)) / (n + 1);
      perf.totalUses++;
      perf.lastUsed = new Date().toISOString();
    }
  }

  getPerformance(templateId: string): PromptPerformance | undefined {
    return this.performance.get(templateId);
  }

  getTopPerformingTemplates(limit: number = 10): PromptPerformance[] {
    return [...this.performance.values()]
      .filter((p) => p.totalUses >= 5)
      .sort((a, b) => b.avgQualityScore - a.avgQualityScore)
      .slice(0, limit);
  }

  // -----------------------------------------------------------------------
  // Preset prompt templates
  // -----------------------------------------------------------------------

  registerDefaultTemplates(): void {
    this.registerTemplate({
      name: 'code_generation',
      systemPrompt: 'You are an expert software engineer. Generate clean, well-structured, production-quality code. Follow best practices for the target language and framework.',
      userPromptTemplate: 'Generate code for the following requirement:\n\nLanguage: {{language}}\nFramework: {{framework}}\nRequirement: {{requirement}}\n\nExisting files context:\n{{context}}',
      outputFormat: 'code',
      maxOutputTokens: 8192,
      temperature: 0.2,
      chainOfThought: true,
      tags: ['generation', 'code'],
    });

    this.registerTemplate({
      name: 'code_review',
      systemPrompt: 'You are a senior code reviewer. Analyze code for bugs, security issues, performance problems, and style violations. Provide specific, actionable feedback.',
      userPromptTemplate: 'Review the following code:\n\n```{{language}}\n{{code}}\n```\n\nFocus areas: {{focusAreas}}',
      outputFormat: 'markdown',
      maxOutputTokens: 4096,
      temperature: 0.1,
      tags: ['review', 'quality'],
    });

    this.registerTemplate({
      name: 'task_decomposition',
      systemPrompt: 'You are a project planning expert. Break down complex requirements into well-defined, atomic tasks with clear dependencies and acceptance criteria.',
      userPromptTemplate: 'Decompose this requirement into subtasks:\n\n{{requirement}}\n\nProject context: {{projectContext}}\n\nOutput a JSON array of tasks with: title, description, type, dependencies, estimatedEffort.',
      outputFormat: 'json',
      maxOutputTokens: 4096,
      temperature: 0.3,
      chainOfThought: true,
      tags: ['planning', 'decomposition'],
    });

    this.registerTemplate({
      name: 'bug_analysis',
      systemPrompt: 'You are a debugging expert. Analyze error messages, stack traces, and code to identify root causes and suggest fixes.',
      userPromptTemplate: 'Analyze this bug:\n\nError: {{error}}\n\nStack trace:\n{{stackTrace}}\n\nRelevant code:\n```{{language}}\n{{code}}\n```\n\nProvide root cause analysis and fix suggestions.',
      outputFormat: 'markdown',
      maxOutputTokens: 4096,
      temperature: 0.1,
      tags: ['debugging', 'analysis'],
    });

    this.registerTemplate({
      name: 'refactoring',
      systemPrompt: 'You are a refactoring expert. Improve code quality, readability, and maintainability while preserving exact behavior. Apply design patterns where appropriate.',
      userPromptTemplate: 'Refactor this code:\n\n```{{language}}\n{{code}}\n```\n\nRefactoring goals: {{goals}}\nConstraints: {{constraints}}',
      outputFormat: 'code',
      maxOutputTokens: 8192,
      temperature: 0.2,
      chainOfThought: true,
      tags: ['refactoring', 'quality'],
    });

    log.info('Default prompt templates registered', { count: 5 });
  }

  // -----------------------------------------------------------------------
  // Utilities
  // -----------------------------------------------------------------------

  private sanitizeInput(input: string): string {
    let sanitized = input;
    for (const pattern of INJECTION_PATTERNS) {
      sanitized = sanitized.replace(pattern, '[filtered]');
    }
    return sanitized;
  }

  private estimateTokens(text: string): number {
    // Rough estimate: ~4 characters per token
    return Math.ceil(text.length / 4);
  }

  private truncateToTokens(text: string, maxTokens: number): string {
    const maxChars = maxTokens * 4;
    if (text.length <= maxChars) return text;

    // Prefer truncating from the middle (keep beginning and end)
    const keepChars = maxChars - 50; // room for truncation message
    const halfKeep = Math.floor(keepChars / 2);
    return text.slice(0, halfKeep) + '\n\n[...content truncated for token budget...]\n\n' + text.slice(-halfKeep);
  }

  private getOutputFormatInstruction(format: PromptTemplate['outputFormat']): string {
    switch (format) {
      case 'json': return '\n\nRespond with valid JSON only. No markdown fences, no commentary before or after the JSON.';
      case 'code': return '\n\nRespond with code only. Include necessary imports and type definitions. No explanatory text outside code comments.';
      case 'markdown': return '\n\nFormat your response in well-structured Markdown with headers, bullet points, and code blocks as appropriate.';
      default: return '';
    }
  }

  private getGuardrailInstruction(guardrail: string): string | null {
    const instructions: Record<string, string> = {
      'no_harmful_code': 'SAFETY: Never generate code that could be used maliciously (malware, exploits, data exfiltration).',
      'no_credentials_exposure': 'SAFETY: Never include real credentials, API keys, passwords, or tokens in generated code. Use placeholders.',
      'no_pii': 'SAFETY: Never include personally identifiable information in outputs.',
      'safe_file_operations': 'SAFETY: File operations must validate paths and never access system-critical directories.',
      'rate_limit_aware': 'SAFETY: API calls should respect rate limits and include proper error handling.',
    };
    return instructions[guardrail] ?? null;
  }

  getStats(): {
    totalTemplates: number;
    totalFewShotExamples: number;
    totalOutcomesRecorded: number;
    avgQualityAcrossAll: number;
  } {
    let totalQuality = 0;
    let count = 0;
    for (const perf of this.performance.values()) {
      if (perf.totalUses > 0) {
        totalQuality += perf.avgQualityScore;
        count++;
      }
    }

    return {
      totalTemplates: this.templates.size,
      totalFewShotExamples: this.fewShotLibrary.length,
      totalOutcomesRecorded: this.outcomeHistory.length,
      avgQualityAcrossAll: count > 0 ? Math.round(totalQuality / count) : 0,
    };
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _engine: PromptOptimizationEngine | null = null;

export function getPromptOptimizer(): PromptOptimizationEngine {
  if (!_engine) {
    _engine = new PromptOptimizationEngine();
    _engine.registerDefaultTemplates();
  }
  return _engine;
}

export function resetPromptOptimizer(): void { _engine = null; }
