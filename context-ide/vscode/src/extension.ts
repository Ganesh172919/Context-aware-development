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
import {
  buildPerfBenchArgs,
  buildProfiledContextPackageArgs,
  buildRetrievalEvalArgs,
  buildRetrievalRegressionArgs,
  buildRetrievalTuneArgs,
  formatCadFailureMessage,
  type ProcessResult
} from './cliInterop';

type CadInvocation = { command: string; args: string[] };

type ContextUnit = {
  id: string;
  type: string;
  scope: { level: string };
  validity: { state: string };
  statement: string;
  __meta?: { file: string };
};

type GoalEntry = {
  id: string;
  status: string;
  statement: string;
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

function getWorkspaceRoot(): string | undefined {
  return vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function resolveCad(workspaceRoot: string): Promise<CadInvocation> {
  const configured = vscode.workspace.getConfiguration('contextos').get<string>('cadCommand');
  if (configured && configured.trim().length > 0) {
    return { command: configured.trim(), args: [] };
  }

  const distCli = path.join(workspaceRoot, 'dist', 'cli.js');
  if (await pathExists(distCli)) {
    return { command: 'node', args: [distCli] };
  }

  const binDir = path.join(workspaceRoot, 'node_modules', '.bin');
  const candidates =
    process.platform === 'win32' ? ['cad.cmd', 'cad.ps1', 'cad.exe', 'cad'] : ['cad'];
  for (const name of candidates) {
    const candidate = path.join(binDir, name);
    if (await pathExists(candidate)) {
      return { command: candidate, args: [] };
    }
  }

  throw new Error(
    'cad CLI not found in this workspace. Run `npm install` and `npm run build`, or set `contextos.cadCommand` in settings.'
  );
}

async function runCad(workspaceRoot: string, cadArgs: string[]): Promise<ProcessResult> {
  const cad = await resolveCad(workspaceRoot);
  return runProcess(cad.command, [...cad.args, ...cadArgs], workspaceRoot);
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
    const root = getWorkspaceRoot();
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
  const goalWatcher = vscode.workspace.createFileSystemWatcher(
    '**/agent-cognition-research/registries/goals_registry.md'
  );
  goalWatcher.onDidChange(() => void updateGoalStatus());
  goalWatcher.onDidCreate(() => void updateGoalStatus());
  goalWatcher.onDidDelete(() => void updateGoalStatus());
  context.subscriptions.push(goalWatcher);

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.runInvariantCheck', async () => {
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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

      let units: ContextUnit[];
      try {
        units = JSON.parse(res.stdout) as ContextUnit[];
      } catch {
        out.appendLine(res.stdout.trimEnd());
        vscode.window.showErrorMessage(
          'ContextOS: failed to parse search results (expected JSON).'
        );
        return;
      }

      if (units.length === 0) {
        vscode.window.showInformationMessage('ContextOS: no context units matched.');
        return;
      }

      type ContextUnitPickItem = vscode.QuickPickItem & { unit: ContextUnit };
      const items: ContextUnitPickItem[] = units.map((u) => ({
        label: `${u.id} - ${u.type} (${u.scope.level}, ${u.validity.state})`,
        description: u.statement.split(/\r?\n/)[0],
        detail: u.__meta?.file,
        unit: u
      }));

      const picked = await vscode.window.showQuickPick<ContextUnitPickItem>(items, {
        matchOnDescription: true,
        matchOnDetail: true,
        placeHolder: 'Select a context unit to open its file'
      });

      if (!picked?.unit.__meta?.file) return;
      await openFile(picked.unit.__meta.file);
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('contextos.showMetrics', async () => {
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
      const root = getWorkspaceRoot();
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
