/**
 * Structured Logger
 *
 * JSON-structured logging with:
 *  - Log levels (trace → fatal)
 *  - Automatic timestamps (ISO 8601)
 *  - Correlation IDs for request tracing
 *  - Context enrichment (module, operation)
 *  - Secret redaction
 *  - Pretty-print mode for development
 *  - Child loggers with inherited context
 *
 * Output is to stdout (JSON) for cloud-native container aggregation.
 */
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import type { LogLevel } from '../config/configSchema.js';

// ---------------------------------------------------------------------------
// Level ordering
// ---------------------------------------------------------------------------

const LEVEL_VALUES: Record<LogLevel, number> = {
  trace: 10,
  debug: 20,
  info: 30,
  warn: 40,
  error: 50,
  fatal: 60,
  silent: 100,
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  levelValue: number;
  message: string;
  module?: string;
  operation?: string;
  correlationId?: string;
  durationMs?: number;
  error?: {
    name: string;
    message: string;
    code?: string;
    stack?: string;
  };
  data?: Record<string, unknown>;
}

export interface LoggerOptions {
  level?: LogLevel;
  format?: 'json' | 'pretty';
  module?: string;
  correlationId?: string;
  redactPatterns?: RegExp[];
  write?: (entry: LogEntry) => void;
}

// ---------------------------------------------------------------------------
// Default secret redaction patterns
// ---------------------------------------------------------------------------

const DEFAULT_REDACT_PATTERNS: RegExp[] = [
  /(?:api[_-]?key|apikey|secret|password|token|authorization|bearer|credential)["\s:=]+["']?[\w\-./+=]{8,}/gi,
  /sk-[a-zA-Z0-9]{20,}/g,
  /ghp_[a-zA-Z0-9]{36}/g,
  /xox[bpors]-[a-zA-Z0-9-]+/g,
];

function redactSecrets(text: string, patterns: RegExp[]): string {
  let result = text;
  for (const pattern of patterns) {
    // Reset lastIndex for global patterns
    pattern.lastIndex = 0;
    result = result.replace(pattern, (match) => {
      const prefix = match.slice(0, Math.min(4, match.length));
      return `${prefix}${'*'.repeat(Math.max(0, match.length - 4))}`;
    });
  }
  return result;
}

// ---------------------------------------------------------------------------
// Pretty formatter
// ---------------------------------------------------------------------------

const LEVEL_COLORS: Record<LogLevel, string> = {
  trace: '\x1b[90m',   // gray
  debug: '\x1b[36m',   // cyan
  info: '\x1b[32m',    // green
  warn: '\x1b[33m',    // yellow
  error: '\x1b[31m',   // red
  fatal: '\x1b[35m',   // magenta
  silent: '',
};
const RESET = '\x1b[0m';

function formatPretty(entry: LogEntry): string {
  const color = LEVEL_COLORS[entry.level] || '';
  const time = entry.timestamp.slice(11, 23); // HH:MM:SS.mmm
  const level = entry.level.toUpperCase().padEnd(5);
  const mod = entry.module ? ` [${entry.module}]` : '';
  const corr = entry.correlationId ? ` (${entry.correlationId.slice(0, 8)})` : '';
  const dur = entry.durationMs !== undefined ? ` ${entry.durationMs}ms` : '';

  let line = `${color}${time} ${level}${RESET}${mod}${corr} ${entry.message}${dur}`;

  if (entry.error) {
    line += `\n  Error: ${entry.error.name}: ${entry.error.message}`;
    if (entry.error.code) line += ` [${entry.error.code}]`;
    if (entry.error.stack) {
      const stackLines = entry.error.stack.split('\n').slice(1, 5);
      line += '\n' + stackLines.map((l) => `  ${l.trim()}`).join('\n');
    }
  }

  if (entry.data && Object.keys(entry.data).length > 0) {
    line += `\n  ${JSON.stringify(entry.data)}`;
  }

  return line;
}

function formatJson(entry: LogEntry): string {
  return JSON.stringify(entry);
}

// ---------------------------------------------------------------------------
// Logger class
// ---------------------------------------------------------------------------

export class Logger {
  private readonly levelName: LogLevel;
  private readonly minLevel: number;
  private readonly format: 'json' | 'pretty';
  private readonly module: string | undefined;
  private readonly correlationId: string | undefined;
  private readonly redactPatterns: RegExp[];
  private readonly writeFn: (entry: LogEntry) => void;

  constructor(options: LoggerOptions = {}) {
    this.levelName = options.level ?? 'info';
    this.minLevel = LEVEL_VALUES[this.levelName];
    this.format = options.format ?? 'json';
    this.module = options.module;
    this.correlationId = options.correlationId;
    this.redactPatterns = options.redactPatterns ?? DEFAULT_REDACT_PATTERNS;
    this.writeFn =
      options.write ??
      ((entry: LogEntry) => {
        const text =
          this.format === 'pretty' ? formatPretty(entry) : formatJson(entry);
        // When emitting machine-readable JSON errors, keep stderr clean so callers can JSON.parse it reliably.
        if (process.env.CAD_ERROR_FORMAT === 'json') return;
        const forceStderr =
          process.env.CAD_LOG_STDERR === '1' || process.argv.includes('--json');
        const stream = forceStderr
          ? process.stderr
          : (LEVEL_VALUES[entry.level] >= LEVEL_VALUES.error ? process.stderr : process.stdout);
        stream.write(text + '\n');
      });
  }

  /**
   * Create a child logger that inherits parent config and adds context.
   */
  child(overrides: Partial<LoggerOptions>): Logger {
    const options: LoggerOptions = {
      level: overrides.level ?? this.levelName,
      format: overrides.format ?? this.format,
      redactPatterns: overrides.redactPatterns ?? this.redactPatterns,
      write: overrides.write ?? this.writeFn,
    };

    const moduleName = overrides.module ?? this.module;
    if (moduleName !== undefined) options.module = moduleName;

    const correlationId = overrides.correlationId ?? this.correlationId;
    if (correlationId !== undefined) options.correlationId = correlationId;

    return new Logger(options);
  }

  /**
   * Create a child logger with a fresh correlation ID.
   */
  withCorrelation(id?: string): Logger {
    return this.child({ correlationId: id ?? randomUUID() });
  }

  /**
   * Check if a given level would be logged.
   */
  isLevelEnabled(level: LogLevel): boolean {
    return LEVEL_VALUES[level] >= this.minLevel;
  }

  // -------------------------------------------------------------------------
  // Core log method
  // -------------------------------------------------------------------------

  private log(
    level: LogLevel,
    message: string,
    extra?: {
      operation?: string;
      durationMs?: number;
      error?: Error;
      data?: Record<string, unknown>;
    },
  ): void {
    if (LEVEL_VALUES[level] < this.minLevel) return;

    let msg = message;
    if (this.redactPatterns.length > 0) {
      msg = redactSecrets(msg, this.redactPatterns);
    }

    const entry: LogEntry = {
      timestamp: new Date().toISOString(),
      level,
      levelValue: LEVEL_VALUES[level],
      message: msg,
    };

    if (this.module) entry.module = this.module;
    if (extra?.operation) entry.operation = extra.operation;
    if (this.correlationId) entry.correlationId = this.correlationId;
    if (extra?.durationMs !== undefined) entry.durationMs = extra.durationMs;

    if (extra?.error) {
      const errorInfo: { name: string; message: string; code?: string; stack?: string } = {
        name: extra.error.name,
        message: extra.error.message,
      };
      const code = (extra.error as NodeJS.ErrnoException).code;
      if (typeof code === 'string') errorInfo.code = code;
      if (extra.error.stack !== undefined) errorInfo.stack = extra.error.stack;

      entry.error = {
        ...errorInfo,
      };
    }

    if (extra?.data) {
      entry.data = extra.data;
    }

    this.writeFn(entry);
  }

  // -------------------------------------------------------------------------
  // Level-specific methods
  // -------------------------------------------------------------------------

  trace(message: string, data?: Record<string, unknown>): void {
    this.log('trace', message, data !== undefined ? { data } : undefined);
  }

  debug(message: string, data?: Record<string, unknown>): void {
    this.log('debug', message, data !== undefined ? { data } : undefined);
  }

  info(message: string, data?: Record<string, unknown>): void {
    this.log('info', message, data !== undefined ? { data } : undefined);
  }

  warn(message: string, data?: Record<string, unknown>): void {
    this.log('warn', message, data !== undefined ? { data } : undefined);
  }

  error(message: string, error?: Error, data?: Record<string, unknown>): void;
  error(message: string, data?: Record<string, unknown>): void;
  error(
    message: string,
    arg2?: Error | Record<string, unknown>,
    arg3?: Record<string, unknown>,
  ): void {
    if (arg2 instanceof Error) {
      const extra: { error?: Error; data?: Record<string, unknown> } = { error: arg2 };
      if (arg3 !== undefined) extra.data = arg3;
      this.log('error', message, extra);
      return;
    }
    if (arg2 !== undefined) {
      this.log('error', message, { data: arg2 });
      return;
    }
    this.log('error', message);
  }

  fatal(message: string, error?: Error, data?: Record<string, unknown>): void;
  fatal(message: string, data?: Record<string, unknown>): void;
  fatal(
    message: string,
    arg2?: Error | Record<string, unknown>,
    arg3?: Record<string, unknown>,
  ): void {
    if (arg2 instanceof Error) {
      const extra: { error?: Error; data?: Record<string, unknown> } = { error: arg2 };
      if (arg3 !== undefined) extra.data = arg3;
      this.log('fatal', message, extra);
      return;
    }
    if (arg2 !== undefined) {
      this.log('fatal', message, { data: arg2 });
      return;
    }
    this.log('fatal', message);
  }

  // -------------------------------------------------------------------------
  // Utility methods
  // -------------------------------------------------------------------------

  /**
   * Time an async operation and log its duration.
   */
  async time<T>(
    operation: string,
    fn: () => Promise<T>,
    level: LogLevel = 'info',
  ): Promise<T> {
    const start = performance.now();
    try {
      const result = await fn();
      const durationMs = Math.round(performance.now() - start);
      this.log(level, `${operation} completed`, { operation, durationMs });
      return result;
    } catch (err) {
      const durationMs = Math.round(performance.now() - start);
      this.log('error', `${operation} failed`, {
        operation,
        durationMs,
        error: err instanceof Error ? err : new Error(String(err)),
      });
      throw err;
    }
  }

  /**
   * Log at info level with structured data.
   */
  event(name: string, data: Record<string, unknown>): void {
    this.log('info', name, { operation: name, data });
  }
}

// ---------------------------------------------------------------------------
// Singleton / factory
// ---------------------------------------------------------------------------

let _rootLogger: Logger | null = null;

/**
 * Get or create the root logger.
 */
export function getRootLogger(options?: LoggerOptions): Logger {
  if (!_rootLogger) {
    const logLevel = (process.env.CAD_LOG_LEVEL as LogLevel) ?? 'info';
    const logFormat = process.env.CAD_LOG_FORMAT === 'pretty' ? 'pretty' : 'json';
    _rootLogger = new Logger({
      level: logLevel,
      format: logFormat,
      ...options,
    });
  }
  return _rootLogger;
}

/**
 * Create a module-scoped logger.
 */
export function createLogger(module: string, options?: Partial<LoggerOptions>): Logger {
  return getRootLogger().child({ module, ...options });
}

/**
 * Reset the root logger (for tests).
 */
export function resetLogger(): void {
  _rootLogger = null;
}
