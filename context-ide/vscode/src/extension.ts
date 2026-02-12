/**
 * ContextOS VS Code extension (scaffold).
 *
 * This extension is intentionally a thin UX wrapper around the `cad` CLI:
 * - It resolves the CLI location (configured vs local `dist/cli.js` vs `node_modules/.bin`).
 * - It runs `cad` commands via `child_process.spawn`.
 * - It renders results in VS Code (lists, quick picks, messages, documents).
 *
 * Why shell out instead of importing the SDK?
 * - Keeps one "source of truth" for parsing/validation/invariants (the CLI).
 * - Avoids logic drift between IDE integration and the CLI.
 *
 * Caveat:
 * - In restricted environments that block spawning subprocesses, commands may
 *   fail with `EPERM`. CI and normal local environments are expected to work.
 *
 * References:
 * - Extension guide: `docs/VSCODE_EXTENSION.md`
 * - CLI reference: `docs/CLI_REFERENCE.md`
 */
import * as vscode from 'vscode';
import path from 'node:path';
import fs from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { resolveCadFromProjectRoot } from './cadResolution';
import { findProjectRoot } from './projectRoot';
import {
  buildPerfBenchArgs,
  buildProfiledContextPackageArgs,
  buildRetrievalEvalArgs,
  buildRetrievalRegressionArgs,
  buildRetrievalTuneArgs,
  formatCadFailureMessage,
  type ProcessResult
} from './cliInterop';

type ContextUnit = {
  id: string;
  type: string;
  scope: { level: string };
  validity: { state: string };
  statement: string;
  __meta?: { file: string };
};

type ContextSearchResult = {
  id: string;
  score: number;
  summary: string;
  meta?: {
    type?: string;
    scope_level?: string;
    validity_state?: string;
    file?: string;
  };
};

type ContextSearchResponse = {
  query: string;
  mode: string;
  limit: number;
  results: ContextSearchResult[];
};

type GoalEntry = {
  id: string;
  status: string;
  statement: string;
};

type GoalDoctorFinding = {
  id: string;
  severity: 'low' | 'medium' | 'high';
  category: string;
  goal_id: string;
  context_id?: string;
  message: string;
  suggestion: string;
};

type GoalDoctorReport = {
  generated_at: string;
  summary?: Record<string, unknown>;
  goals?: unknown[];
  findings?: GoalDoctorFinding[];
};

type ComponentEntry = {
  id: string;
  location: { path: string };
};

type ComponentAuditReport = {
  ok: boolean;
  unregistered_modules: string[];
  missing_locations: string[];
  duplicate_locations: string[];
};

type ContextSuggestionEntry = {
  id: string;
  status: 'open' | 'applied' | 'dismissed';
  reason: string;
  title: string;
};

type ContextReviewEntry = {
  id: string;
  type: string;
  scope_level: string;
  validity_state: string;
  reviewed: string;
  review_interval_days: number;
  due_on: string;
  days_until_due: number;
  days_overdue: number;
  bucket: string;
  statement: string;
  file?: string;
  doc_index?: number;
};

type ContextReviewDueResponse = {
  today: string;
  due_soon_window_days: number;
  summary: Record<string, unknown>;
  due_total: number;
  due: ContextReviewEntry[];
};

function getWorkspaceFolderRoot(): string | undefined {
  const activeUri = vscode.window.activeTextEditor?.document?.uri;
  const activeFolder = activeUri ? vscode.workspace.getWorkspaceFolder(activeUri) : undefined;
  return activeFolder?.uri.fsPath ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

async function getWorkspaceRoot(): Promise<string | undefined> {
  const workspaceFolder = getWorkspaceFolderRoot();
  if (!workspaceFolder) return undefined;
  return findProjectRoot(workspaceFolder);
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolveCad(workspaceRoot: string): Promise<{ command: string; args: string[] }> {
  const configured = vscode.workspace.getConfiguration('contextos').get<string>('cadCommand');
  return resolveCadFromProjectRoot({
    projectRoot: workspaceRoot,
    configuredCommand: configured
  });
}

async function runCad(workspaceRoot: string, cadArgs: string[]): Promise<ProcessResult> {
  const cad = await resolveCad(workspaceRoot);
  const hasProjectRootArg = cadArgs.some(
    (arg) => arg === '--project-root' || arg.startsWith('--project-root=')
  );
  const runArgs = hasProjectRootArg ? cadArgs : ['--project-root', workspaceRoot, ...cadArgs];
  return runProcess(cad.command, [...cad.args, ...runArgs], workspaceRoot);
}

async function runProcess(command: string, args: string[], cwd: string): Promise<ProcessResult> {
  return await new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      shell: false,
      env: {
        ...process.env,
        CAD_ERROR_FORMAT: 'json'
      }
    });
    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (d: Buffer) => {
      stdout += d.toString('utf8');
    });
    child.stderr?.on('data', (d: Buffer) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      resolve({
        stdout,
        stderr: `${stderr}${err instanceof Error ? err.message : String(err)}`,
        exitCode: 127
      });
    });
    child.on('close', (code) => resolve({ stdout, stderr, exitCode: code ?? 0 }));
  });
}

function showCadFailure(prefix: string, result: ProcessResult): void {
  vscode.window.showErrorMessage(formatCadFailureMessage(prefix, result));
}

let output: vscode.OutputChannel | undefined;
function outChannel(): vscode.OutputChannel {
  output ??= vscode.window.createOutputChannel('ContextOS');
  return output;
}

async function openFile(filePath: string): Promise<void> {
  const uri = vscode.Uri.file(filePath);
  const doc = await vscode.workspace.openTextDocument(uri);
  await vscode.window.showTextDocument(doc, { preview: true });
}

async function openJsonPreview(value: unknown): Promise<void> {
  const doc = await vscode.workspace.openTextDocument({
    language: 'json',
    content: `${JSON.stringify(value, null, 2)}\n`
  });
  await vscode.window.showTextDocument(doc, { preview: true });
}

async function openGoalsRegistryAtGoalId(workspaceRoot: string, goalId: string): Promise<void> {
  const registryPath = path.join(
    workspaceRoot,
    'agent-cognition-research',
    'registries',
    'goals_registry.md'
  );
  if (!(await pathExists(registryPath))) {
    vscode.window.showErrorMessage('ContextOS: goals_registry.md not found in this workspace.');
    return;
  }
  const uri = vscode.Uri.file(registryPath);
  const doc = await vscode.workspace.openTextDocument(uri);
  const editor = await vscode.window.showTextDocument(doc, { preview: true });
  const content = doc.getText();
  const idx = content.indexOf(goalId);
  if (idx < 0) return;

  const pos = doc.positionAt(idx);
  const range = new vscode.Range(pos, pos);
  editor.selection = new vscode.Selection(pos, pos);
  editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
}

function toRepoPath(workspaceRoot: string, fsPath: string): string {
  const rel = path.relative(workspaceRoot, fsPath);
  const normalized = rel.split(path.sep).join('/');
  return `/${normalized}`;
}

function normalizeRegistryPath(p: string): string {
  const normalized = p.replaceAll('\\', '/');
  return normalized.startsWith('/') ? normalized : `/${normalized}`;
}

function getProfileFileSetting(): string {
  return (
    vscode.workspace.getConfiguration('contextos').get<string>('retrievalProfileFile')?.trim() ||
    'docs/eval/profiles/retrieval-profiles.yml'
  );
}

function getDefaultPackageProfileSetting(): string {
  return (
    vscode.workspace.getConfiguration('contextos').get<string>('defaultPackageProfile')?.trim() ||
    'default'
  );
}

function getDefaultSemsearchProfileSetting(): string {
  return (
    vscode.workspace.getConfiguration('contextos').get<string>('defaultSemsearchProfile')?.trim() ||
    'default'
  );
}

function bestComponentForFile(
  components: ComponentEntry[],
  repoPath: string
): ComponentEntry | undefined {
  const matches = components
    .map((c) => ({ c, p: normalizeRegistryPath(c.location.path) }))
    .filter(({ p }) => repoPath.startsWith(p))
    .sort((a, b) => b.p.length - a.p.length);
  return matches[0]?.c;
}

function parseIdList(input: string): string[] {
  return [
    ...new Set(
      input
        .split(/[\s,]+/g)
        .map((item) => item.trim())
        .filter(Boolean)
    )
  ].sort((a, b) => a.localeCompare(b));
}

export function activate(context: vscode.ExtensionContext): void {
  const goalStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  goalStatus.text = 'ContextOS: Goals ...';
  goalStatus.tooltip = 'Active goals (from goals_registry.md)';
  goalStatus.show();
  context.subscriptions.push(goalStatus);

  const updateGoalStatus = async (): Promise<void> => {
    const root = await getWorkspaceRoot();
    if (!root) {
      goalStatus.hide();
      return;
    }

    const res = await runCad(root, ['goal', 'list', '--json']);
    if (res.exitCode !== 0) {
      goalStatus.text = 'ContextOS: Goals (error)';
      return;
    }

    let goals: GoalEntry[];
    try {
      goals = JSON.parse(res.stdout) as GoalEntry[];
    } catch {
      goalStatus.text = 'ContextOS: Goals (parse error)';
      return;
    }

    const active = goals.filter((g) => g.status === 'active').map((g) => g.id);
    if (active.length === 0) {
      goalStatus.text = 'ContextOS: Goals (none)';
      return;
    }
    const text =
      active.length <= 2
        ? active.join(', ')
        : `${active.slice(0, 2).join(', ')} +${active.length - 2}`;
    goalStatus.text = `ContextOS: Goals ${text}`;
  };

  void updateGoalStatus();
  let rootWatchers: vscode.Disposable | undefined;
  const refreshRootWatchers = async (): Promise<void> => {
    rootWatchers?.dispose();
    rootWatchers = undefined;

    const root = await getWorkspaceRoot();
    if (!root) return;

    const goalWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(root, 'agent-cognition-research/registries/goals_registry.md')
    );
    const manifestWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(root, '.cad/project.json')
    );

    const onGoalChange = (): void => {
      void updateGoalStatus();
    };
    const onManifestChange = (): void => {
      void updateGoalStatus();
      void refreshRootWatchers();
    };

    goalWatcher.onDidChange(onGoalChange);
    goalWatcher.onDidCreate(onGoalChange);
    goalWatcher.onDidDelete(onGoalChange);
    manifestWatcher.onDidChange(onManifestChange);
    manifestWatcher.onDidCreate(onManifestChange);
    manifestWatcher.onDidDelete(onManifestChange);

    rootWatchers = vscode.Disposable.from(goalWatcher, manifestWatcher);
  };
  void refreshRootWatchers();
  context.subscriptions.push(
    vscode.workspace.onDidChangeWorkspaceFolders(() => {
      void updateGoalStatus();
      void refreshRootWatchers();
    })
  );
  context.subscriptions.push(
    vscode.window.onDidChangeActiveTextEditor(() => {
      void updateGoalStatus();
      void refreshRootWatchers();
    })
  );
  context.subscriptions.push({
    dispose: () => {
      rootWatchers?.dispose();
      rootWatchers = undefined;
    }
  });

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.runInvariantCheck', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad inv check');

      const res = await runCad(root, ['inv', 'check']);
      if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
      if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());

      if (res.exitCode !== 0) {
        vscode.window.showErrorMessage(
          'ContextOS: invariant check failed. See output for details.'
        );
        return;
      }
      vscode.window.showInformationMessage('ContextOS: invariant check OK.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.openContextIndex', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }
      const indexPath = path.join(root, 'Context', 'index.md');
      if (!(await pathExists(indexPath))) {
        vscode.window.showErrorMessage('ContextOS: Context/index.md not found in this workspace.');
        return;
      }
      await openFile(indexPath);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.contextSearch', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const query = await vscode.window.showInputBox({
        prompt: 'Search context units',
        placeHolder: 'e.g. invariants, retrieval, goal'
      });
      if (!query || query.trim().length === 0) return;

      const out = outChannel();
      out.show(true);
      out.appendLine(`$ cad ctx search ${JSON.stringify(query)} --json`);

      const res = await runCad(root, ['ctx', 'search', query, '--json']);
      if (res.exitCode !== 0) {
        out.appendLine(res.stdout.trimEnd());
        out.appendLine(res.stderr.trimEnd());
        vscode.window.showErrorMessage('ContextOS: context search failed. See output for details.');
        return;
      }

      let payload: ContextSearchResponse;
      try {
        payload = JSON.parse(res.stdout) as ContextSearchResponse;
      } catch {
        out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse search results (expected JSON).'
        );
        return;
      }

      const results = Array.isArray(payload.results) ? payload.results : [];
      if (results.length === 0) {
        vscode.window.showInformationMessage('ContextOS: no context units matched.');
        return;
      }

      type ContextResultPickItem = vscode.QuickPickItem & {
        result: ContextSearchResult;
      };
      const items: ContextResultPickItem[] = results.map((r) => ({
        label: `${r.id}${
          r.meta?.type ? ` - ${r.meta.type}` : ''
        } (${r.meta?.scope_level ?? '?'}, ${r.meta?.validity_state ?? '?'})`,
        description: r.summary,
        detail: r.meta?.file,
        result: r
      }));

      const picked = await vscode.window.showQuickPick<ContextResultPickItem>(items, {
        matchOnDescription: true,
        matchOnDetail: true,
        placeHolder: 'Select a context unit to open its file'
      });

      const file = picked?.result.meta?.file;
      if (!file) return;
      await openFile(file);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.contextReviewDue', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad ctx review due --json');

      const res = await runCad(root, ['ctx', 'review', 'due', '--json']);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: review due failed', res);
        return;
      }

      let payload: ContextReviewDueResponse;
      try {
        payload = JSON.parse(res.stdout) as ContextReviewDueResponse;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse review due output (expected JSON).'
        );
        return;
      }

      const due = Array.isArray(payload.due) ? payload.due : [];
      if (due.length === 0) {
        vscode.window.showInformationMessage('ContextOS: no context units are due for review.');
        return;
      }

      type DuePickItem = vscode.QuickPickItem & { entry: ContextReviewEntry };
      const items: DuePickItem[] = due.map((entry) => {
        const status =
          entry.days_overdue > 0
            ? `${entry.days_overdue}d overdue`
            : `due in ${Math.max(0, entry.days_until_due)}d`;
        return {
          label: `${entry.id} - ${status}`,
          description: `${entry.type} (${entry.scope_level}, ${entry.validity_state})`,
          detail: entry.file,
          entry
        };
      });

      const picked = await vscode.window.showQuickPick<DuePickItem>(items, {
        matchOnDescription: true,
        matchOnDetail: true,
        placeHolder: 'Select a context unit to review'
      });

      const file = picked?.entry.file;
      if (!file) return;
      await openFile(file);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.contextPortfolio', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad ctx portfolio --json');

      const res = await runCad(root, ['ctx', 'portfolio', '--json']);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: portfolio failed', res);
        return;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(res.stdout) as unknown;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse portfolio output (expected JSON).'
        );
        return;
      }

      await openJsonPreview(payload);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.warmContextCaches', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad ctx cache warm --index --embeddings --json');

      const res = await runCad(root, ['ctx', 'cache', 'warm', '--index', '--embeddings', '--json']);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: cache warm failed', res);
        return;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(res.stdout) as unknown;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse cache warm output (expected JSON).'
        );
        return;
      }

      await openJsonPreview(payload);
      vscode.window.showInformationMessage('ContextOS: warmed context caches.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.showContextCacheStatus', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad ctx cache status --json');

      const res = await runCad(root, ['ctx', 'cache', 'status', '--json']);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: cache status failed', res);
        return;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(res.stdout) as unknown;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse cache status output (expected JSON).'
        );
        return;
      }

      await openJsonPreview(payload);
      vscode.window.showInformationMessage('ContextOS: context cache status shown.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.clearContextCaches', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const choice = await vscode.window.showWarningMessage(
        'Clear ContextOS context caches for this store fingerprint?',
        { modal: true },
        'Clear'
      );
      if (choice !== 'Clear') return;

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad ctx cache clear --json');

      const res = await runCad(root, ['ctx', 'cache', 'clear', '--json']);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: cache clear failed', res);
        return;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(res.stdout) as unknown;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse cache clear output (expected JSON).'
        );
        return;
      }

      await openJsonPreview(payload);
      vscode.window.showInformationMessage('ContextOS: cleared context caches.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.runGoalDoctor', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad goal doctor --json');

      const res = await runCad(root, ['goal', 'doctor', '--json']);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: goal doctor failed', res);
        return;
      }

      let report: GoalDoctorReport | undefined;
      try {
        report = JSON.parse(res.stdout) as typeof report;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse goal doctor output (expected JSON).'
        );
        return;
      }

      const findings = Array.isArray(report?.findings) ? report.findings : [];
      if (findings.length === 0) {
        await openJsonPreview(report);
        vscode.window.showInformationMessage('ContextOS: goal doctor OK.');
        return;
      }

      type GoalDoctorPickItem = vscode.QuickPickItem & {
        action: 'open_report' | 'open_finding';
        finding?: GoalDoctorFinding;
      };
      const items: GoalDoctorPickItem[] = [
        {
          label: 'Open full report (JSON)',
          description: `${findings.length} finding(s)`,
          action: 'open_report' as const
        },
        ...findings.map<GoalDoctorPickItem>((finding) => ({
          label: `${finding.severity.toUpperCase()} ${finding.goal_id}${
            finding.context_id ? ` ${finding.context_id}` : ''
          } ${finding.category}`,
          description: finding.message,
          detail: finding.suggestion,
          action: 'open_finding',
          finding
        }))
      ];

      const picked = await vscode.window.showQuickPick<GoalDoctorPickItem>(items, {
        matchOnDescription: true,
        matchOnDetail: true,
        placeHolder: 'Select a finding to navigate (or open the full report)'
      });
      if (!picked) return;
      if (picked.action === 'open_report') {
        await openJsonPreview(report);
        return;
      }
      const finding = picked.finding;
      if (!finding) return;

      if (
        !finding.context_id ||
        finding.category === 'missing_related_context' ||
        finding.category === 'broken_related_context_link'
      ) {
        await openGoalsRegistryAtGoalId(root, finding.goal_id);
        return;
      }

      const ctxId = finding.context_id;
      const ctxRes = await runCad(root, ['ctx', 'get', ctxId, '--json']);
      if (ctxRes.exitCode !== 0) {
        if (ctxRes.stdout.trim().length > 0) out.appendLine(ctxRes.stdout.trimEnd());
        if (ctxRes.stderr.trim().length > 0) out.appendLine(ctxRes.stderr.trimEnd());
        showCadFailure(`ContextOS: failed to open ${ctxId}`, ctxRes);
        return;
      }

      let unit: ContextUnit | undefined;
      try {
        unit = JSON.parse(ctxRes.stdout) as ContextUnit;
      } catch {
        if (ctxRes.stdout.trim().length > 0) out.appendLine(ctxRes.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse ctx get output (expected JSON).'
        );
        return;
      }

      const file = unit.__meta?.file;
      if (!file) return;
      await openFile(file);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.runContextDoctor', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad ctx doctor --json');

      const res = await runCad(root, ['ctx', 'doctor', '--json']);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: context doctor failed', res);
        return;
      }

      let report: { summary?: { total?: number } } | undefined;
      try {
        report = JSON.parse(res.stdout) as typeof report;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse context doctor output (expected JSON).'
        );
        return;
      }

      await openJsonPreview(report);
      const total = report?.summary?.total ?? 0;
      if (total > 0) {
        vscode.window.showWarningMessage(`ContextOS: context doctor found ${total} issue(s).`);
      } else {
        vscode.window.showInformationMessage('ContextOS: context doctor OK.');
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.startTaskSession', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const task = await vscode.window.showInputBox({
        prompt: 'Task description',
        placeHolder: 'e.g. Refactor cache key derivation'
      });
      if (!task || task.trim().length === 0) return;

      const strategyPick = await vscode.window.showQuickPick(
        [
          { label: 'Adaptive (adaptive-v1)', value: 'adaptive-v1' },
          { label: 'Hybrid (hybrid-v2)', value: 'hybrid-v2' },
          { label: 'Legacy (legacy)', value: 'legacy' }
        ],
        { placeHolder: 'Select retrieval strategy' }
      );
      if (!strategyPick) return;

      const goalsRaw = await vscode.window.showInputBox({
        prompt: 'Goal ids (optional)',
        placeHolder: 'e.g. GOAL-001 GOAL-002'
      });
      const componentsRaw = await vscode.window.showInputBox({
        prompt: 'Component ids (optional)',
        placeHolder: 'e.g. COMP-001 COMP-002'
      });
      const notes = await vscode.window.showInputBox({
        prompt: 'Notes (optional)',
        placeHolder: 'Optional session notes'
      });

      const goalIds = goalsRaw ? parseIdList(goalsRaw) : [];
      const componentIds = componentsRaw ? parseIdList(componentsRaw) : [];

      const args = [
        'task',
        'start',
        '--task',
        task.trim(),
        '--strategy',
        strategyPick.value,
        '--json',
        '--analytics'
      ];
      if (goalIds.length > 0) args.push('--goal', ...goalIds);
      if (componentIds.length > 0) args.push('--component', ...componentIds);
      if (notes && notes.trim().length > 0) args.push('--notes', notes.trim());

      const out = outChannel();
      out.show(true);
      out.appendLine(
        `$ cad ${args.map((a) => (a.includes(' ') ? JSON.stringify(a) : a)).join(' ')}`
      );

      const res = await runCad(root, args);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: task session start failed', res);
        return;
      }

      let payload: { session?: { id?: string }; iteration_id?: string } | undefined;
      try {
        payload = JSON.parse(res.stdout) as typeof payload;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse task start output (expected JSON).'
        );
        return;
      }

      await openJsonPreview(payload);
      const sessionId = payload?.session?.id;
      const iterationId = payload?.iteration_id;
      vscode.window.showInformationMessage(
        `ContextOS: started task session ${sessionId ?? '(unknown)'}${iterationId ? ` (iteration ${iterationId})` : ''}.`
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.checkpointTaskSession', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const id = await vscode.window.showInputBox({
        prompt: 'Task session id (optional)',
        placeHolder: 'Leave blank to use current in-progress session'
      });

      const modePick = await vscode.window.showQuickPick(
        [
          { label: 'From git diff (staged + unstaged)', value: 'from-diff' },
          { label: 'Since ref..HEAD', value: 'since' },
          { label: 'No suggestions', value: 'none' }
        ],
        { placeHolder: 'Suggestion input for checkpoint' }
      );
      if (!modePick) return;

      let sinceRef: string | undefined;
      if (modePick.value === 'since') {
        const ref = await vscode.window.showInputBox({
          prompt: 'Git ref for --since <ref>',
          placeHolder: 'e.g. origin/main'
        });
        if (!ref || ref.trim().length === 0) return;
        sinceRef = ref.trim();
      }

      const note = await vscode.window.showInputBox({
        prompt: 'Checkpoint note (optional)'
      });

      const args = ['task', 'checkpoint'];
      if (id && id.trim().length > 0) args.push(id.trim());
      if (modePick.value === 'from-diff') args.push('--from-diff');
      if (modePick.value === 'since' && sinceRef) args.push('--since', sinceRef);
      if (note && note.trim().length > 0) args.push('--note', note.trim());
      args.push('--json', '--analytics');

      const out = outChannel();
      out.show(true);
      out.appendLine(
        `$ cad ${args.map((a) => (a.includes(' ') ? JSON.stringify(a) : a)).join(' ')}`
      );

      const res = await runCad(root, args);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: task session checkpoint failed', res);
        return;
      }

      let payload: { session_id?: string; suggestion_count?: number } | undefined;
      try {
        payload = JSON.parse(res.stdout) as typeof payload;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse task checkpoint output (expected JSON).'
        );
        return;
      }

      await openJsonPreview(payload);
      vscode.window.showInformationMessage(
        `ContextOS: checkpointed ${payload?.session_id ?? '(unknown)'} (suggestions: ${payload?.suggestion_count ?? 0}).`
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.closeTaskSession', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const id = await vscode.window.showInputBox({
        prompt: 'Task session id (optional)',
        placeHolder: 'Leave blank to use current in-progress session'
      });

      const successPick = await vscode.window.showQuickPick(
        [
          { label: 'Success (true)', value: 'true' },
          { label: 'Failure (false)', value: 'false' }
        ],
        { placeHolder: 'Did the task session succeed?' }
      );
      if (!successPick) return;

      const decisionsRaw = await vscode.window.showInputBox({
        prompt: 'Decision ids created (optional)',
        placeHolder: 'e.g. DEC-010 DEC-011'
      });
      const contextRaw = await vscode.window.showInputBox({
        prompt: 'Context ids updated (optional)',
        placeHolder: 'e.g. CTX-010 CTX-011'
      });
      const notes = await vscode.window.showInputBox({
        prompt: 'Close notes (optional)'
      });

      const decisionIds = decisionsRaw ? parseIdList(decisionsRaw) : [];
      const contextIds = contextRaw ? parseIdList(contextRaw) : [];

      const args = ['task', 'close'];
      if (id && id.trim().length > 0) args.push(id.trim());
      args.push('--success', successPick.value);
      if (decisionIds.length > 0) args.push('--decision', ...decisionIds);
      if (contextIds.length > 0) args.push('--context', ...contextIds);
      if (notes && notes.trim().length > 0) args.push('--notes', notes.trim());
      args.push('--json', '--analytics');

      const out = outChannel();
      out.show(true);
      out.appendLine(
        `$ cad ${args.map((a) => (a.includes(' ') ? JSON.stringify(a) : a)).join(' ')}`
      );

      const res = await runCad(root, args);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: task session close failed', res);
        return;
      }

      let payload: { session_id?: string; iteration_id?: string } | undefined;
      try {
        payload = JSON.parse(res.stdout) as typeof payload;
      } catch {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse task close output (expected JSON).'
        );
        return;
      }

      await openJsonPreview(payload);
      vscode.window.showInformationMessage(
        `ContextOS: closed session ${payload?.session_id ?? '(unknown)'}${payload?.iteration_id ? ` (iteration ${payload.iteration_id})` : ''}.`
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.showMetrics', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad metrics');

      const res = await runCad(root, ['metrics']);
      if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
      if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());

      if (res.exitCode !== 0) {
        vscode.window.showErrorMessage('ContextOS: metrics failed. See output for details.');
        return;
      }
      vscode.window.showInformationMessage('ContextOS: metrics shown.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.showComponentRegistryStatus', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad comp audit --json');

      const res = await runCad(root, ['comp', 'audit', '--json']);
      if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
      if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());

      if (res.exitCode !== 0) {
        vscode.window.showWarningMessage(
          'ContextOS: component registry coverage issues found. See output for details.'
        );
      }

      let report: ComponentAuditReport;
      try {
        report = JSON.parse(res.stdout) as ComponentAuditReport;
      } catch {
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse component audit output. See output for details.'
        );
        return;
      }

      if (report.ok) {
        vscode.window.showInformationMessage('ContextOS: component registry coverage OK.');
        return;
      }

      const issueCount =
        report.unregistered_modules.length +
        report.missing_locations.length +
        report.duplicate_locations.length;
      vscode.window.showWarningMessage(
        `ContextOS: component registry coverage has ${issueCount} issue(s).`
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.showComponentGraph', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad comp graph --format mermaid');

      const res = await runCad(root, ['comp', 'graph', '--format', 'mermaid']);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to generate component graph. See output for details.'
        );
        return;
      }

      const content = `# Component Dependency Graph\n\n\`\`\`mermaid\n${res.stdout.trimEnd()}\n\`\`\`\n`;
      const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content });
      await vscode.window.showTextDocument(doc, { preview: true });
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.contextPackageForActiveFile', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showErrorMessage('ContextOS: open a file first.');
        return;
      }

      const docPath = editor.document.uri.fsPath;
      const repoPath = toRepoPath(root, docPath);

      const compRes = await runCad(root, ['comp', 'list', '--json']);
      if (compRes.exitCode !== 0) {
        const out = outChannel();
        out.show(true);
        out.appendLine(compRes.stdout.trimEnd());
        out.appendLine(compRes.stderr.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to load components. See output for details.'
        );
        return;
      }

      let components: ComponentEntry[];
      try {
        components = JSON.parse(compRes.stdout) as ComponentEntry[];
      } catch {
        const out = outChannel();
        out.show(true);
        out.appendLine(compRes.stdout.trimEnd());
        vscode.window.showErrorMessage('ContextOS: failed to parse components (expected JSON).');
        return;
      }

      const best = bestComponentForFile(components, repoPath);
      const out = outChannel();
      out.show(true);
      out.appendLine(`$ cad ctx package${best ? ` --component ${best.id}` : ''} --format summary`);

      const args = best
        ? ['ctx', 'package', '--component', best.id, '--format', 'summary']
        : ['ctx', 'package', '--format', 'summary'];
      const res = await runCad(root, args);
      if (res.exitCode !== 0) {
        out.appendLine(res.stdout.trimEnd());
        out.appendLine(res.stderr.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: context package failed. See output for details.'
        );
        return;
      }

      if (!best) {
        vscode.window.showWarningMessage(
          'ContextOS: no component matched the active file; showing goal/core context only.'
        );
      }

      const content = res.stdout.trimEnd();
      const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content });
      await vscode.window.showTextDocument(doc, { preview: true });
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.contextPackage', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const task = await vscode.window.showInputBox({
        prompt: 'Task description',
        placeHolder: 'e.g. Add a new invariant check'
      });
      if (!task || task.trim().length === 0) return;

      const formatPick = await vscode.window.showQuickPick(
        [
          { label: 'Summary', format: 'summary' as const },
          { label: 'YAML', format: 'yaml' as const }
        ],
        { placeHolder: 'Select output format' }
      );
      if (!formatPick) return;

      const out = outChannel();
      out.show(true);
      out.appendLine(
        `$ cad ctx package --task ${JSON.stringify(task)} --format ${formatPick.format}`
      );

      const res = await runCad(root, [
        'ctx',
        'package',
        '--task',
        task,
        '--format',
        formatPick.format
      ]);
      if (res.exitCode !== 0) {
        out.appendLine(res.stdout.trimEnd());
        out.appendLine(res.stderr.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: context package failed. See output for details.'
        );
        return;
      }

      if (formatPick.format === 'yaml') {
        const doc = await vscode.workspace.openTextDocument({
          language: 'yaml',
          content: res.stdout
        });
        await vscode.window.showTextDocument(doc, { preview: true });
        return;
      }

      out.appendLine(res.stdout.trimEnd());
      vscode.window.showInformationMessage('ContextOS: context package built.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.contextPackageProfiled', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const task = await vscode.window.showInputBox({
        prompt: 'Task description',
        placeHolder: 'e.g. Add a new invariant check'
      });
      if (!task || task.trim().length === 0) return;

      const formatPick = await vscode.window.showQuickPick(
        [
          { label: 'Summary', format: 'summary' as const },
          { label: 'YAML', format: 'yaml' as const }
        ],
        { placeHolder: 'Select output format' }
      );
      if (!formatPick) return;

      const profileFile = getProfileFileSetting();
      const packageProfile = getDefaultPackageProfileSetting();
      const out = outChannel();
      out.show(true);
      out.appendLine(
        `$ cad ctx package --task ${JSON.stringify(task)} --profile ${packageProfile} --profile-file ${profileFile} --format ${formatPick.format}`
      );

      const args = buildProfiledContextPackageArgs({
        task,
        packageProfile,
        profileFile,
        format: formatPick.format
      });
      const res = await runCad(root, args);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: profile-aware context package failed', res);
        return;
      }

      if (formatPick.format === 'yaml') {
        const doc = await vscode.workspace.openTextDocument({
          language: 'yaml',
          content: res.stdout
        });
        await vscode.window.showTextDocument(doc, { preview: true });
        return;
      }

      out.appendLine(res.stdout.trimEnd());
      vscode.window.showInformationMessage(
        `ContextOS: profile-aware context package built (${packageProfile}).`
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.generateContextSuggestions', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad ctx suggest --from-diff --json');

      const res = await runCad(root, ['ctx', 'suggest', '--from-diff', '--json']);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: context suggestion generation failed', res);
        return;
      }

      let payload: { suggestions: ContextSuggestionEntry[] };
      try {
        payload = JSON.parse(res.stdout) as typeof payload;
      } catch {
        out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage('ContextOS: failed to parse suggestion JSON.');
        return;
      }

      const count = payload.suggestions.length;
      if (count === 0) {
        vscode.window.showInformationMessage('ContextOS: no new context suggestions.');
        return;
      }
      out.appendLine(`Generated suggestions: ${count}`);
      for (const suggestion of payload.suggestions) {
        out.appendLine(`- ${suggestion.id} [${suggestion.reason}] ${suggestion.title}`);
      }
      vscode.window.showInformationMessage(`ContextOS: generated ${count} context suggestion(s).`);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.applyContextSuggestion', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine('$ cad ctx suggest list --status open --json');

      const listRes = await runCad(root, ['ctx', 'suggest', 'list', '--status', 'open', '--json']);
      if (listRes.exitCode !== 0) {
        if (listRes.stdout.trim().length > 0) out.appendLine(listRes.stdout.trimEnd());
        if (listRes.stderr.trim().length > 0) out.appendLine(listRes.stderr.trimEnd());
        showCadFailure('ContextOS: failed to list context suggestions', listRes);
        return;
      }

      let openSuggestions: ContextSuggestionEntry[];
      try {
        openSuggestions = JSON.parse(listRes.stdout) as ContextSuggestionEntry[];
      } catch {
        out.appendLine(listRes.stdout.trimEnd());
        vscode.window.showErrorMessage('ContextOS: failed to parse suggestion list JSON.');
        return;
      }

      if (openSuggestions.length === 0) {
        vscode.window.showInformationMessage('ContextOS: no open context suggestions.');
        return;
      }

      type SuggestionPick = vscode.QuickPickItem & { id: string };
      const picks: SuggestionPick[] = openSuggestions.map((item) => ({
        id: item.id,
        label: `${item.id} (${item.reason})`,
        description: item.title
      }));
      const selected = await vscode.window.showQuickPick<SuggestionPick>(picks, {
        placeHolder: 'Select a context suggestion to apply'
      });
      if (!selected) return;

      out.appendLine(`$ cad ctx suggest apply ${selected.id} --json`);
      const applyRes = await runCad(root, ['ctx', 'suggest', 'apply', selected.id, '--json']);
      if (applyRes.exitCode !== 0) {
        if (applyRes.stdout.trim().length > 0) out.appendLine(applyRes.stdout.trimEnd());
        if (applyRes.stderr.trim().length > 0) out.appendLine(applyRes.stderr.trimEnd());
        showCadFailure('ContextOS: failed to apply context suggestion', applyRes);
        return;
      }

      let appliedPayload: {
        applied?: { id: string; __meta?: { file?: string } };
      };
      try {
        appliedPayload = JSON.parse(applyRes.stdout) as typeof appliedPayload;
      } catch {
        out.appendLine(applyRes.stdout.trimEnd());
        vscode.window.showErrorMessage('ContextOS: failed to parse apply result JSON.');
        return;
      }

      const appliedId = appliedPayload.applied?.id;
      const appliedFile = appliedPayload.applied?.__meta?.file;
      if (appliedFile) {
        await openFile(appliedFile);
      }
      vscode.window.showInformationMessage(
        `ContextOS: applied suggestion ${selected.id}${appliedId ? ` -> ${appliedId}` : ''}.`
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.addRetrievalFeedback', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const task = await vscode.window.showInputBox({
        prompt: 'Task description for retrieval feedback',
        placeHolder: 'e.g. Add context suggestion workflow'
      });
      if (!task || task.trim().length === 0) return;

      const acceptedRaw = await vscode.window.showInputBox({
        prompt: 'Accepted CTX ids (optional, comma or space separated)',
        placeHolder: 'CTX-012 CTX-017'
      });
      if (acceptedRaw === undefined) return;

      const rejectedRaw = await vscode.window.showInputBox({
        prompt: 'Rejected CTX ids (optional, comma or space separated)',
        placeHolder: 'CTX-004'
      });
      if (rejectedRaw === undefined) return;

      const accepted = parseIdList(acceptedRaw);
      const rejected = parseIdList(rejectedRaw);
      if (accepted.length === 0 && rejected.length === 0) {
        vscode.window.showErrorMessage(
          'ContextOS: provide at least one accepted or rejected CTX id.'
        );
        return;
      }

      const strategyPick = await vscode.window.showQuickPick(
        [
          { label: 'legacy', description: 'Current default strategy' },
          { label: 'hybrid-v2', description: 'Hybrid retrieval strategy' },
          { label: 'skip', description: 'Do not store strategy on this event' }
        ],
        { placeHolder: 'Select retrieval strategy metadata (optional)' }
      );
      if (!strategyPick) return;

      const profile = await vscode.window.showInputBox({
        prompt: 'Profile name (optional)',
        placeHolder: 'e.g. retrieval-depth'
      });
      if (profile === undefined) return;

      const args = ['ctx', 'feedback', 'add', '--task', task.trim()];
      if (accepted.length > 0) args.push('--accepted', ...accepted);
      if (rejected.length > 0) args.push('--rejected', ...rejected);
      if (profile.trim().length > 0) args.push('--profile', profile.trim());
      if (strategyPick.label !== 'skip') args.push('--strategy', strategyPick.label);
      args.push('--json');

      const out = outChannel();
      out.show(true);
      out.appendLine(`$ cad ${args.join(' ')}`);
      const res = await runCad(root, args);

      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: failed to record retrieval feedback', res);
        return;
      }

      let payload: { id?: string };
      try {
        payload = JSON.parse(res.stdout) as typeof payload;
      } catch {
        out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage('ContextOS: failed to parse feedback JSON.');
        return;
      }
      vscode.window.showInformationMessage(
        `ContextOS: retrieval feedback recorded${payload.id ? ` (${payload.id})` : ''}.`
      );
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.runRetrievalEval', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const profileFile = getProfileFileSetting();
      const packageProfile = getDefaultPackageProfileSetting();
      const semsearchProfile = getDefaultSemsearchProfileSetting();
      const out = outChannel();
      out.show(true);
      out.appendLine(
        `$ cad ctx eval --suite docs/eval/suites/retrieval-core.yml --mode both --top-k 10 --package-profile ${packageProfile} --semsearch-profile ${semsearchProfile} --profile-file ${profileFile} --json --out docs/eval/latest/retrieval-report.profiled.json`
      );

      const args = buildRetrievalEvalArgs({
        packageProfile,
        semsearchProfile,
        profileFile
      });
      const res = await runCad(root, args);
      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: retrieval eval failed', res);
        return;
      }

      let report: {
        package?: { macro: { precision_at_k: number; recall_at_k: number; mrr_at_k: number } };
        semsearch?: { macro: { precision_at_k: number; recall_at_k: number; mrr_at_k: number } };
      };
      try {
        report = JSON.parse(res.stdout) as typeof report;
      } catch {
        out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage('ContextOS: failed to parse retrieval eval JSON.');
        return;
      }

      const lines: string[] = ['# Retrieval Eval (Profile-Aware)', ''];
      lines.push(`Package profile: \`${packageProfile}\``);
      lines.push(`Semsearch profile: \`${semsearchProfile}\``);
      lines.push('');
      if (report.package) {
        lines.push(
          `Package: P@k=${report.package.macro.precision_at_k.toFixed(3)}, R@k=${report.package.macro.recall_at_k.toFixed(3)}, MRR@k=${report.package.macro.mrr_at_k.toFixed(3)}`
        );
      }
      if (report.semsearch) {
        lines.push(
          `Semsearch: P@k=${report.semsearch.macro.precision_at_k.toFixed(3)}, R@k=${report.semsearch.macro.recall_at_k.toFixed(3)}, MRR@k=${report.semsearch.macro.mrr_at_k.toFixed(3)}`
        );
      }
      lines.push('');
      lines.push('Report written to `docs/eval/latest/retrieval-report.profiled.json`.');

      const doc = await vscode.workspace.openTextDocument({
        language: 'markdown',
        content: `${lines.join('\n')}\n`
      });
      await vscode.window.showTextDocument(doc, { preview: true });
      vscode.window.showInformationMessage('ContextOS: retrieval eval completed.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.runRetrievalTune', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const profileFile = getProfileFileSetting();
      const out = outChannel();
      out.show(true);
      out.appendLine(
        `$ cad ctx tune --suite docs/eval/suites/retrieval-core.yml --mode both --top-k 10 --profile-file ${profileFile} --json --out docs/eval/latest/retrieval-tune.json`
      );

      const args = buildRetrievalTuneArgs({ profileFile });
      const res = await runCad(root, args);

      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: retrieval tuning failed', res);
        return;
      }

      let report: {
        mode: string;
        top_k: number;
        candidate_count: number;
        best?: {
          name: string;
          score: { precision_at_k: number; recall_at_k: number; mrr_at_k: number };
        };
        recommended_profile_yaml?: string;
      };
      try {
        report = JSON.parse(res.stdout) as typeof report;
      } catch {
        out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage('ContextOS: failed to parse retrieval tune JSON.');
        return;
      }

      const lines: string[] = ['# Retrieval Tune (Deterministic)', ''];
      lines.push(`Mode: \`${report.mode}\`, top-k: \`${report.top_k}\``);
      lines.push(`Candidates: \`${report.candidate_count}\``);
      if (report.best) {
        lines.push(
          `Best profile: \`${report.best.name}\` (R@k=${report.best.score.recall_at_k.toFixed(3)}, MRR@k=${report.best.score.mrr_at_k.toFixed(3)}, P@k=${report.best.score.precision_at_k.toFixed(3)})`
        );
      }
      lines.push('');
      lines.push('Report written to `docs/eval/latest/retrieval-tune.json`.');
      if (report.recommended_profile_yaml) {
        lines.push('');
        lines.push('Recommended profile block:');
        lines.push('```yaml');
        lines.push(report.recommended_profile_yaml);
        lines.push('```');
      }

      const doc = await vscode.workspace.openTextDocument({
        language: 'markdown',
        content: `${lines.join('\n')}\n`
      });
      await vscode.window.showTextDocument(doc, { preview: true });
      vscode.window.showInformationMessage('ContextOS: retrieval tuning completed.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.compareRetrievalReport', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine(
        '$ node scripts/check-retrieval-regression.mjs --baseline docs/eval/baselines/retrieval-baseline.json --report docs/eval/latest/retrieval-report.json --max-drop 0.03'
      );

      const args = buildRetrievalRegressionArgs();
      const res = await runProcess('node', args, root);

      if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
      if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());

      if (res.exitCode !== 0) {
        vscode.window.showErrorMessage(
          'ContextOS: retrieval report comparison failed. See output for details.'
        );
        return;
      }
      vscode.window.showInformationMessage('ContextOS: retrieval report comparison passed.');
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.runLocalPerfBench', async () => {
      const root = await getWorkspaceRoot();
      if (!root) {
        vscode.window.showErrorMessage('ContextOS: open a folder workspace first.');
        return;
      }

      const out = outChannel();
      out.show(true);
      out.appendLine(
        '$ cad perf bench --iterations 15 --warmup 5 --assert-p95 300 --json --out docs/eval/latest/perf-bench.json'
      );

      const args = buildPerfBenchArgs();
      const res = await runCad(root, args);

      if (res.exitCode !== 0) {
        if (res.stdout.trim().length > 0) out.appendLine(res.stdout.trimEnd());
        if (res.stderr.trim().length > 0) out.appendLine(res.stderr.trimEnd());
        showCadFailure('ContextOS: performance bench failed', res);
        return;
      }

      let report: {
        operations: Array<{ name: string; stats: { avg_ms: number; p95_ms: number } }>;
      };
      try {
        report = JSON.parse(res.stdout) as typeof report;
      } catch {
        out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage('ContextOS: failed to parse perf bench JSON.');
        return;
      }

      const summaryLines = ['ContextOS perf bench summary:'];
      for (const op of report.operations) {
        summaryLines.push(
          `${op.name}: avg=${op.stats.avg_ms.toFixed(2)}ms, p95=${op.stats.p95_ms.toFixed(2)}ms`
        );
      }
      vscode.window.showInformationMessage(summaryLines.join(' | '));
    })
  );
}

export function deactivate(): void {
  if (output) output.dispose();
}
