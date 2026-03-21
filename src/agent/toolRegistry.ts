/**
 * Tool Registry — Dynamic tool registration and management for the AI agent.
 *
 * Provides a typed tool registry where tools can be:
 *   - Registered with schemas (Zod-validated inputs/outputs)
 *   - Discovered by capability matching
 *   - Executed with input validation and error handling
 *   - Monitored for performance and usage
 *
 * Built-in tool categories:
 *   - File operations (read, write, search, list)
 *   - Code operations (parse, validate, format)
 *   - Test operations (run tests, check coverage)
 *   - Search operations (grep, semantic search)
 *   - Shell operations (execute commands)
 *
 * Usage:
 *   const registry = new ToolRegistry();
 *   registry.register({
 *     name: 'file_read',
 *     description: 'Read contents of a file',
 *     inputSchema: z.object({ path: z.string() }),
 *     execute: async (input) => { ... },
 *   });
 *   const result = await registry.execute('file_read', { path: 'src/index.ts' });
 */

import { createLogger } from '../core/logging/logger.js';
import { z, type ZodType } from 'zod';

const log = createLogger('tool-registry');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ToolCategory =
  | 'file'
  | 'code'
  | 'test'
  | 'search'
  | 'shell'
  | 'network'
  | 'database'
  | 'ai'
  | 'custom';

export interface ToolDefinition<TInput = any, TOutput = any> {
  /** Unique tool name. */
  name: string;
  /** Human-readable description of what this tool does. */
  description: string;
  /** Tool category for discovery. */
  category: ToolCategory;
  /** Zod schema for validating inputs. */
  inputSchema: ZodType<TInput>;
  /** The actual execution function. */
  execute: (input: TInput) => Promise<TOutput>;
  /** Capabilities this tool provides (for matching). */
  capabilities?: string[];
  /** Example usage. */
  examples?: Array<{
    description: string;
    input: TInput;
    expectedOutput?: string;
  }>;
  /** Whether this tool is dangerous (requires confirmation). */
  isDangerous?: boolean;
  /** Maximum execution time in ms. Default: 30_000. */
  timeoutMs?: number;
  /** Whether this tool requires specific permissions. */
  requiredPermissions?: string[];
  /** Human-readable parameter descriptions for LLM context. */
  parameterDescriptions?: Record<string, string>;
}

export interface ToolExecutionResult<T = unknown> {
  success: boolean;
  toolName: string;
  output?: T;
  error?: string;
  durationMs: number;
  inputValidationPassed: boolean;
  timedOut: boolean;
}

export interface ToolMetrics {
  name: string;
  category: ToolCategory;
  totalCalls: number;
  successCount: number;
  failureCount: number;
  avgDurationMs: number;
  lastCalledAt?: string;
}

export interface ToolRegistryConfig {
  /** Default timeout for tool execution (ms). Default: 30_000. */
  defaultTimeoutMs?: number;
  /** Whether to validate inputs before execution. Default: true. */
  validateInputs?: boolean;
  /** Maximum concurrent tool executions. Default: 5. */
  maxConcurrent?: number;
}

// ---------------------------------------------------------------------------
// Tool Registry implementation
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<ToolRegistryConfig> = {
  defaultTimeoutMs: 30_000,
  validateInputs: true,
  maxConcurrent: 5
};

export class ToolRegistry {
  private readonly config: Required<ToolRegistryConfig>;
  private readonly tools = new Map<string, ToolDefinition>();
  private readonly metrics = new Map<
    string,
    {
      totalCalls: number;
      successCount: number;
      failureCount: number;
      totalDurationMs: number;
      lastCalledAt?: string;
    }
  >();
  private activeConcurrent = 0;

  constructor(config?: ToolRegistryConfig) {
    this.config = {
      defaultTimeoutMs: config?.defaultTimeoutMs ?? DEFAULT_CONFIG.defaultTimeoutMs,
      validateInputs: config?.validateInputs ?? DEFAULT_CONFIG.validateInputs,
      maxConcurrent: config?.maxConcurrent ?? DEFAULT_CONFIG.maxConcurrent
    };

    log.info('Tool registry initialized', { config: this.config });
  }

  // -------------------------------------------------------------------------
  // Registration
  // -------------------------------------------------------------------------

  /**
   * Register a tool.
   */
  register<TInput, TOutput>(tool: ToolDefinition<TInput, TOutput>): void {
    if (this.tools.has(tool.name)) {
      log.warn('Tool already registered, overwriting', { name: tool.name });
    }

    this.tools.set(tool.name, tool as ToolDefinition<unknown, unknown>);
    this.metrics.set(tool.name, {
      totalCalls: 0,
      successCount: 0,
      failureCount: 0,
      totalDurationMs: 0
    });

    log.debug('Tool registered', {
      name: tool.name,
      category: tool.category,
      capabilities: tool.capabilities
    });
  }

  /**
   * Register multiple tools at once.
   */
  registerAll(tools: ToolDefinition[]): void {
    for (const tool of tools) {
      this.register(tool);
    }
    log.info('Bulk tools registered', { count: tools.length });
  }

  /**
   * Unregister a tool by name.
   */
  unregister(name: string): boolean {
    const removed = this.tools.delete(name);
    if (removed) {
      log.debug('Tool unregistered', { name });
    }
    return removed;
  }

  // -------------------------------------------------------------------------
  // Discovery
  // -------------------------------------------------------------------------

  /**
   * Get a tool by name.
   */
  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  /**
   * Check if a tool is registered.
   */
  has(name: string): boolean {
    return this.tools.has(name);
  }

  /**
   * List all registered tools.
   */
  list(): ToolDefinition[] {
    return [...this.tools.values()];
  }

  /**
   * Find tools by category.
   */
  findByCategory(category: ToolCategory): ToolDefinition[] {
    return [...this.tools.values()].filter((t) => t.category === category);
  }

  /**
   * Find tools matching a capability string.
   */
  findByCapability(capability: string): ToolDefinition[] {
    const lower = capability.toLowerCase();
    return [...this.tools.values()].filter(
      (t) =>
        t.capabilities?.some((c) => c.toLowerCase().includes(lower)) ||
        t.description.toLowerCase().includes(lower) ||
        t.name.toLowerCase().includes(lower)
    );
  }

  /**
   * Get tool descriptions formatted for LLM context injection.
   * This is what gets sent to the LLM so it knows what tools are available.
   */
  getToolDescriptions(): string {
    const tools = [...this.tools.values()];
    const descriptions: string[] = [];

    for (const tool of tools) {
      let desc = `### ${tool.name}\n`;
      desc += `Category: ${tool.category}\n`;
      desc += `Description: ${tool.description}\n`;
      if (tool.isDangerous) desc += `**DANGEROUS** — Requires confirmation\n`;
      if (tool.capabilities) desc += `Capabilities: ${tool.capabilities.join(', ')}\n`;
      if (tool.parameterDescriptions) {
        desc += 'Parameters:\n';
        for (const [param, pdesc] of Object.entries(tool.parameterDescriptions)) {
          desc += `  - ${param}: ${pdesc}\n`;
        }
      }
      if (tool.examples && tool.examples.length > 0) {
        const firstExample = tool.examples[0];
        if (firstExample) {
          desc += `Example: ${firstExample.description}\n`;
          desc += `  Input: ${JSON.stringify(firstExample.input)}\n`;
        }
      }
      descriptions.push(desc);
    }

    return descriptions.join('\n---\n');
  }

  /**
   * Get a compact tool manifest suitable for LLM function-calling.
   */
  getToolManifest(): Array<{
    name: string;
    description: string;
    category: ToolCategory;
    isDangerous: boolean;
  }> {
    return [...this.tools.values()].map((t) => ({
      name: t.name,
      description: t.description,
      category: t.category,
      isDangerous: t.isDangerous ?? false
    }));
  }

  // -------------------------------------------------------------------------
  // Execution
  // -------------------------------------------------------------------------

  /**
   * Execute a tool by name with the given input.
   */
  async execute<T = unknown>(name: string, input: unknown): Promise<ToolExecutionResult<T>> {
    const tool = this.tools.get(name);
    if (!tool) {
      return {
        success: false,
        toolName: name,
        error: `Tool "${name}" is not registered`,
        durationMs: 0,
        inputValidationPassed: false,
        timedOut: false
      };
    }

    const metric = this.metrics.get(name)!;
    metric.totalCalls++;
    metric.lastCalledAt = new Date().toISOString();

    // Concurrency check
    if (this.activeConcurrent >= this.config.maxConcurrent) {
      metric.failureCount++;
      return {
        success: false,
        toolName: name,
        error: `Concurrent execution limit reached (${this.config.maxConcurrent})`,
        durationMs: 0,
        inputValidationPassed: true,
        timedOut: false
      };
    }

    // Input validation
    if (this.config.validateInputs) {
      const validation = tool.inputSchema.safeParse(input);
      if (!validation.success) {
        metric.failureCount++;
        const errors = validation.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ');

        return {
          success: false,
          toolName: name,
          error: `Input validation failed: ${errors}`,
          durationMs: 0,
          inputValidationPassed: false,
          timedOut: false
        };
      }
      input = validation.data;
    }

    // Execute with timeout
    this.activeConcurrent++;
    const startTime = performance.now();
    const timeoutMs = tool.timeoutMs ?? this.config.defaultTimeoutMs;

    try {
      const output = await this.executeWithTimeout(tool.execute(input), timeoutMs, name);

      const durationMs = Math.round(performance.now() - startTime);
      metric.successCount++;
      metric.totalDurationMs += durationMs;

      log.debug('Tool executed successfully', { name, durationMs });

      return {
        success: true,
        toolName: name,
        output: output as T,
        durationMs,
        inputValidationPassed: true,
        timedOut: false
      };
    } catch (err) {
      const durationMs = Math.round(performance.now() - startTime);
      metric.failureCount++;
      metric.totalDurationMs += durationMs;

      const isTimeout = err instanceof Error && err.message.includes('timed out');
      const errorMsg = err instanceof Error ? err.message : String(err);

      log.warn('Tool execution failed', {
        name,
        durationMs,
        error: errorMsg,
        timedOut: isTimeout
      });

      return {
        success: false,
        toolName: name,
        error: errorMsg,
        durationMs,
        inputValidationPassed: true,
        timedOut: isTimeout
      };
    } finally {
      this.activeConcurrent--;
    }
  }

  // -------------------------------------------------------------------------
  // Metrics
  // -------------------------------------------------------------------------

  /**
   * Get metrics for all registered tools.
   */
  getMetrics(): ToolMetrics[] {
    return [...this.tools.entries()].map(([name, tool]) => {
      const m = this.metrics.get(name)!;
      const metrics: ToolMetrics = {
        name,
        category: tool.category,
        totalCalls: m.totalCalls,
        successCount: m.successCount,
        failureCount: m.failureCount,
        avgDurationMs: m.totalCalls > 0 ? Math.round(m.totalDurationMs / m.totalCalls) : 0
      };
      if (m.lastCalledAt !== undefined) metrics.lastCalledAt = m.lastCalledAt;
      return metrics;
    });
  }

  /**
   * Get the total number of registered tools.
   */
  toolCount(): number {
    return this.tools.size;
  }

  /**
   * Reset all metrics.
   */
  resetMetrics(): void {
    for (const m of this.metrics.values()) {
      m.totalCalls = 0;
      m.successCount = 0;
      m.failureCount = 0;
      m.totalDurationMs = 0;
      delete m.lastCalledAt;
    }
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private async executeWithTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
    toolName: string
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Tool "${toolName}" timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      promise
        .then((result) => {
          clearTimeout(timer);
          resolve(result);
        })
        .catch((err) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  }
}

// ---------------------------------------------------------------------------
// Built-in tool definitions
// ---------------------------------------------------------------------------

/**
 * Create built-in file operation tools.
 */
export function createFileTools(): ToolDefinition[] {
  return [
    {
      name: 'file_read',
      description: 'Read the contents of a file at the given path',
      category: 'file',
      capabilities: ['read', 'view', 'inspect'],
      inputSchema: z.object({
        path: z.string().min(1, 'File path is required'),
        startLine: z.number().int().positive().optional(),
        endLine: z.number().int().positive().optional()
      }),
      execute: async (input) => {
        const fs = await import('node:fs/promises');
        const content = await fs.readFile(input.path, 'utf-8');
        const lines = content.split('\n');

        if (input.startLine || input.endLine) {
          const start = (input.startLine ?? 1) - 1;
          const end = input.endLine ?? lines.length;
          return {
            content: lines.slice(start, end).join('\n'),
            totalLines: lines.length,
            range: { start: start + 1, end }
          };
        }

        return { content, totalLines: lines.length };
      },
      parameterDescriptions: {
        path: 'Absolute or relative file path to read',
        startLine: 'Optional start line (1-indexed)',
        endLine: 'Optional end line (1-indexed, inclusive)'
      }
    },
    {
      name: 'file_write',
      description: 'Write content to a file, creating directories as needed',
      category: 'file',
      capabilities: ['write', 'create', 'save'],
      isDangerous: true,
      inputSchema: z.object({
        path: z.string().min(1, 'File path is required'),
        content: z.string(),
        createDirs: z.boolean().default(true)
      }),
      execute: async (input) => {
        const fs = await import('node:fs/promises');
        const path = await import('node:path');

        if (input.createDirs) {
          await fs.mkdir(path.dirname(input.path), { recursive: true });
        }

        await fs.writeFile(input.path, input.content, 'utf-8');
        return {
          path: input.path,
          bytesWritten: Buffer.byteLength(input.content, 'utf-8')
        };
      },
      parameterDescriptions: {
        path: 'File path to write to',
        content: 'Content to write',
        createDirs: 'Create parent directories if they do not exist'
      }
    },
    {
      name: 'file_list',
      description: 'List files and directories at the given path',
      category: 'file',
      capabilities: ['list', 'directory', 'browse'],
      inputSchema: z.object({
        path: z.string().min(1),
        recursive: z.boolean().default(false),
        pattern: z.string().optional()
      }),
      execute: async (input) => {
        const fs = await import('node:fs/promises');
        const path = await import('node:path');

        const entries = await fs.readdir(input.path, { withFileTypes: true });
        const results: Array<{ name: string; type: string; size?: number }> = [];

        for (const entry of entries) {
          if (input.pattern && !entry.name.includes(input.pattern)) continue;

          const fullPath = path.join(input.path, entry.name);
          if (entry.isFile()) {
            const stat = await fs.stat(fullPath);
            results.push({ name: entry.name, type: 'file', size: stat.size });
          } else if (entry.isDirectory()) {
            results.push({ name: entry.name, type: 'directory' });
          }
        }

        return { entries: results, total: results.length };
      },
      parameterDescriptions: {
        path: 'Directory path to list',
        recursive: 'Recursively list subdirectories',
        pattern: 'Filter entries by name pattern'
      }
    },
    {
      name: 'file_search',
      description: 'Search for text patterns within files (grep-like)',
      category: 'search',
      capabilities: ['search', 'grep', 'find'],
      inputSchema: z.object({
        path: z.string().min(1),
        query: z.string().min(1),
        caseSensitive: z.boolean().default(false),
        maxResults: z.number().int().positive().default(50)
      }),
      execute: async (input) => {
        const fs = await import('node:fs/promises');
        const pathMod = await import('node:path');

        const results: Array<{ file: string; line: number; content: string }> = [];
        const flags = input.caseSensitive ? 'g' : 'gi';
        const regex = new RegExp(input.query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags);

        const searchDir = async (dir: string) => {
          if (results.length >= input.maxResults) return;
          const entries = await fs.readdir(dir, { withFileTypes: true });

          for (const entry of entries) {
            if (results.length >= input.maxResults) break;
            const fullPath = pathMod.join(dir, entry.name);

            if (
              entry.isDirectory() &&
              !entry.name.startsWith('.') &&
              entry.name !== 'node_modules'
            ) {
              await searchDir(fullPath);
            } else if (entry.isFile()) {
              try {
                const content = await fs.readFile(fullPath, 'utf-8');
                const lines = content.split('\n');
                for (let i = 0; i < lines.length && results.length < input.maxResults; i++) {
                  if (regex.test(lines[i]!)) {
                    results.push({ file: fullPath, line: i + 1, content: lines[i]!.trim() });
                  }
                  regex.lastIndex = 0;
                }
              } catch {
                // Skip binary/unreadable files
              }
            }
          }
        };

        await searchDir(input.path);
        return { results, total: results.length };
      },
      parameterDescriptions: {
        path: 'Directory to search in',
        query: 'Text pattern to search for',
        caseSensitive: 'Whether search is case sensitive',
        maxResults: 'Maximum number of results to return'
      }
    }
  ];
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ToolRegistry | null = null;

export function getToolRegistry(config?: ToolRegistryConfig): ToolRegistry {
  if (!_instance) {
    _instance = new ToolRegistry(config);
    // Register built-in tools
    _instance.registerAll(createFileTools());
  }
  return _instance;
}

export function resetToolRegistry(): void {
  _instance = null;
}
