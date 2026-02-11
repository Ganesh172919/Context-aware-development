/**
 * Tests for CLI error envelope formatting.
 */
import process from 'node:process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliError, toCliError, writeCliError } from '../src/cli/errorEnvelope.js';

function captureStderr(run: () => void): string {
  const chunks: string[] = [];
  const spy = vi.spyOn(process.stderr, 'write').mockImplementation((chunk: unknown) => {
    chunks.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString());
    return true;
  });
  try {
    run();
    return chunks.join('');
  } finally {
    spy.mockRestore();
  }
}

describe('cli error envelope', () => {
  afterEach(() => {
    delete process.env.CAD_ERROR_FORMAT;
  });

  it('maps errors to deterministic codes', () => {
    expect(toCliError(new Error('resource not found')).code).toBe('CAD_NOT_FOUND');
    expect(toCliError(new Error('Invalid --mode value')).code).toBe('CAD_INVALID_INPUT');
    expect(toCliError(new Error('Expected positive integer')).code).toBe('CAD_INVALID_INPUT');
    expect(toCliError(new Error('EPERM: cannot open file')).code).toBe('CAD_IO_ERROR');
    expect(toCliError(new Error('Runtime failure')).code).toBe('CAD_UNEXPECTED');

    const cliErr = new CliError('CAD_INVALID_ARGUMENT', 'Bad flag');
    expect(toCliError(cliErr)).toBe(cliErr);
    expect(toCliError('string failure', 'CAD_INVALID_ARGUMENT').code).toBe('CAD_INVALID_ARGUMENT');
  });

  it('writes JSON envelope when json is enabled explicitly or through env', () => {
    const explicit = captureStderr(() => {
      writeCliError(new CliError('CAD_INVALID_INPUT', 'Invalid --suite', { hint: 'Use --help' }), {
        json: true
      });
    });
    const explicitParsed = JSON.parse(explicit) as {
      ok: false;
      error: { code: string; message: string; hint?: string };
    };
    expect(explicitParsed.ok).toBe(false);
    expect(explicitParsed.error.code).toBe('CAD_INVALID_INPUT');
    expect(explicitParsed.error.hint).toBe('Use --help');

    process.env.CAD_ERROR_FORMAT = 'json';
    const viaEnv = captureStderr(() => {
      writeCliError(new CliError('CAD_IO_ERROR', 'EACCES: denied'));
    });
    const envParsed = JSON.parse(viaEnv) as {
      ok: false;
      error: { code: string; message: string };
    };
    expect(envParsed.error.code).toBe('CAD_IO_ERROR');
    expect(envParsed.error.message).toContain('EACCES');
  });

  it('writes text envelope and optional stack in non-json mode', () => {
    const err = new CliError('CAD_UNEXPECTED', 'Unexpected crash', {
      hint: 'Set CAD_DEBUG=1 for stack'
    });
    err.stack = 'CliError: Unexpected crash\nat test';

    const output = captureStderr(() => {
      writeCliError(err, { includeStack: true, json: false });
    });

    expect(output).toContain('[CAD_ERR:CAD_UNEXPECTED] Unexpected crash');
    expect(output).toContain('Hint: Set CAD_DEBUG=1 for stack');
    expect(output).toContain('CliError: Unexpected crash');
  });
});
