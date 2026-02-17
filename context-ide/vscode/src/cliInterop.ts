/**
 * VS Code extension CLI interop helpers.
 *
 * Provides small, typed utilities for building `cad` command argument arrays and
 * for sharing default suite/report paths between the extension UI and the CLI.
 *
 * Used by: `context-ide/vscode/src/extension.ts`
 */
export type ProcessResult = { stdout: string; stderr: string; exitCode: number };

export type CadErrorEnvelope = {
  ok: false;
  error: {
    code: string;
    message: string;
    hint?: string;
  };
};

export type RetrievalMode = 'package' | 'semsearch' | 'both';
export type ContextPackageFormat = 'summary' | 'yaml';

export const DEFAULT_RETRIEVAL_SUITE_PATH = 'docs/eval/suites/retrieval-core.yml';
export const DEFAULT_PROFILED_REPORT_PATH = 'docs/eval/latest/retrieval-report.profiled.json';
export const DEFAULT_TUNE_REPORT_PATH = 'docs/eval/latest/retrieval-tune.json';
export const DEFAULT_REGRESSION_BASELINE_PATH = 'docs/eval/baselines/retrieval-baseline.json';
export const DEFAULT_REGRESSION_REPORT_PATH = 'docs/eval/latest/retrieval-report.json';
export const DEFAULT_PERF_REPORT_PATH = 'docs/eval/latest/perf-bench.json';

export const REQUIRED_VSCODE_COMMAND_IDS = [
  'contextos.runRetrievalEval',
  'contextos.runRetrievalTune',
  'contextos.compareRetrievalReport',
  'contextos.runLocalPerfBench',
  'contextos.contextPackageProfiled',
  'contextos.generateContextSuggestions',
  'contextos.triageContextSuggestions',
  'contextos.applyContextSuggestion',
  'contextos.addRetrievalFeedback'
] as const;

function toPositiveIntString(value: number, label: string): string {
  if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(value)) {
    throw new Error(`Invalid ${label} ${String(value)}; expected a positive integer`);
  }
  return String(value);
}

function toPositiveNumberString(value: number, label: string): string {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid ${label} ${String(value)}; expected a positive number`);
  }
  return String(value);
}

export function buildProfiledContextPackageArgs(options: {
  task: string;
  packageProfile: string;
  profileFile: string;
  format: ContextPackageFormat;
}): string[] {
  return [
    'ctx',
    'package',
    '--task',
    options.task,
    '--profile',
    options.packageProfile,
    '--profile-file',
    options.profileFile,
    '--format',
    options.format
  ];
}

export function buildRetrievalEvalArgs(options: {
  packageProfile: string;
  semsearchProfile: string;
  profileFile: string;
  suitePath?: string;
  mode?: RetrievalMode;
  topK?: number;
  outPath?: string;
  json?: boolean;
}): string[] {
  const topK = toPositiveIntString(options.topK ?? 10, '--top-k');
  const args = [
    'ctx',
    'eval',
    '--suite',
    options.suitePath ?? DEFAULT_RETRIEVAL_SUITE_PATH,
    '--mode',
    options.mode ?? 'both',
    '--top-k',
    topK,
    '--package-profile',
    options.packageProfile,
    '--semsearch-profile',
    options.semsearchProfile,
    '--profile-file',
    options.profileFile
  ];
  if (options.json ?? true) args.push('--json');
  args.push('--out', options.outPath ?? DEFAULT_PROFILED_REPORT_PATH);
  return args;
}

export function buildRetrievalTuneArgs(options: {
  profileFile: string;
  suitePath?: string;
  mode?: RetrievalMode;
  topK?: number;
  outPath?: string;
  json?: boolean;
}): string[] {
  const topK = toPositiveIntString(options.topK ?? 10, '--top-k');
  const args = [
    'ctx',
    'tune',
    '--suite',
    options.suitePath ?? DEFAULT_RETRIEVAL_SUITE_PATH,
    '--mode',
    options.mode ?? 'both',
    '--top-k',
    topK,
    '--profile-file',
    options.profileFile
  ];
  if (options.json ?? true) args.push('--json');
  args.push('--out', options.outPath ?? DEFAULT_TUNE_REPORT_PATH);
  return args;
}

export function buildPerfBenchArgs(options?: {
  iterations?: number;
  warmup?: number;
  assertP95?: number;
  outPath?: string;
  json?: boolean;
}): string[] {
  const iterations = toPositiveIntString(options?.iterations ?? 15, '--iterations');
  const warmup = toPositiveIntString(options?.warmup ?? 5, '--warmup');
  const assertP95 = toPositiveNumberString(options?.assertP95 ?? 300, '--assert-p95');
  const args = [
    'perf',
    'bench',
    '--iterations',
    iterations,
    '--warmup',
    warmup,
    '--assert-p95',
    assertP95
  ];
  if (options?.json ?? true) args.push('--json');
  args.push('--out', options?.outPath ?? DEFAULT_PERF_REPORT_PATH);
  return args;
}

export function buildRetrievalRegressionArgs(options?: {
  baselinePath?: string;
  reportPath?: string;
  maxDrop?: number;
}): string[] {
  const maxDrop = options?.maxDrop ?? 0.03;
  if (!Number.isFinite(maxDrop) || maxDrop < 0) {
    throw new Error(`Invalid --max-drop ${String(maxDrop)}; expected a non-negative number`);
  }
  return [
    'scripts/check-retrieval-regression.mjs',
    '--baseline',
    options?.baselinePath ?? DEFAULT_REGRESSION_BASELINE_PATH,
    '--report',
    options?.reportPath ?? DEFAULT_REGRESSION_REPORT_PATH,
    '--max-drop',
    String(maxDrop)
  ];
}

export function parseCadErrorEnvelope(stderr: string): CadErrorEnvelope | undefined {
  const trimmed = stderr.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as CadErrorEnvelope;
    if (
      parsed &&
      parsed.ok === false &&
      typeof parsed.error?.code === 'string' &&
      typeof parsed.error?.message === 'string'
    ) {
      return parsed;
    }
  } catch {
    // Fall through.
  }
  return undefined;
}

export function formatCadFailureMessage(prefix: string, result: ProcessResult): string {
  const parsed = parseCadErrorEnvelope(result.stderr);
  if (parsed) {
    const hint = parsed.error.hint ? ` (${parsed.error.hint})` : '';
    return `${prefix}: ${parsed.error.message}${hint}`;
  }
  const fallback =
    result.stderr.trim().split(/\r?\n/)[0] ||
    result.stdout.trim().split(/\r?\n/)[0] ||
    'Unknown CLI failure';
  return `${prefix}: ${fallback}`;
}
