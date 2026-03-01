/**
 * Python Bridge — TypeScript ↔ Python interop layer.
 *
 * Allows the TypeScript SaaS layer to invoke Python services in the
 * `platform/` directory. Uses child_process spawning with JSON-over-stdio
 * as the IPC protocol.
 *
 * This preserves the existing Python codebase (AI engine, code validator,
 * marketplace, etc.) while keeping the TS layer as the primary runtime.
 *
 * Usage:
 *   const bridge = getPythonBridge();
 *   const result = await bridge.invoke('ai_engine', 'generate', { prompt: '...' });
 */

import { spawn } from 'node:child_process';
import { resolve, join } from 'node:path';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('python-bridge');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PythonBridgeConfig {
  /** Path to the Python executable (default: 'python3' or 'python'). */
  pythonPath: string;
  /** Path to the platform directory (default: './platform'). */
  platformDir: string;
  /** Timeout for Python invocations in ms (default: 30_000). */
  timeoutMs: number;
  /** Maximum concurrent Python processes (default: 4). */
  maxConcurrency: number;
  /** Enable response caching (default: true). */
  enableCache: boolean;
  /** Cache TTL in ms (default: 300_000 = 5 min). */
  cacheTtlMs: number;
}

export interface PythonInvocationResult {
  success: boolean;
  data?: unknown;
  error?: string;
  durationMs: number;
  fromCache: boolean;
}

interface CacheEntry {
  result: PythonInvocationResult;
  expiresAt: number;
}

// Available Python modules and their methods
export const PYTHON_MODULES = {
  ai_engine: ['generate', 'complete', 'analyze', 'embeddings'],
  code_validator: ['validate', 'lint', 'format', 'check_types'],
  agent: ['plan', 'decompose', 'execute_step', 'evaluate'],
  marketplace: ['list_plugins', 'install_plugin', 'validate_manifest'],
  optimizer: ['optimize_code', 'analyze_performance', 'suggest_improvements'],
  indexer: ['index_project', 'search', 'reindex'],
  safety: ['check_output', 'validate_action', 'scan_secrets'],
} as const;

export type PythonModule = keyof typeof PYTHON_MODULES;

// ---------------------------------------------------------------------------
// Python Bridge
// ---------------------------------------------------------------------------

export class PythonBridge {
  private config: PythonBridgeConfig;
  private cache = new Map<string, CacheEntry>();
  private activeProcesses = 0;
  private invocationCount = 0;
  private errorCount = 0;

  constructor(config?: Partial<PythonBridgeConfig>) {
    this.config = {
      pythonPath: config?.pythonPath ?? (process.platform === 'win32' ? 'python' : 'python3'),
      platformDir: config?.platformDir ?? resolve(process.cwd(), 'platform'),
      timeoutMs: config?.timeoutMs ?? 30_000,
      maxConcurrency: config?.maxConcurrency ?? 4,
      enableCache: config?.enableCache ?? true,
      cacheTtlMs: config?.cacheTtlMs ?? 300_000,
    };
  }

  /**
   * Invoke a Python module method with the given arguments.
   */
  async invoke(
    module: PythonModule,
    method: string,
    args?: Record<string, unknown>,
  ): Promise<PythonInvocationResult> {
    const startMs = Date.now();
    this.invocationCount++;

    // Check cache
    const cacheKey = this.buildCacheKey(module, method, args);
    if (this.config.enableCache) {
      const cached = this.cache.get(cacheKey);
      if (cached && Date.now() < cached.expiresAt) {
        return { ...cached.result, fromCache: true };
      }
    }

    // Check concurrency limit
    if (this.activeProcesses >= this.config.maxConcurrency) {
      return {
        success: false,
        error: `Concurrency limit reached (${this.config.maxConcurrency})`,
        durationMs: Date.now() - startMs,
        fromCache: false,
      };
    }

    this.activeProcesses++;

    try {
      const result = await this.spawnPython(module, method, args);
      const durationMs = Date.now() - startMs;

      const response: PythonInvocationResult = {
        success: true,
        data: result,
        durationMs,
        fromCache: false,
      };

      // Cache successful results
      if (this.config.enableCache) {
        this.cache.set(cacheKey, {
          result: response,
          expiresAt: Date.now() + this.config.cacheTtlMs,
        });
      }

      log.info('Python invocation succeeded', { module, method, durationMs });
      return response;
    } catch (err) {
      this.errorCount++;
      const durationMs = Date.now() - startMs;
      const error = err instanceof Error ? err.message : String(err);
      log.error('Python invocation failed', { module, method, error, durationMs });

      return { success: false, error, durationMs, fromCache: false };
    } finally {
      this.activeProcesses--;
    }
  }

  /**
   * Check if Python is available.
   */
  async isAvailable(): Promise<boolean> {
    try {
      const result = await this.spawnRaw([this.config.pythonPath, '--version']);
      return result.exitCode === 0;
    } catch {
      return false;
    }
  }

  /**
   * Get bridge statistics.
   */
  getStats(): {
    invocations: number;
    errors: number;
    activeProcesses: number;
    cacheSize: number;
    errorRate: number;
  } {
    return {
      invocations: this.invocationCount,
      errors: this.errorCount,
      activeProcesses: this.activeProcesses,
      cacheSize: this.cache.size,
      errorRate: this.invocationCount > 0 ? this.errorCount / this.invocationCount : 0,
    };
  }

  /**
   * Clear the result cache.
   */
  clearCache(): void {
    this.cache.clear();
  }

  // -----------------------------------------------------------------------
  // Internal
  // -----------------------------------------------------------------------

  private async spawnPython(
    module: PythonModule,
    method: string,
    args?: Record<string, unknown>,
  ): Promise<unknown> {
    const modulePath = join(this.config.platformDir, `${module}.py`);
    const payload = JSON.stringify({ method, args: args ?? {} });

    // Python script wrapper that imports the module and calls the method
    const script = `
import sys, json
sys.path.insert(0, '${this.config.platformDir.replace(/\\/g, '/')}')
try:
    import ${module}
    payload = json.loads(sys.stdin.read())
    method_name = payload['method']
    method_args = payload.get('args', {})
    func = getattr(${module}, method_name, None)
    if func is None:
        print(json.dumps({'error': f'Method {method_name} not found in ${module}'}))
        sys.exit(1)
    result = func(**method_args) if isinstance(method_args, dict) else func(method_args)
    print(json.dumps({'result': result}))
except Exception as e:
    print(json.dumps({'error': str(e)}))
    sys.exit(1)
`.trim();

    const result = await this.spawnRaw(
      [this.config.pythonPath, '-c', script],
      payload,
    );

    if (result.exitCode !== 0) {
      throw new Error(result.stderr || `Python process exited with code ${result.exitCode}`);
    }

    try {
      const parsed = JSON.parse(result.stdout);
      if (parsed.error) throw new Error(parsed.error);
      return parsed.result;
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new Error(`Invalid JSON from Python: ${result.stdout.slice(0, 200)}`);
      }
      throw err;
    }
  }

  private spawnRaw(
    command: string[],
    stdin?: string,
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const [cmd, ...args] = command;
      const proc = spawn(cmd!, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: this.config.timeoutMs,
      });

      let stdout = '';
      let stderr = '';

      proc.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString(); });
      proc.stderr?.on('data', (chunk: Buffer) => { stderr += chunk.toString(); });

      proc.on('close', (code) => {
        resolve({ exitCode: code ?? 1, stdout: stdout.trim(), stderr: stderr.trim() });
      });

      proc.on('error', (err) => {
        reject(err);
      });

      if (stdin) {
        proc.stdin?.write(stdin);
        proc.stdin?.end();
      }
    });
  }

  private buildCacheKey(module: string, method: string, args?: Record<string, unknown>): string {
    return `${module}:${method}:${JSON.stringify(args ?? {})}`;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: PythonBridge | null = null;

export function getPythonBridge(config?: Partial<PythonBridgeConfig>): PythonBridge {
  if (!_instance) {
    _instance = new PythonBridge(config);
  }
  return _instance;
}

export function resetPythonBridge(): void {
  _instance = null;
}
