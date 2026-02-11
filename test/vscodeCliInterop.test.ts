/**
 * Tests for VS Code extension CLI argument builders.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  REQUIRED_VSCODE_COMMAND_IDS,
  buildPerfBenchArgs,
  buildProfiledContextPackageArgs,
  buildRetrievalEvalArgs,
  buildRetrievalRegressionArgs,
  buildRetrievalTuneArgs,
  formatCadFailureMessage,
  parseCadErrorEnvelope
} from '../context-ide/vscode/src/cliInterop.js';

describe('VS Code CLI interop helpers', () => {
  it('builds exact args for profile-aware context package', () => {
    const args = buildProfiledContextPackageArgs({
      task: 'Add retrieval checks',
      packageProfile: 'default',
      profileFile: 'docs/eval/profiles/retrieval-profiles.yml',
      format: 'summary'
    });
    expect(args).toEqual([
      'ctx',
      'package',
      '--task',
      'Add retrieval checks',
      '--profile',
      'default',
      '--profile-file',
      'docs/eval/profiles/retrieval-profiles.yml',
      '--format',
      'summary'
    ]);
  });

  it('builds exact args for retrieval eval, tune, perf bench, and regression compare', () => {
    expect(
      buildRetrievalEvalArgs({
        packageProfile: 'default',
        semsearchProfile: 'default',
        profileFile: 'docs/eval/profiles/retrieval-profiles.yml'
      })
    ).toEqual([
      'ctx',
      'eval',
      '--suite',
      'docs/eval/suites/retrieval-core.yml',
      '--mode',
      'both',
      '--top-k',
      '10',
      '--package-profile',
      'default',
      '--semsearch-profile',
      'default',
      '--profile-file',
      'docs/eval/profiles/retrieval-profiles.yml',
      '--json',
      '--out',
      'docs/eval/latest/retrieval-report.profiled.json'
    ]);

    expect(
      buildRetrievalTuneArgs({
        profileFile: 'docs/eval/profiles/retrieval-profiles.yml'
      })
    ).toEqual([
      'ctx',
      'tune',
      '--suite',
      'docs/eval/suites/retrieval-core.yml',
      '--mode',
      'both',
      '--top-k',
      '10',
      '--profile-file',
      'docs/eval/profiles/retrieval-profiles.yml',
      '--json',
      '--out',
      'docs/eval/latest/retrieval-tune.json'
    ]);

    expect(buildPerfBenchArgs()).toEqual([
      'perf',
      'bench',
      '--iterations',
      '15',
      '--warmup',
      '5',
      '--assert-p95',
      '300',
      '--json',
      '--out',
      'docs/eval/latest/perf-bench.json'
    ]);

    expect(buildRetrievalRegressionArgs()).toEqual([
      'scripts/check-retrieval-regression.mjs',
      '--baseline',
      'docs/eval/baselines/retrieval-baseline.json',
      '--report',
      'docs/eval/latest/retrieval-report.json',
      '--max-drop',
      '0.03'
    ]);
  });

  it('parses structured error envelopes and falls back for plain stderr', () => {
    const stderr = JSON.stringify({
      ok: false,
      error: {
        code: 'CAD_INVALID_INPUT',
        message: 'Invalid --suite',
        hint: 'Pass a valid YAML suite path'
      }
    });

    const parsed = parseCadErrorEnvelope(stderr);
    expect(parsed?.ok).toBe(false);
    expect(parsed?.error.code).toBe('CAD_INVALID_INPUT');
    expect(
      formatCadFailureMessage('ContextOS: retrieval eval failed', {
        stdout: '',
        stderr,
        exitCode: 1
      })
    ).toBe('ContextOS: retrieval eval failed: Invalid --suite (Pass a valid YAML suite path)');

    expect(
      formatCadFailureMessage('ContextOS: retrieval eval failed', {
        stdout: '',
        stderr: 'plain stderr line\nextra details',
        exitCode: 1
      })
    ).toBe('ContextOS: retrieval eval failed: plain stderr line');

    expect(
      formatCadFailureMessage('ContextOS: retrieval eval failed', {
        stdout: 'stdout fallback\nmore output',
        stderr: '',
        exitCode: 1
      })
    ).toBe('ContextOS: retrieval eval failed: stdout fallback');

    expect(
      formatCadFailureMessage('ContextOS: retrieval eval failed', {
        stdout: '',
        stderr: '',
        exitCode: 1
      })
    ).toBe('ContextOS: retrieval eval failed: Unknown CLI failure');
  });

  it('keeps required command IDs present in extension manifest and activation events', async () => {
    const manifestPath = path.resolve(process.cwd(), 'context-ide/vscode/package.json');
    const raw = await fs.readFile(manifestPath, 'utf8');
    const manifest = JSON.parse(raw) as {
      activationEvents: string[];
      contributes: { commands: Array<{ command: string }> };
    };

    const contributedIds = manifest.contributes.commands.map((item) => item.command);
    expect(contributedIds).toEqual(expect.arrayContaining([...REQUIRED_VSCODE_COMMAND_IDS]));

    const activationEvents = manifest.activationEvents;
    for (const commandId of REQUIRED_VSCODE_COMMAND_IDS) {
      expect(activationEvents).toContain(`onCommand:${commandId}`);
    }
  });
});
