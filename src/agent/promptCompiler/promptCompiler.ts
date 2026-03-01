/**
 * Prompt Compiler — Context-optimized prompt assembly with token budget management.
 *
 * Retrieves relevant context, compresses it to fit token budgets,
 * applies priority-ranked injection, and supports prompt versioning.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface ContextFragment {
  readonly id: string;
  readonly content: string;
  readonly source: string;
  readonly relevanceScore: number;
  readonly tokenCount: number;
  readonly category: 'code' | 'docs' | 'history' | 'schema' | 'config' | 'user';
  readonly timestamp: number;
}

export interface PromptTemplate {
  readonly id: string;
  readonly version: string;
  readonly systemPrompt: string;
  readonly userPromptTemplate: string;
  readonly contextSlots: ReadonlyArray<ContextSlot>;
  readonly maxTokens: number;
  readonly metadata?: Record<string, unknown>;
}

export interface ContextSlot {
  readonly name: string;
  readonly priority: number; // 1 = highest
  readonly maxTokens: number;
  readonly required: boolean;
  readonly categories: ReadonlyArray<ContextFragment['category']>;
}

export interface CompiledPrompt {
  readonly systemPrompt: string;
  readonly userPrompt: string;
  readonly totalTokens: number;
  readonly contextFragmentsUsed: number;
  readonly contextFragmentsDropped: number;
  readonly compressionRatio: number;
  readonly templateId: string;
  readonly templateVersion: string;
  readonly compiledAt: number;
}

export interface PromptCompilerConfig {
  readonly defaultMaxTokens: number;
  readonly compressionEnabled: boolean;
  readonly minRelevanceScore: number;
  readonly reserveTokensForResponse: number;
}

export interface CompilationStats {
  readonly totalCompilations: number;
  readonly avgTokenUsage: number;
  readonly avgCompressionRatio: number;
  readonly avgFragmentsUsed: number;
  readonly templateUsage: Map<string, number>;
}

// ── Default Config ─────────────────────────────────────────────────────────

const DEFAULT_CONFIG: PromptCompilerConfig = {
  defaultMaxTokens: 8192,
  compressionEnabled: true,
  minRelevanceScore: 0.3,
  reserveTokensForResponse: 2048,
};

// ── Token Estimation ───────────────────────────────────────────────────────

/** Rough token count estimation (4 chars ≈ 1 token). */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Compress text by removing extra whitespace and truncating. */
function compressText(text: string, maxTokens: number): string {
  // Remove excessive whitespace
  let compressed = text.replace(/\n{3,}/g, '\n\n').replace(/[ \t]+/g, ' ').trim();

  // Truncate to fit token budget
  const currentTokens = estimateTokens(compressed);
  if (currentTokens > maxTokens) {
    const charLimit = maxTokens * 4;
    compressed = compressed.slice(0, charLimit) + '\n... [truncated]';
  }

  return compressed;
}

// ── Prompt Compiler ────────────────────────────────────────────────────────

export class PromptCompiler {
  private readonly templates: Map<string, PromptTemplate> = new Map();
  private readonly config: PromptCompilerConfig;
  private compilationCount = 0;
  private totalTokensUsed = 0;
  private totalCompressionRatio = 0;
  private totalFragmentsUsed = 0;
  private readonly templateUsage: Map<string, number> = new Map();

  constructor(config: Partial<PromptCompilerConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /** Register a prompt template. */
  registerTemplate(template: PromptTemplate): void {
    this.templates.set(template.id, template);
  }

  /** Get a template by ID. */
  getTemplate(id: string): PromptTemplate | undefined {
    return this.templates.get(id);
  }

  /** List all registered template IDs. */
  listTemplates(): string[] {
    return Array.from(this.templates.keys());
  }

  /**
   * Compile a prompt from a template and context fragments.
   *
   * Process:
   * 1. Select the template
   * 2. Sort context fragments by relevance
   * 3. Filter by minimum relevance score
   * 4. Fill context slots by priority
   * 5. Compress if needed
   * 6. Assemble final prompt
   */
  compile(
    templateId: string,
    contextFragments: ContextFragment[],
    variables: Record<string, string> = {},
    tokenBudget?: number,
  ): CompiledPrompt {
    const template = this.templates.get(templateId);
    if (!template) {
      throw new Error(`Prompt template '${templateId}' not found.`);
    }

    const maxTokens = tokenBudget ?? template.maxTokens ?? this.config.defaultMaxTokens;
    const responseReserve = this.config.reserveTokensForResponse;
    const availableTokens = maxTokens - responseReserve;

    // Filter and sort fragments by relevance
    const eligible = contextFragments
      .filter((f) => f.relevanceScore >= this.config.minRelevanceScore)
      .sort((a, b) => b.relevanceScore - a.relevanceScore);

    // Build system prompt
    const systemPrompt = this.interpolate(template.systemPrompt, variables);
    const systemTokens = estimateTokens(systemPrompt);

    // Build user prompt base
    let userPromptBase = this.interpolate(template.userPromptTemplate, variables);
    const baseTokens = estimateTokens(userPromptBase);

    let remainingTokens = availableTokens - systemTokens - baseTokens;
    const usedFragments: ContextFragment[] = [];
    const droppedFragments: ContextFragment[] = [];
    let originalTotalTokens = 0;

    // Sort slots by priority (lower number = higher priority)
    const sortedSlots = [...template.contextSlots].sort((a, b) => a.priority - b.priority);

    // Fill each context slot
    const slotContents: Map<string, string> = new Map();

    for (const slot of sortedSlots) {
      const slotBudget = Math.min(slot.maxTokens, remainingTokens);
      if (slotBudget <= 0) {
        if (slot.required) {
          throw new Error(`Cannot fit required context slot '${slot.name}' within token budget.`);
        }
        continue;
      }

      // Find matching fragments for this slot
      const matching = eligible.filter(
        (f) => slot.categories.includes(f.category) && !usedFragments.includes(f),
      );

      let slotContent = '';
      let slotTokens = 0;

      for (const fragment of matching) {
        const fragTokens = fragment.tokenCount || estimateTokens(fragment.content);
        originalTotalTokens += fragTokens;

        if (slotTokens + fragTokens <= slotBudget) {
          slotContent += fragment.content + '\n\n';
          slotTokens += fragTokens;
          usedFragments.push(fragment);
        } else if (this.config.compressionEnabled) {
          // Try to compress and fit
          const compressed = compressText(fragment.content, slotBudget - slotTokens);
          const compressedTokens = estimateTokens(compressed);
          if (compressedTokens <= slotBudget - slotTokens) {
            slotContent += compressed + '\n\n';
            slotTokens += compressedTokens;
            usedFragments.push(fragment);
          } else {
            droppedFragments.push(fragment);
          }
        } else {
          droppedFragments.push(fragment);
        }
      }

      if (slotContent) {
        slotContents.set(slot.name, slotContent.trim());
        remainingTokens -= slotTokens;
      }
    }

    // Inject slot contents into user prompt
    for (const [slotName, content] of slotContents) {
      userPromptBase = userPromptBase.replace(`{{${slotName}}}`, content);
    }

    // Clean up any unfilled slots
    userPromptBase = userPromptBase.replace(/\{\{[^}]+\}\}/g, '');

    const totalTokens = systemTokens + estimateTokens(userPromptBase);
    const actualTotalTokens = originalTotalTokens || 1;
    const usedTokens = usedFragments.reduce((sum, f) => sum + (f.tokenCount || estimateTokens(f.content)), 0);
    const compressionRatio = actualTotalTokens > 0 ? usedTokens / actualTotalTokens : 1;

    // Track stats
    this.compilationCount++;
    this.totalTokensUsed += totalTokens;
    this.totalCompressionRatio += compressionRatio;
    this.totalFragmentsUsed += usedFragments.length;
    this.templateUsage.set(templateId, (this.templateUsage.get(templateId) ?? 0) + 1);

    return {
      systemPrompt,
      userPrompt: userPromptBase.trim(),
      totalTokens,
      contextFragmentsUsed: usedFragments.length,
      contextFragmentsDropped: droppedFragments.length,
      compressionRatio,
      templateId: template.id,
      templateVersion: template.version,
      compiledAt: Date.now(),
    };
  }

  /** Simple variable interpolation ({{var}} syntax). */
  private interpolate(template: string, variables: Record<string, string>): string {
    let result = template;
    for (const [key, value] of Object.entries(variables)) {
      result = result.replaceAll(`{{${key}}}`, value);
    }
    return result;
  }

  /** Get compilation statistics. */
  getStats(): CompilationStats {
    return {
      totalCompilations: this.compilationCount,
      avgTokenUsage: this.compilationCount > 0 ? this.totalTokensUsed / this.compilationCount : 0,
      avgCompressionRatio: this.compilationCount > 0 ? this.totalCompressionRatio / this.compilationCount : 0,
      avgFragmentsUsed: this.compilationCount > 0 ? this.totalFragmentsUsed / this.compilationCount : 0,
      templateUsage: new Map(this.templateUsage),
    };
  }

  /** Create default templates for common tasks. */
  static createDefaultTemplates(): PromptTemplate[] {
    return [
      {
        id: 'code-generation',
        version: '1.0.0',
        systemPrompt:
          'You are an expert software engineer. Generate production-quality code that follows best practices, includes error handling, and is well-documented.',
        userPromptTemplate: `## Task
{{task}}

## Project Context
{{project_context}}

## Relevant Code
{{code_context}}

## Requirements
- Follow existing code conventions
- Include proper error handling
- Add JSDoc comments
- Write type-safe TypeScript`,
        contextSlots: [
          { name: 'project_context', priority: 1, maxTokens: 2000, required: false, categories: ['docs', 'config', 'schema'] },
          { name: 'code_context', priority: 2, maxTokens: 3000, required: false, categories: ['code', 'history'] },
        ],
        maxTokens: 8192,
      },
      {
        id: 'code-review',
        version: '1.0.0',
        systemPrompt:
          'You are a senior code reviewer. Analyze code for correctness, performance, security, and maintainability.',
        userPromptTemplate: `## Code to Review
{{code_context}}

## Project Standards
{{project_context}}

## Review Focus
- Correctness and edge cases
- Performance implications
- Security vulnerabilities
- Code style and maintainability`,
        contextSlots: [
          { name: 'code_context', priority: 1, maxTokens: 4000, required: true, categories: ['code'] },
          { name: 'project_context', priority: 2, maxTokens: 1500, required: false, categories: ['docs', 'config'] },
        ],
        maxTokens: 8192,
      },
      {
        id: 'test-generation',
        version: '1.0.0',
        systemPrompt:
          'You are a testing expert. Generate comprehensive unit tests with edge cases, mocking, and clear assertions.',
        userPromptTemplate: `## Code Under Test
{{code_context}}

## Testing Framework
{{project_context}}

## Requirements
- Cover happy path and edge cases
- Mock external dependencies
- Use descriptive test names
- Achieve high branch coverage`,
        contextSlots: [
          { name: 'code_context', priority: 1, maxTokens: 3000, required: true, categories: ['code'] },
          { name: 'project_context', priority: 2, maxTokens: 1500, required: false, categories: ['docs', 'config', 'history'] },
        ],
        maxTokens: 8192,
      },
    ];
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let instance: PromptCompiler | null = null;

export function getPromptCompiler(config?: Partial<PromptCompilerConfig>): PromptCompiler {
  if (!instance) {
    instance = new PromptCompiler(config);
    for (const tmpl of PromptCompiler.createDefaultTemplates()) {
      instance.registerTemplate(tmpl);
    }
  }
  return instance;
}
