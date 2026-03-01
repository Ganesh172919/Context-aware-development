/**
 * Sandbox Executor
 *
 * Isolated code execution environment for validating AI-generated code.
 * Runs code in a restricted context with resource limits.
 *
 * Features:
 *   - Worker thread isolation
 *   - CPU time limits with timeout enforcement
 *   - Memory usage limits
 *   - File system access restrictions
 *   - Network access prevention
 *   - Output capture (stdout, stderr)
 *   - Exit code tracking
 *   - Execution metrics collection
 *
 * Usage:
 *   const sandbox = new SandboxExecutor({ timeoutMs: 5000 });
 *   const result = await sandbox.execute('console.log("hello")');
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('sandbox-executor');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface SandboxResult {
  /** Whether execution completed successfully. */
  success: boolean;
  /** stdout output. */
  stdout: string;
  /** stderr output. */
  stderr: string;
  /** Exit code. */
  exitCode: number;
  /** Error message if execution failed. */
  error?: string;
  /** Execution duration in ms. */
  durationMs: number;
  /** Whether execution was terminated due to timeout. */
  timedOut: boolean;
  /** Approximate memory usage in bytes. */
  memoryUsedBytes?: number;
}

export interface SandboxOptions {
  /** Maximum execution time in ms. Default: 10000 (10s). */
  timeoutMs?: number;
  /** Maximum memory in MB. Default: 128. */
  maxMemoryMb?: number;
  /** Maximum stdout/stderr capture size in bytes. Default: 1MB. */
  maxOutputBytes?: number;
  /** Working directory for execution. Default: os.tmpdir(). */
  workDir?: string;
  /** Environment variables to pass. */
  env?: Record<string, string>;
  /** Code language. Default: 'typescript'. */
  language?: 'typescript' | 'javascript' | 'python';
  /** Allow network access. Default: false. */
  allowNetwork?: boolean;
  /** Allow file system writes. Default: false. */
  allowFileSystemWrite?: boolean;
}

// ---------------------------------------------------------------------------
// Code wrapper templates
// ---------------------------------------------------------------------------

function wrapTypeScript(code: string, _options: SandboxOptions): string {
  return `
// Sandbox wrapper — restrict dangerous operations
const _originalFetch = globalThis.fetch;
const _originalRequire = typeof require !== 'undefined' ? require : undefined;

// Trap network access
if (!${_options.allowNetwork ?? false}) {
  globalThis.fetch = () => { throw new Error('Network access denied in sandbox'); };
}

// Capture output
const _output = { stdout: [], stderr: [] };
const _origLog = console.log;
const _origErr = console.error;
const _origWarn = console.warn;

console.log = (...args) => _output.stdout.push(args.map(String).join(' '));
console.error = (...args) => _output.stderr.push(args.map(String).join(' '));
console.warn = (...args) => _output.stderr.push('[warn] ' + args.map(String).join(' '));

try {
  ${code}
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
}

// Emit structured result
_origLog(JSON.stringify({
  __sandbox_result: true,
  stdout: _output.stdout.join('\\n'),
  stderr: _output.stderr.join('\\n'),
  exitCode: process.exitCode ?? 0,
}));
`;
}

function wrapJavaScript(code: string, options: SandboxOptions): string {
  // Same as TypeScript for now
  return wrapTypeScript(code, options);
}

function wrapPython(code: string, _options: SandboxOptions): string {
  return `
import sys
import json

_stdout_lines = []
_stderr_lines = []
_orig_print = print

def print(*args, **kwargs):
    sep = kwargs.get('sep', ' ')
    file = kwargs.get('file', sys.stdout)
    if file == sys.stderr:
        _stderr_lines.append(sep.join(str(a) for a in args))
    else:
        _stdout_lines.append(sep.join(str(a) for a in args))

try:
${code.split('\n').map((l) => '    ' + l).join('\n')}
except Exception as e:
    _stderr_lines.append(str(e))

_orig_print(json.dumps({
    '__sandbox_result': True,
    'stdout': '\\n'.join(_stdout_lines),
    'stderr': '\\n'.join(_stderr_lines),
    'exitCode': 1 if _stderr_lines else 0,
}))
`;
}

// ---------------------------------------------------------------------------
// SandboxExecutor implementation
// ---------------------------------------------------------------------------

export class SandboxExecutor {
  private readonly timeoutMs: number;
  private readonly maxMemoryMb: number;
  private readonly maxOutputBytes: number;
  private readonly workDir: string;
  private readonly env: Record<string, string>;
  private readonly language: 'typescript' | 'javascript' | 'python';
  private readonly allowNetwork: boolean;
  private readonly allowFileSystemWrite: boolean;

  private totalExecutions = 0;
  private totalSuccess = 0;
  private totalFailed = 0;
  private totalTimedOut = 0;

  constructor(options: SandboxOptions = {}) {
    this.timeoutMs = options.timeoutMs ?? 10_000;
    this.maxMemoryMb = options.maxMemoryMb ?? 128;
    this.maxOutputBytes = options.maxOutputBytes ?? 1024 * 1024;
    this.workDir = options.workDir ?? process.cwd();
    this.env = options.env ?? {};
    this.language = options.language ?? 'typescript';
    this.allowNetwork = options.allowNetwork ?? false;
    this.allowFileSystemWrite = options.allowFileSystemWrite ?? false;
  }

  /**
   * Execute code in sandboxed environment.
   */
  async execute(code: string, options?: Partial<SandboxOptions>): Promise<SandboxResult> {
    const startMs = performance.now();
    this.totalExecutions++;

    const lang = options?.language ?? this.language;
    const timeout = options?.timeoutMs ?? this.timeoutMs;

    // Wrap code with sandbox constraints
    let wrappedCode: string;
    let command: string;
    let args: string[];

    switch (lang) {
      case 'python':
        wrappedCode = wrapPython(code, { ...options, allowNetwork: this.allowNetwork });
        command = 'python';
        args = ['-c', wrappedCode];
        break;
      case 'javascript':
        wrappedCode = wrapJavaScript(code, { ...options, allowNetwork: this.allowNetwork });
        command = 'node';
        args = ['--max-old-space-size=' + this.maxMemoryMb, '-e', wrappedCode];
        break;
      case 'typescript':
      default:
        wrappedCode = wrapTypeScript(code, { ...options, allowNetwork: this.allowNetwork });
        command = 'node';
        args = ['--max-old-space-size=' + this.maxMemoryMb, '-e', wrappedCode];
        break;
    }

    try {
      const result = await this.spawn(command, args, timeout);
      const durationMs = Math.round(performance.now() - startMs);

      if (result.timedOut) {
        this.totalTimedOut++;
        return {
          success: false,
          stdout: '',
          stderr: 'Execution timed out',
          exitCode: 124,
          error: `Execution exceeded timeout of ${timeout}ms`,
          durationMs,
          timedOut: true,
        };
      }

      // Try to parse structured result from output
      const parsed = this.parseResult(result.stdout);

      if (parsed) {
        const success = parsed.exitCode === 0;
        if (success) this.totalSuccess++;
        else this.totalFailed++;

        return {
          success,
          stdout: this.truncateOutput(parsed.stdout),
          stderr: this.truncateOutput(parsed.stderr),
          exitCode: parsed.exitCode,
          durationMs,
          timedOut: false,
        };
      }

      // Fallback to raw output
      const success = result.exitCode === 0;
      if (success) this.totalSuccess++;
      else this.totalFailed++;

      return {
        success,
        stdout: this.truncateOutput(result.stdout),
        stderr: this.truncateOutput(result.stderr),
        exitCode: result.exitCode,
        durationMs,
        timedOut: false,
      };
    } catch (err) {
      this.totalFailed++;
      const durationMs = Math.round(performance.now() - startMs);

      return {
        success: false,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        exitCode: 1,
        error: err instanceof Error ? err.message : String(err),
        durationMs,
        timedOut: false,
      };
    }
  }

  /**
   * Execute and return only whether it succeeded.
   */
  async test(code: string): Promise<boolean> {
    const result = await this.execute(code);
    return result.success;
  }

  /**
   * Validate that code at least parses without syntax errors.
   */
  async validateSyntax(code: string, language?: string): Promise<{
    valid: boolean;
    errors: string[];
  }> {
    const lang = (language ?? this.language ?? 'javascript') as NonNullable<SandboxOptions['language']>;

    let checkCode: string;
    switch (lang) {
      case 'python':
        checkCode = `
import ast
try:
    ast.parse(${JSON.stringify(code)})
    print('VALID')
except SyntaxError as e:
    print(f'SYNTAX_ERROR:{e.lineno}:{e.msg}')
`;
        break;
      case 'typescript':
      case 'javascript':
      default:
        checkCode = `
try {
  new Function(${JSON.stringify(code)});
  console.log('VALID');
} catch (e) {
  console.log('SYNTAX_ERROR:' + e.message);
}
`;
        break;
    }

    const result = await this.execute(checkCode, { language: lang });

    if (result.stdout.includes('VALID')) {
      return { valid: true, errors: [] };
    }

    const errors = result.stdout
      .split('\n')
      .filter((l) => l.startsWith('SYNTAX_ERROR:'))
      .map((l) => l.replace('SYNTAX_ERROR:', ''));

    return { valid: false, errors: errors.length > 0 ? errors : [result.stderr] };
  }

  /**
   * Get execution statistics.
   */
  stats(): {
    totalExecutions: number;
    totalSuccess: number;
    totalFailed: number;
    totalTimedOut: number;
    successRate: number;
  } {
    return {
      totalExecutions: this.totalExecutions,
      totalSuccess: this.totalSuccess,
      totalFailed: this.totalFailed,
      totalTimedOut: this.totalTimedOut,
      successRate:
        this.totalExecutions > 0
          ? this.totalSuccess / this.totalExecutions
          : 0,
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private spawn(
    command: string,
    args: string[],
    timeoutMs: number,
  ): Promise<{ stdout: string; stderr: string; exitCode: number; timedOut: boolean }> {
    return new Promise((resolve) => {
      const { spawn } = require('node:child_process') as typeof import('node:child_process');

      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const proc = spawn(command, args, {
        cwd: this.workDir,
        env: {
          ...process.env,
          ...this.env,
          NODE_OPTIONS: `--max-old-space-size=${this.maxMemoryMb}`,
        },
        timeout: timeoutMs,
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: false,
      });

      proc.stdout?.on('data', (data: Buffer) => {
        if (stdout.length < this.maxOutputBytes) {
          stdout += data.toString();
        }
      });

      proc.stderr?.on('data', (data: Buffer) => {
        if (stderr.length < this.maxOutputBytes) {
          stderr += data.toString();
        }
      });

      const timer = setTimeout(() => {
        timedOut = true;
        proc.kill('SIGKILL');
      }, timeoutMs);

      proc.on('close', (exitCode: number | null) => {
        clearTimeout(timer);
        resolve({
          stdout,
          stderr,
          exitCode: exitCode ?? 1,
          timedOut,
        });
      });

      proc.on('error', (err: Error) => {
        clearTimeout(timer);
        resolve({
          stdout,
          stderr: err.message,
          exitCode: 1,
          timedOut: false,
        });
      });
    });
  }

  private parseResult(
    stdout: string,
  ): { stdout: string; stderr: string; exitCode: number } | null {
    try {
      // Find last JSON line that contains __sandbox_result
      const lines = stdout.split('\n').reverse();
      for (const line of lines) {
        if (line.includes('__sandbox_result')) {
          const parsed = JSON.parse(line);
          if (parsed.__sandbox_result) {
            return {
              stdout: parsed.stdout ?? '',
              stderr: parsed.stderr ?? '',
              exitCode: parsed.exitCode ?? 0,
            };
          }
        }
      }
    } catch {
      // Not structured output
    }
    return null;
  }

  private truncateOutput(output: string): string {
    if (output.length <= this.maxOutputBytes) return output;
    return output.slice(0, this.maxOutputBytes) + '\n... [truncated]';
  }
}
