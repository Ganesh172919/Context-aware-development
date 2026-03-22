import { createHash, randomBytes } from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withFileLock } from '../shared/fileLock.js';
import { atomicWriteFile } from '../shared/atomicWrite.js';
import { createCloudClient } from '../cloud/cloudClient.js';
import { mergeCloudConfig, readCloudConfig, writeCloudConfig } from '../runtime/cloudConfig.js';
import { createRunnerClient } from '../runner/runnerClient.js';
import {
  readRunnerConfig,
  runnerConfigPath,
  writeRunnerConfig,
  type RunnerConfig
} from '../runner/runnerConfig.js';
import { waitForHttpOk } from './httpHealth.js';
import { isProcessAlive, killProcessTree } from './processTree.js';
import {
  localStackStatePath,
  readLocalStackState,
  writeLocalStackState,
  LocalStackBackendSchema,
  type LocalStackBackend,
  type LocalStackMode,
  type LocalStackProcess,
  type LocalStackState
} from './stackState.js';
import { supabaseStart, supabaseStatus, supabaseStop, type SupabaseStatus } from './supabase.js';

export type LocalStackUpOptions = {
  projectRoot: string;
  mode?: 'auto' | LocalStackMode;
  port?: number;
  resetSupabase?: boolean;
  startWorker?: boolean;
  startRunner?: boolean;
  installWebDeps?: boolean;
  quietForeground?: boolean;
};

export type LocalStackUpResult = {
  ok: boolean;
  mode: LocalStackMode;
  backend: LocalStackBackend;
  web_url?: string;
  supabase?: SupabaseStatus;
  processes: LocalStackProcess[];
  warnings: string[];
  error?: string;
};

export type LocalStackDownResult = {
  ok: boolean;
  stopped: string[];
  warnings: string[];
  error?: string;
};

export type LocalStackStatusResult = {
  ok: boolean;
  mode: LocalStackMode;
  backend: LocalStackBackend;
  web_url?: string;
  processes: Array<LocalStackProcess & { alive: boolean }>;
};

function nowIso(): string {
  return new Date().toISOString();
}

function sha256Hex(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

function npmCommand(): string {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

function resolveNpmInvocation(args: string[]): { command: string; args: string[] } {
  const npmCli = path.join(
    path.dirname(process.execPath),
    'node_modules',
    'npm',
    'bin',
    'npm-cli.js'
  );
  if (fsSync.existsSync(npmCli)) {
    return {
      command: process.execPath,
      args: [npmCli, ...args]
    };
  }

  return {
    command: npmCommand(),
    args
  };
}

function randomToken(prefix = 'contextos_internal_'): string {
  return `${prefix}${randomBytes(24).toString('hex')}`;
}

function resolveWebDir(projectRoot: string): string {
  return path.join(projectRoot, 'cloud', 'apps', 'web');
}

async function ensureWebDependencies(webDir: string, quiet = false): Promise<void> {
  const nodeModules = path.join(webDir, 'node_modules');
  try {
    const stat = await fs.stat(nodeModules);
    if (stat.isDirectory()) return;
  } catch {
    // Install below.
  }

  const invocation = resolveNpmInvocation(['install']);
  await runForegroundCommand({
    command: invocation.command,
    args: invocation.args,
    cwd: webDir,
    label: 'npm install',
    quiet
  });
}

async function runForegroundCommand(options: {
  command: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  label: string;
  quiet?: boolean;
}): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      stdio: options.quiet ? ['ignore', 'pipe', 'pipe'] : 'inherit',
      windowsHide: true
    });
    if (options.quiet) {
      child.stdout?.on('data', (chunk) => {
        stdout += chunk.toString();
      });
      child.stderr?.on('data', (chunk) => {
        stderr += chunk.toString();
      });
    }
    child.on('error', (error) => {
      reject(new Error(`${options.label} failed to start: ${error.message}`));
    });
    child.on('close', (code) => {
      if (code === 0) resolve();
      else {
        const captured = `${stderr}${stdout}`.trim();
        reject(
          new Error(
            captured.length > 0
              ? `${options.label} failed (exit=${String(code ?? 1)}): ${captured}`
              : `${options.label} failed (exit=${String(code ?? 1)})`
          )
        );
      }
    });
  });
}

async function ensureWebPredev(webDir: string, quiet = false): Promise<void> {
  const packageJsonPath = path.join(webDir, 'package.json');
  try {
    const raw = await fs.readFile(packageJsonPath, 'utf8');
    const parsed = JSON.parse(raw) as { scripts?: Record<string, string> };
    if (!parsed.scripts || typeof parsed.scripts.predev !== 'string') return;
  } catch {
    return;
  }

  const invocation = resolveNpmInvocation(['run', 'predev']);
  await runForegroundCommand({
    command: invocation.command,
    args: invocation.args,
    cwd: webDir,
    label: 'npm run predev',
    quiet
  });
}

async function writeWebEnvFile(options: {
  webDir: string;
  projectRoot: string;
  backend: LocalStackBackend;
  supabase?: SupabaseStatus;
  webUrl: string;
  internalToken: string;
}): Promise<string> {
  const envPath = path.join(options.webDir, '.env.local');
  const lines: string[] = [];
  const supabaseUrl = options.supabase?.apiUrl ?? 'http://127.0.0.1:54321';
  const anonKey = options.supabase?.anonKey ?? 'contextos-lite-anon-key';
  const serviceRoleKey = options.supabase?.serviceRoleKey ?? 'contextos-lite-service-role-key';
  lines.push(`# Generated by cad local up at ${nowIso()}`);
  lines.push('NEXT_PUBLIC_SUPABASE_URL=' + supabaseUrl);
  lines.push('NEXT_PUBLIC_SUPABASE_ANON_KEY=' + anonKey);
  lines.push('SUPABASE_SERVICE_ROLE_KEY=' + serviceRoleKey);
  lines.push('NEXT_PUBLIC_APP_URL=' + options.webUrl);
  lines.push('CONTEXTOS_DEV_MODE=1');
  lines.push('CONTEXTOS_LOCAL_BACKEND=' + options.backend);
  lines.push('CONTEXTOS_DEV_ORG_ID=00000000-0000-0000-0000-000000000001');
  lines.push('CONTEXTOS_INTERNAL_API_TOKEN=' + options.internalToken);
  lines.push('CONTEXTOS_PROJECT_ROOT=' + options.projectRoot);
  lines.push('');
  await atomicWriteFile(envPath, `${lines.join('\n')}\n`, { encoding: 'utf8' });
  return envPath;
}

function resolveWorkerInvocation(projectRoot: string): { command: string; args: string[] } {
  const jsPath = fileURLToPath(new URL('./workerLoop.js', import.meta.url));
  if (fsSync.existsSync(jsPath)) return { command: process.execPath, args: [jsPath] };

  const tsPath = fileURLToPath(new URL('./workerLoop.ts', import.meta.url));
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (fsSync.existsSync(tsxCli) && fsSync.existsSync(tsPath)) {
    return { command: process.execPath, args: [tsxCli, tsPath] };
  }

  throw new Error('Unable to resolve worker loop entrypoint (missing dist build and tsx).');
}

function resolveCadCliInvocation(projectRoot: string): { command: string; args: string[] } {
  const distCli = path.join(projectRoot, 'dist', 'cli.js');
  if (fsSync.existsSync(distCli)) return { command: process.execPath, args: [distCli] };

  const srcCli = path.join(projectRoot, 'src', 'cli.ts');
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (fsSync.existsSync(tsxCli) && fsSync.existsSync(srcCli)) {
    return { command: process.execPath, args: [tsxCli, srcCli] };
  }

  throw new Error('Unable to resolve cad CLI entrypoint (missing dist build and tsx).');
}

function resolveWebDevInvocation(
  projectRoot: string,
  port: number
): {
  command: string;
  args: string[];
} {
  const nextCandidates = [
    path.join(projectRoot, 'cloud', 'apps', 'web', 'node_modules', 'next', 'dist', 'bin', 'next'),
    path.join(projectRoot, 'node_modules', 'next', 'dist', 'bin', 'next')
  ];

  for (const candidate of nextCandidates) {
    if (fsSync.existsSync(candidate)) {
      return {
        command: process.execPath,
        args: [candidate, 'dev', '--port', String(port)]
      };
    }
  }

  return resolveNpmInvocation(['run', 'dev', '--', '--port', String(port)]);
}

async function spawnDetached(options: {
  name: string;
  command: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  logPath: string;
}): Promise<LocalStackProcess> {
  await fs.mkdir(path.dirname(options.logPath), { recursive: true });
  const logFd = fsSync.openSync(options.logPath, 'a');
  try {
    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', logFd, logFd]
    });

    const pid = await new Promise<number>((resolve, reject) => {
      child.once('error', reject);
      child.once('spawn', () => resolve(child.pid ?? -1));
    });

    child.unref();

    return {
      name: options.name,
      pid,
      cwd: options.cwd,
      command: [options.command, ...options.args].join(' '),
      started_at: nowIso(),
      log_path: options.logPath
    };
  } finally {
    fsSync.closeSync(logFd);
  }
}

function defaultRunnerName(): string {
  const host = os.hostname().trim();
  return `cad-local-runner-${host.length > 0 ? host : 'local'}`;
}

async function verifyProcessStayedAlive(pid: number, graceMs = 2000): Promise<boolean> {
  if (pid <= 0) return false;
  await new Promise((resolve) => setTimeout(resolve, graceMs));
  return isProcessAlive(pid);
}

async function writeRunnerBackupIfNeeded(options: {
  projectRoot: string;
  currentRaw: unknown;
}): Promise<void> {
  const backupDir = path.join(options.projectRoot, '.cad', 'local');
  await fs.mkdir(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, 'runner.backup.json');
  await atomicWriteFile(backupPath, `${JSON.stringify(options.currentRaw, null, 2)}\n`, {
    encoding: 'utf8'
  });
}

async function ensureLocalRunnerInitialized(options: {
  projectRoot: string;
  webUrl: string;
  projectId: string;
}): Promise<{ ok: true; config: RunnerConfig } | { ok: false; error: string }> {
  const existing = await readRunnerConfig({ projectRoot: options.projectRoot });
  const desiredUrl = options.webUrl.trim();
  const desiredProject = options.projectId.trim();

  if (existing && existing.cloud_url === desiredUrl && existing.project_id === desiredProject) {
    return { ok: true, config: existing };
  }

  const existingPath = runnerConfigPath(options.projectRoot);
  if (existing) {
    await writeRunnerBackupIfNeeded({ projectRoot: options.projectRoot, currentRaw: existing });
  } else if (fsSync.existsSync(existingPath)) {
    // Unparseable existing runner config: still back it up for safety.
    try {
      const raw = await fs.readFile(existingPath, 'utf8');
      await writeRunnerBackupIfNeeded({
        projectRoot: options.projectRoot,
        currentRaw: JSON.parse(raw) as unknown
      });
    } catch {
      // ignore
    }
  }

  try {
    const runnerClient = createRunnerClient({ baseUrl: desiredUrl, apiKey: 'dev' });
    const registered = await runnerClient.register({
      name: defaultRunnerName(),
      projectId: desiredProject,
      capabilities: {
        platform: process.platform,
        arch: process.arch,
        node: process.version
      }
    });

    const config: RunnerConfig = {
      schema_version: 1,
      cloud_url: desiredUrl,
      project_id: desiredProject,
      runner_id: registered.runner.id,
      runner_token: registered.runner_token.token,
      runner_name: registered.runner.name,
      created_at: nowIso(),
      mode: 'worktree',
      apply_patch_to_root: true,
      poll_interval_ms: 4000,
      heartbeat_interval_ms: 15_000,
      max_concurrent: 1
    };
    await writeRunnerConfig({ projectRoot: options.projectRoot, config });
    return { ok: true, config };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message };
  }
}

async function writeCloudBackupIfNeeded(options: {
  projectRoot: string;
  currentRaw: unknown;
}): Promise<void> {
  const backupDir = path.join(options.projectRoot, '.cad', 'local');
  await fs.mkdir(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, 'cloud.backup.json');
  await atomicWriteFile(backupPath, `${JSON.stringify(options.currentRaw, null, 2)}\n`, {
    encoding: 'utf8'
  });
}

async function ensureCloudProjectLinked(options: {
  projectRoot: string;
  webUrl: string;
}): Promise<{ ok: true; projectId: string } | { ok: false; error: string }> {
  const client = createCloudClient({ baseUrl: options.webUrl, apiKey: 'dev' });
  const repoName = path.basename(options.projectRoot);
  const name = repoName.trim().length > 0 ? repoName : 'local-project';

  let projectId: string | null = null;
  try {
    const projects = await client.listProjects();
    const existing = projects.find((p) => p.name === name);
    if (existing) projectId = existing.id;
  } catch {
    // ignore list errors and fall through to create
  }

  if (!projectId) {
    try {
      const created = await client.createProject(name);
      projectId = created.id;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, error: message };
    }
  }

  if (!projectId) {
    return { ok: false, error: 'Cloud project id was not returned by the local server.' };
  }

  const current = await readCloudConfig({ projectRoot: options.projectRoot });
  const resolvedCloudUrl = current?.cloud_url?.trim() ?? null;
  const resolvedApiKey = current?.api_key?.trim() ?? null;
  const needsBackup =
    resolvedCloudUrl !== null &&
    resolvedCloudUrl.length > 0 &&
    resolvedCloudUrl !== options.webUrl &&
    resolvedApiKey !== null &&
    resolvedApiKey.length > 0 &&
    resolvedApiKey !== 'dev';

  if (needsBackup) {
    await writeCloudBackupIfNeeded({
      projectRoot: options.projectRoot,
      currentRaw: current
    });
  }

  const config = mergeCloudConfig(current, {
    cloud_url: options.webUrl,
    api_key: 'dev',
    project_id: projectId
  });
  await writeCloudConfig({ projectRoot: options.projectRoot, config });
  return { ok: true, projectId };
}

type SupabaseLocalStateV1 = {
  schema_version: 1;
  initialized_at: string;
  migrations_sha256: string;
};

function supabaseLocalStatePath(projectRoot: string): string {
  return path.join(projectRoot, '.cad', 'local', 'supabase.state.json');
}

async function computeSupabaseMigrationsSha(projectRoot: string): Promise<string> {
  const migrationsDir = path.join(projectRoot, 'cloud', 'supabase', 'migrations');
  let entries: Array<{ name: string; isFile: boolean }> = [];
  try {
    entries = (await fs.readdir(migrationsDir, { withFileTypes: true })).map((e) => ({
      name: e.name,
      isFile: e.isFile()
    }));
  } catch {
    return sha256Hex('missing-migrations-dir');
  }

  const files = entries
    .filter((e) => e.isFile && e.name.endsWith('.sql'))
    .map((e) => e.name)
    .sort();

  const parts: string[] = [];
  for (const file of files) {
    const full = path.join(migrationsDir, file);
    const content = await fs.readFile(full, 'utf8').catch(() => '');
    parts.push(`-- ${file}\n${content}\n`);
  }

  return sha256Hex(parts.join('\n'));
}

async function readSupabaseLocalState(statePath: string): Promise<SupabaseLocalStateV1 | null> {
  try {
    const raw = await fs.readFile(statePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<SupabaseLocalStateV1>;
    if (parsed.schema_version !== 1) return null;
    if (typeof parsed.migrations_sha256 !== 'string') return null;
    if (typeof parsed.initialized_at !== 'string') return null;
    return {
      schema_version: 1,
      initialized_at: parsed.initialized_at,
      migrations_sha256: parsed.migrations_sha256
    };
  } catch {
    return null;
  }
}

async function writeSupabaseLocalState(
  statePath: string,
  state: SupabaseLocalStateV1
): Promise<void> {
  await fs.mkdir(path.dirname(statePath), { recursive: true });
  await atomicWriteFile(statePath, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8' });
}

async function resolveSupabaseResetDecision(options: {
  projectRoot: string;
  forced?: boolean;
}): Promise<{ reset: boolean; statePath: string; migrationsSha: string }> {
  const statePath = supabaseLocalStatePath(options.projectRoot);
  const migrationsSha = await computeSupabaseMigrationsSha(options.projectRoot);
  if (options.forced) return { reset: true, statePath, migrationsSha };

  const current = await readSupabaseLocalState(statePath);
  if (!current) return { reset: true, statePath, migrationsSha };
  if (current.migrations_sha256 !== migrationsSha) return { reset: true, statePath, migrationsSha };
  return { reset: false, statePath, migrationsSha };
}

function backendFromMode(mode: LocalStackMode): LocalStackBackend {
  return mode === 'lite' ? 'lite' : 'supabase';
}

export async function localStackUp(options: LocalStackUpOptions): Promise<LocalStackUpResult> {
  const projectRoot = options.projectRoot;
  const webDir = resolveWebDir(projectRoot);
  const warnings: string[] = [];

  const statePath = localStackStatePath(projectRoot);
  return await withFileLock(statePath, async () => {
    const requestedMode: LocalStackMode = options.mode === 'lite' ? 'lite' : 'full';
    const backend = backendFromMode(requestedMode);
    const port = options.port ?? 3000;
    const startWorker = options.startWorker ?? true;
    const startRunner = options.startRunner ?? true;
    const installWebDeps = options.installWebDeps ?? true;
    const quietForeground = options.quietForeground ?? false;

    try {
      await fs.access(webDir);
    } catch {
      return {
        ok: false,
        mode: requestedMode,
        backend,
        processes: [],
        warnings,
        error: `Cloud web app not found at ${path.relative(projectRoot, webDir)}`
      };
    }

    const desiredWebUrl = `http://localhost:${port}`;
    if (options.resetSupabase !== true) {
      const existing = await readLocalStackState(projectRoot);
      const processes = existing?.processes ?? [];
      const allAlive = processes.length > 0 && processes.every((proc) => isProcessAlive(proc.pid));
      if (existing?.web_url && allAlive) {
        const healthy = await waitForHttpOk(`${existing.web_url}/api/v1/ping`, {
          timeoutMs: 1500,
          intervalMs: 200
        });
        if (healthy && existing.mode === requestedMode) {
          const sb =
            existing.backend === 'supabase'
              ? await supabaseStatus({ projectRoot }).catch(() => null)
              : null;
          if (existing.web_url !== desiredWebUrl) {
            warnings.push(
              `Local stack already running at ${existing.web_url} (requested ${desiredWebUrl}).`
            );
          }
          return {
            ok: true,
            mode: existing.mode,
            backend: existing.backend,
            web_url: existing.web_url,
            ...(sb && sb.ok ? { supabase: sb.status } : {}),
            processes,
            warnings
          };
        }
      }
    }

    const stale = await readLocalStackState(projectRoot);
    const staleProcs = stale?.processes ?? [];
    for (const proc of staleProcs) {
      if (!isProcessAlive(proc.pid)) continue;
      const ok = await killProcessTree(proc.pid, { cwd: projectRoot });
      if (!ok) warnings.push(`Failed to stop stale process ${proc.name} pid=${proc.pid}`);
    }
    if (staleProcs.length > 0) {
      await writeLocalStackState(projectRoot, {
        schema_version: 1,
        updated_at: nowIso(),
        mode: stale?.mode ?? requestedMode,
        backend: stale?.backend ?? backendFromMode(stale?.mode ?? requestedMode),
        ...(stale?.web_url ? { web_url: stale.web_url } : {}),
        processes: []
      });
    }

    let supabaseInfo: SupabaseStatus | undefined;
    if (requestedMode === 'full') {
      const resetDecision = await resolveSupabaseResetDecision({
        projectRoot,
        forced: options.resetSupabase === true
      });
      const supabaseResult = await supabaseStart({
        projectRoot,
        reset: resetDecision.reset
      });
      if (!supabaseResult.ok) {
        return {
          ok: false,
          mode: requestedMode,
          backend,
          processes: [],
          warnings,
          error: supabaseResult.error
        };
      }
      supabaseInfo = supabaseResult.status;
      if (supabaseResult.resetApplied) {
        await writeSupabaseLocalState(resetDecision.statePath, {
          schema_version: 1,
          initialized_at: nowIso(),
          migrations_sha256: resetDecision.migrationsSha
        });
      } else {
        const existing = await readSupabaseLocalState(resetDecision.statePath);
        if (!existing) {
          await writeSupabaseLocalState(resetDecision.statePath, {
            schema_version: 1,
            initialized_at: nowIso(),
            migrations_sha256: resetDecision.migrationsSha
          });
        }
      }
    }

    const internalToken = randomToken();
    const webUrl = desiredWebUrl;
    await writeWebEnvFile({
      webDir,
      projectRoot,
      backend,
      ...(supabaseInfo ? { supabase: supabaseInfo } : {}),
      webUrl,
      internalToken
    });

    if (installWebDeps) {
      await ensureWebDependencies(webDir, quietForeground);
    }
    await ensureWebPredev(webDir, quietForeground);

    const nextLogPath = path.join(projectRoot, '.cad', 'local', 'cloud-web.log');
    const webInvocation = resolveWebDevInvocation(projectRoot, port);
    let next: LocalStackProcess;
    try {
      next = await spawnDetached({
        name: 'cloud_web',
        command: webInvocation.command,
        args: webInvocation.args,
        cwd: webDir,
        env: {
          ...process.env,
          PORT: String(port),
          CONTEXTOS_INTERNAL_API_TOKEN: internalToken
        },
        logPath: nextLogPath
      });
    } catch (error) {
      return {
        ok: false,
        mode: requestedMode,
        backend,
        processes: [],
        warnings,
        error:
          'Failed to start cloud web process: ' +
          (error instanceof Error ? error.message : String(error))
      };
    }
    if (next.pid <= 0) {
      return {
        ok: false,
        mode: requestedMode,
        backend,
        processes: [],
        warnings,
        error: 'Failed to start cloud web process.'
      };
    }

    const healthy = await waitForHttpOk(`${webUrl}/api/v1/ping`, { timeoutMs: 45_000 });
    if (!healthy) {
      await killProcessTree(next.pid, { cwd: projectRoot });
      return {
        ok: false,
        mode: requestedMode,
        backend,
        processes: [],
        warnings,
        error: `Cloud web did not become healthy at ${webUrl} within timeout.`
      };
    }

    const processes: LocalStackProcess[] = [next];

    if (requestedMode === 'full') {
      const linked = await ensureCloudProjectLinked({ projectRoot, webUrl });
      if (!linked.ok) {
        warnings.push(`Failed to link local Cloud project: ${linked.error}`);
      }

      if (startWorker) {
        const workerLogPath = path.join(projectRoot, '.cad', 'local', 'cloud-worker.log');
        const workerInvocation = resolveWorkerInvocation(projectRoot);
        let worker: LocalStackProcess | null = null;
        try {
          worker = await spawnDetached({
            name: 'cloud_worker',
            command: workerInvocation.command,
            args: workerInvocation.args,
            cwd: projectRoot,
            env: {
              ...process.env,
              CAD_LOCAL_WEB_URL: webUrl,
              CONTEXTOS_INTERNAL_API_TOKEN: internalToken
            },
            logPath: workerLogPath
          });
        } catch (error) {
          warnings.push(
            'Failed to start cloud worker loop: ' +
              (error instanceof Error ? error.message : String(error))
          );
        }
        if (worker && worker.pid > 0) processes.push(worker);
        else if (!worker) {
          // warning already recorded above
        } else {
          warnings.push('Failed to start cloud worker loop.');
        }
        if (worker && worker.pid > 0 && !(await verifyProcessStayedAlive(worker.pid))) {
          warnings.push('Cloud worker exited during startup. Check .cad/local/cloud-worker.log.');
        }
      }

      if (startRunner && linked.ok) {
        const initialized = await ensureLocalRunnerInitialized({
          projectRoot,
          webUrl,
          projectId: linked.projectId
        });
        if (!initialized.ok) {
          warnings.push(`Failed to initialize local runner: ${initialized.error}`);
        } else {
          const runnerLogPath = path.join(projectRoot, '.cad', 'local', 'runner.log');
          const cadInvocation = resolveCadCliInvocation(projectRoot);
          let runner: LocalStackProcess | null = null;
          try {
            runner = await spawnDetached({
              name: 'runner',
              command: cadInvocation.command,
              args: [...cadInvocation.args, 'runner', 'start'],
              cwd: projectRoot,
              env: {
                ...process.env,
                CAD_PROJECT_ROOT: projectRoot
              },
              logPath: runnerLogPath
            });
          } catch (error) {
            warnings.push(
              'Failed to start local runner daemon: ' +
                (error instanceof Error ? error.message : String(error))
            );
          }
          if (runner && runner.pid > 0) processes.push(runner);
          else if (!runner) {
            // warning already recorded above
          } else {
            warnings.push('Failed to start local runner daemon.');
          }
          if (runner && runner.pid > 0 && !(await verifyProcessStayedAlive(runner.pid))) {
            warnings.push('Runner exited during startup. Check .cad/local/runner.log.');
          }
        }
      }
    }

    const state: LocalStackState = {
      schema_version: 1,
      updated_at: nowIso(),
      mode: requestedMode,
      backend,
      web_url: webUrl,
      processes
    };
    await writeLocalStackState(projectRoot, state);

    return {
      ok: true,
      mode: requestedMode,
      backend,
      web_url: webUrl,
      ...(supabaseInfo ? { supabase: supabaseInfo } : {}),
      processes,
      warnings
    };
  });
}

export async function localStackDown(options: {
  projectRoot: string;
  stopSupabase?: boolean;
}): Promise<LocalStackDownResult> {
  const warnings: string[] = [];
  const stopped: string[] = [];
  const statePath = localStackStatePath(options.projectRoot);

  return await withFileLock(statePath, async () => {
    const current = await readLocalStackState(options.projectRoot);
    const processes = current?.processes ?? [];

    for (const proc of processes) {
      if (!isProcessAlive(proc.pid)) {
        stopped.push(`${proc.name} (already stopped)`);
        continue;
      }
      const ok = await killProcessTree(proc.pid, { cwd: options.projectRoot });
      if (ok) stopped.push(proc.name);
      else warnings.push(`Failed to stop ${proc.name} pid=${proc.pid}`);
    }

    if ((options.stopSupabase ?? true) && current?.backend === 'supabase') {
      const stop = await supabaseStop({ projectRoot: options.projectRoot });
      if (!stop.ok) warnings.push(stop.error);
      else stopped.push('supabase');
    }

    const next: LocalStackState = {
      schema_version: 1,
      updated_at: nowIso(),
      mode: current?.mode ?? 'full',
      backend: current?.backend ?? 'supabase',
      web_url: current?.web_url,
      processes: []
    };
    await writeLocalStackState(options.projectRoot, next);

    return { ok: true, stopped, warnings };
  });
}

export async function localStackStatus(options: {
  projectRoot: string;
}): Promise<LocalStackStatusResult> {
  const current = await readLocalStackState(options.projectRoot);
  const mode = current?.mode ?? 'full';
  const backend = LocalStackBackendSchema.parse(current?.backend ?? backendFromMode(mode));
  const processes = (current?.processes ?? []).map((entry) => ({
    ...entry,
    alive: isProcessAlive(entry.pid)
  }));
  return {
    ok: true,
    mode,
    backend,
    ...(current?.web_url ? { web_url: current.web_url } : {}),
    processes
  };
}
