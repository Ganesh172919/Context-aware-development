/**
 * ContextOS VS Code extension (scaffold).
 *
 * This extension is intentionally a thin UX wrapper around the `cad` CLI:
 * - It resolves the CLI location (configured vs local `dist/cli.js` vs `node_modules/.bin`).
 * - It runs `cad` commands via `child_process.spawn`.
 * - It renders results in VS Code (lists, quick picks, messages, documents).
 *
 * Why shell out instead of importing the SDK?
 * - Keeps one “source of truth” for parsing/validation/invariants (the CLI).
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

async function runCad(
  workspaceRoot: string,
  cadArgs: string[]
): Promise<{ stdout: string; stderr: string; exitCode: number }> {
  const cad = await resolveCad(workspaceRoot);

  return await new Promise((resolve) => {
    const child = spawn(cad.command, [...cad.args, ...cadArgs], {
      cwd: workspaceRoot,
      shell: false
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

export function activate(context: vscode.ExtensionContext): void {
  const goalStatus = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  goalStatus.text = 'ContextOS: Goals …';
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
}

export function deactivate(): void {
  if (output) output.dispose();
}
