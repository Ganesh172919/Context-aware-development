/**
 * CLI error envelope (human + machine-friendly).
 *
 * ContextOS commands are used by both:
 * - humans (reading stderr), and
 * - tooling (e.g. the VS Code extension) that needs structured errors.
 *
 * This module provides:
 * - a typed `CliError` class with a stable error `code`,
 * - `toCliError()` to normalize unknown throwables, and
 * - `writeCliError()` to emit either a human line or a JSON envelope.
 *
 * Practical usage:
 * - Set `CAD_ERROR_FORMAT=json` (or pass `--json` where supported) so callers can
 *   reliably parse failures.
 *
 * Edge case:
 * - `toCliError()` is heuristic when classifying plain `Error` messages; when an
 *   error code matters, throw `new CliError(...)` directly.
 */
import process from 'node:process';

export type CliErrorCode =
  | 'CAD_UNEXPECTED'
  | 'CAD_INVALID_ARGUMENT'
  | 'CAD_INVALID_INPUT'
  | 'CAD_NOT_FOUND'
  | 'CAD_VALIDATION_FAILED'
  | 'CAD_IO_ERROR';

export class CliError extends Error {
  readonly code: CliErrorCode;
  readonly hint?: string;

  constructor(code: CliErrorCode, message: string, options?: { hint?: string }) {
    super(message);
    this.name = 'CliError';
    this.code = code;
    if (options?.hint !== undefined) {
      this.hint = options.hint;
    }
  }
}

export function toCliError(error: unknown, fallback: CliErrorCode = 'CAD_UNEXPECTED'): CliError {
  if (error instanceof CliError) return error;
  if (error instanceof Error) {
    const lower = error.message.toLowerCase();
    if (lower.includes('not found')) {
      return new CliError('CAD_NOT_FOUND', error.message);
    }
    if (lower.includes('invalid') || lower.includes('expected')) {
      return new CliError('CAD_INVALID_INPUT', error.message);
    }
    if (lower.includes('enoent') || lower.includes('eacces') || lower.includes('eperm')) {
      return new CliError('CAD_IO_ERROR', error.message);
    }
    return new CliError(fallback, error.message);
  }
  return new CliError(fallback, String(error));
}

export function writeCliError(
  error: CliError,
  options?: { json?: boolean; includeStack?: boolean }
): void {
  const json = options?.json ?? process.env.CAD_ERROR_FORMAT === 'json';
  if (json) {
    process.stderr.write(
      `${JSON.stringify(
        {
          ok: false,
          error: {
            code: error.code,
            message: error.message,
            ...(error.hint ? { hint: error.hint } : {})
          }
        },
        null,
        2
      )}\n`
    );
    return;
  }

  process.stderr.write(`[CAD_ERR:${error.code}] ${error.message}\n`);
  if (error.hint) {
    process.stderr.write(`Hint: ${error.hint}\n`);
  }
  if (options?.includeStack && error.stack) {
    process.stderr.write(`${error.stack}\n`);
  }
}
