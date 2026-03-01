/**
 * Agent Tool Registry
 *
 * A framework for registering, discovering, and dispatching tools
 * that the AI agent can call during code generation tasks.
 *
 * Each tool has:
 *  - A unique name
 *  - A description (included in the agent's system prompt)
 *  - A Zod parameter schema (for validation)
 *  - A risk level (safe / moderate / dangerous)
 *  - An execute function
 *
 * The registry enforces parameter validation, timeout limits,
 * and logging for every tool invocation.
 */
import { z, type ZodType } from 'zod';
import { createLogger } from '../../core/logging/logger.js';
import { AgentError, ErrorCode } from '../../core/errors/appError.js';

const log = createLogger('tool-registry');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ToolRiskLevel = 'safe' | 'moderate' | 'dangerous';

export interface ToolResult {
  success: boolean;
  output: string;
  data?: unknown;
  error?: string;
  durationMs?: number;
}

export interface ToolDefinition<TParams = unknown> {
  name: string;
  description: string;
  parameters: ZodType<TParams>;
  risk: ToolRiskLevel;
  timeoutMs?: number;
  execute: (params: TParams) => Promise<ToolResult>;
}

export interface ToolCallRecord {
  toolName: string;
  params: unknown;
  result: ToolResult;
  timestamp: string;
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Tool Registry
// ---------------------------------------------------------------------------

export class ToolRegistry {
  private tools: Map<string, ToolDefinition> = new Map();
  private callHistory: ToolCallRecord[] = [];
  private maxHistorySize: number;

  constructor(options?: { maxHistorySize?: number }) {
    this.maxHistorySize = options?.maxHistorySize ?? 1000;
  }

  /**
   * Register a tool.
   */
  register<TParams>(tool: ToolDefinition<TParams>): void {
    if (this.tools.has(tool.name)) {
      log.warn('Tool already registered, overwriting', { toolName: tool.name });
    }
    this.tools.set(tool.name, tool as ToolDefinition);
    log.debug('Tool registered', { toolName: tool.name, risk: tool.risk });
  }

  /**
   * Register multiple tools at once.
   */
  registerAll(tools: Array<ToolDefinition<unknown>>): void {
    for (const tool of tools) {
      this.register(tool);
    }
  }

  /**
   * Unregister a tool.
   */
  unregister(name: string): boolean {
    return this.tools.delete(name);
  }

  /**
   * Check if a tool exists.
   */
  has(name: string): boolean {
    return this.tools.has(name);
  }

  /**
   * Get a tool definition.
   */
  get(name: string): ToolDefinition | undefined {
    return this.tools.get(name);
  }

  /**
   * List all registered tools.
   */
  listTools(): Array<{
    name: string;
    description: string;
    risk: ToolRiskLevel;
    parameters: unknown;
  }> {
    return Array.from(this.tools.values()).map((t) => ({
      name: t.name,
      description: t.description,
      risk: t.risk,
      parameters: t.parameters,
    }));
  }

  /**
   * List tool names only.
   */
  listToolNames(): string[] {
    return Array.from(this.tools.keys()).sort();
  }

  /**
   * Execute a tool by name with the given parameters.
   *
   * Validates parameters, enforces timeout, and records the call.
   */
  async execute(name: string, rawParams: unknown): Promise<ToolResult> {
    const tool = this.tools.get(name);
    if (!tool) {
      throw new AgentError(`Tool '${name}' not found`, {
        code: ErrorCode.AGENT_FAILED,
        details: { availableTools: this.listToolNames() },
      });
    }

    // Validate parameters
    const parseResult = tool.parameters.safeParse(rawParams);
    if (!parseResult.success) {
      const errorMsg = parseResult.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ');
      return {
        success: false,
        output: '',
        error: `Invalid parameters for tool '${name}': ${errorMsg}`,
      };
    }

    const startTime = performance.now();
    const timeoutMs = tool.timeoutMs ?? 30_000;

    try {
      // Execute with timeout
      const resultPromise = tool.execute(parseResult.data);
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error(`Tool '${name}' timed out after ${timeoutMs}ms`)), timeoutMs),
      );

      const result = await Promise.race([resultPromise, timeoutPromise]);
      const durationMs = Math.round(performance.now() - startTime);

      // Record call
      this.recordCall({
        toolName: name,
        params: parseResult.data,
        result: { ...result, durationMs },
        timestamp: new Date().toISOString(),
        durationMs,
      });

      log.debug('Tool executed', {
        toolName: name,
        success: result.success,
        durationMs,
      });

      return { ...result, durationMs };
    } catch (err) {
      const durationMs = Math.round(performance.now() - startTime);
      const errorResult: ToolResult = {
        success: false,
        output: '',
        error: err instanceof Error ? err.message : String(err),
        durationMs,
      };

      this.recordCall({
        toolName: name,
        params: parseResult.data,
        result: errorResult,
        timestamp: new Date().toISOString(),
        durationMs,
      });

      log.error(`Tool '${name}' failed`, err instanceof Error ? err : undefined, { durationMs });

      return errorResult;
    }
  }

  /**
   * Generate tool descriptions for inclusion in the agent's system prompt.
   */
  generateToolDescriptions(): string {
    const lines: string[] = ['Available tools:'];

    for (const tool of this.tools.values()) {
      lines.push(`\n### ${tool.name} [${tool.risk}]`);
      lines.push(tool.description);

      // Extract parameter info from Zod schema
      if (tool.parameters instanceof z.ZodObject) {
        const shape = tool.parameters.shape as Record<string, ZodType>;
        const params = Object.entries(shape).map(([key, schema]) => {
          const isOptional = schema.isOptional();
          return `  - ${key}${isOptional ? '?' : ''}: ${getZodTypeName(schema)}`;
        });
        if (params.length > 0) {
          lines.push('Parameters:');
          lines.push(...params);
        }
      }
    }

    return lines.join('\n');
  }

  /**
   * Get call history.
   */
  getCallHistory(limit?: number): ToolCallRecord[] {
    const slice = limit ? this.callHistory.slice(-limit) : this.callHistory;
    return [...slice];
  }

  /**
   * Get call statistics.
   */
  getCallStats(): Record<string, { calls: number; successes: number; failures: number; avgDurationMs: number }> {
    const stats: Record<string, { calls: number; successes: number; failures: number; totalMs: number }> = {};

    for (const record of this.callHistory) {
      if (!stats[record.toolName]) {
        stats[record.toolName] = { calls: 0, successes: 0, failures: 0, totalMs: 0 };
      }
      const s = stats[record.toolName]!;
      s.calls++;
      if (record.result.success) s.successes++;
      else s.failures++;
      s.totalMs += record.durationMs;
    }

    const result: Record<string, { calls: number; successes: number; failures: number; avgDurationMs: number }> = {};
    for (const [name, s] of Object.entries(stats)) {
      result[name] = {
        calls: s.calls,
        successes: s.successes,
        failures: s.failures,
        avgDurationMs: s.calls > 0 ? Math.round(s.totalMs / s.calls) : 0,
      };
    }
    return result;
  }

  /**
   * Clear call history.
   */
  clearHistory(): void {
    this.callHistory = [];
  }

  // -------------------------------------------------------------------------
  // Internal
  // -------------------------------------------------------------------------

  private recordCall(record: ToolCallRecord): void {
    this.callHistory.push(record);
    if (this.callHistory.length > this.maxHistorySize) {
      this.callHistory = this.callHistory.slice(-Math.floor(this.maxHistorySize * 0.8));
    }
  }
}

// ---------------------------------------------------------------------------
// Helper to extract type name from Zod schema
// ---------------------------------------------------------------------------

function getZodTypeName(schema: unknown): string {
  if (schema instanceof z.ZodString) return 'string';
  if (schema instanceof z.ZodNumber) return 'number';
  if (schema instanceof z.ZodBoolean) return 'boolean';
  if (schema instanceof z.ZodArray) return 'array';
  if (schema instanceof z.ZodObject) return 'object';
  if (schema instanceof z.ZodEnum) {
    const options = (schema as unknown as { options: readonly string[] }).options;
    return `enum(${options.join('|')})`;
  }
  if (schema instanceof z.ZodOptional) return `${getZodTypeName(schema.unwrap())}?`;
  return 'unknown';
}

// ---------------------------------------------------------------------------
// Built-in tool definitions
// ---------------------------------------------------------------------------

import fs from 'node:fs/promises';
import path from 'node:path';
import { execShell } from '../../local/exec.js';

/**
 * Create the standard set of built-in tools for the agent.
 */
export function createBuiltinTools(projectRoot: string): Array<ToolDefinition<unknown>> {
  return [
    {
      name: 'read_file',
      description: 'Read the contents of a file at the given path (relative to project root).',
      parameters: z.object({ path: z.string() }),
      risk: 'safe',
      execute: async (params) => {
        const p = params as { path: string };
        try {
          const content = await fs.readFile(path.resolve(projectRoot, p.path), 'utf8');
          return { success: true, output: content };
        } catch (err) {
          return { success: false, output: '', error: `Failed to read file: ${err}` };
        }
      },
    },
    {
      name: 'write_file',
      description: 'Write content to a file at the given path (creates parent directories).',
      parameters: z.object({ path: z.string(), content: z.string() }),
      risk: 'moderate',
      execute: async (params) => {
        const p = params as { path: string; content: string };
        try {
          const fullPath = path.resolve(projectRoot, p.path);
          await fs.mkdir(path.dirname(fullPath), { recursive: true });
          await fs.writeFile(fullPath, p.content, 'utf8');
          return { success: true, output: `Wrote ${p.content.length} bytes to ${p.path}` };
        } catch (err) {
          return { success: false, output: '', error: `Failed to write file: ${err}` };
        }
      },
    },
    {
      name: 'list_files',
      description: 'List files and directories at the given path.',
      parameters: z.object({ path: z.string().default('.'), recursive: z.boolean().default(false) }),
      risk: 'safe',
      execute: async (params) => {
        const p = params as { path: string; recursive: boolean };
        try {
          const fullPath = path.resolve(projectRoot, p.path);
          const entries = await fs.readdir(fullPath, { withFileTypes: true, recursive: p.recursive });
          const listing = entries.map((e) => `${e.isDirectory() ? 'd' : 'f'} ${e.name}`).join('\n');
          return { success: true, output: listing };
        } catch (err) {
          return { success: false, output: '', error: `Failed to list files: ${err}` };
        }
      },
    },
    {
      name: 'search_code',
      description: 'Search for a pattern in files under the project root using grep.',
      parameters: z.object({ pattern: z.string(), fileGlob: z.string().default('*') }),
      risk: 'safe',
      execute: async (params) => {
        const p = params as { pattern: string; fileGlob: string };
        try {
          const result = await execShell(`grep -rn --include="${p.fileGlob}" "${p.pattern}" .`, {
            cwd: projectRoot,
            timeoutMs: 10_000,
          });
          return { success: true, output: result.stdout.slice(0, 10_000) };
        } catch (err) {
          return { success: false, output: '', error: `Search failed: ${err}` };
        }
      },
    },
    {
      name: 'run_command',
      description: 'Execute a shell command in the project root. Use cautiously.',
      parameters: z.object({ command: z.string(), timeoutMs: z.number().default(30_000) }),
      risk: 'dangerous',
      execute: async (params) => {
        const p = params as { command: string; timeoutMs: number };
        try {
          const result = await execShell(p.command, {
            cwd: projectRoot,
            timeoutMs: p.timeoutMs,
          });
          return {
            success: result.exitCode === 0,
            output: result.stdout.slice(0, 10_000),
            error: result.exitCode !== 0 ? result.stderr.slice(0, 5_000) : undefined,
          };
        } catch (err) {
          return { success: false, output: '', error: `Command failed: ${err}` };
        }
      },
    },
  ] as Array<ToolDefinition<unknown>>;
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _defaultRegistry: ToolRegistry | null = null;

export function getToolRegistry(): ToolRegistry {
  if (!_defaultRegistry) {
    _defaultRegistry = new ToolRegistry();
  }
  return _defaultRegistry;
}

export function resetToolRegistry(): void {
  _defaultRegistry = null;
}
