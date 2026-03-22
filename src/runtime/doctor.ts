import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { execShell } from '../local/exec.js';

export type DoctorCheckStatus = 'ok' | 'warn' | 'fail';

export type DoctorCheck = {
  id: string;
  name: string;
  status: DoctorCheckStatus;
  detail: string;
  remediation?: string;
};

export type DoctorReport = {
  ok: boolean;
  generated_at: string;
  project_root: string;
  summary: {
    ok: number;
    warn: number;
    fail: number;
  };
  checks: DoctorCheck[];
};

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function checkCommand(
  command: string,
  args = '--version'
): Promise<{
  ok: boolean;
  detail: string;
}> {
  const result = await execShell(`${command} ${args}`, {
    cwd: process.cwd(),
    timeoutMs: 15_000
  });
  const detail = (result.stdout || result.stderr || '').trim();
  return {
    ok: result.ok,
    detail: detail.length > 0 ? detail : `command=${command}`
  };
}

async function checkSupabaseCli(): Promise<{ ok: boolean; detail: string }> {
  const direct = await checkCommand('supabase');
  if (direct.ok) {
    return {
      ok: true,
      detail: direct.detail
    };
  }

  const npx = await checkCommand(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    'supabase --version'
  );
  if (npx.ok) {
    return {
      ok: true,
      detail: `Resolved via npx: ${npx.detail}`
    };
  }

  return {
    ok: false,
    detail: [direct.detail, npx.detail].filter(Boolean).join('\n')
  };
}

async function checkDockerReady(): Promise<{ ok: boolean; detail: string }> {
  const cli = await checkCommand('docker');
  if (!cli.ok) return cli;

  const daemonVersion = await checkCommand('docker', 'info --format "{{json .ServerVersion}}"');
  const normalizedDaemonVersion = daemonVersion.detail.replaceAll('"', '').trim();
  if (daemonVersion.ok && normalizedDaemonVersion.length > 0) {
    return {
      ok: true,
      detail: `CLI: ${cli.detail}\nEngine: ${normalizedDaemonVersion}`
    };
  }

  const daemonInfo = await checkCommand('docker', 'info');
  const daemonDetail =
    daemonInfo.detail.trim().length > 0 ? daemonInfo.detail : daemonVersion.detail;

  return {
    ok: false,
    detail: `CLI: ${cli.detail}\nEngine: ${daemonDetail}`
  };
}

function parseNodeMajor(version: string): number {
  const match = version.trim().match(/^v?(\d+)/);
  return match ? Number(match[1]) : 0;
}

function summarize(checks: DoctorCheck[]): DoctorReport['summary'] {
  return checks.reduce(
    (acc, check) => {
      acc[check.status] += 1;
      return acc;
    },
    { ok: 0, warn: 0, fail: 0 }
  );
}

export async function runDoctor(options: {
  projectRoot: string;
  includeLocalStackPrereqs?: boolean;
  includePython?: boolean;
}): Promise<DoctorReport> {
  const checks: DoctorCheck[] = [];

  const nodeMajor = parseNodeMajor(process.version);
  checks.push({
    id: 'node',
    name: 'Node.js runtime',
    status: nodeMajor >= 20 ? 'ok' : 'fail',
    detail: process.version,
    ...(nodeMajor >= 20 ? {} : { remediation: 'Install Node.js 20 or newer.' })
  });

  const git = await checkCommand('git');
  checks.push({
    id: 'git',
    name: 'Git CLI',
    status: git.ok ? 'ok' : 'fail',
    detail: git.detail,
    ...(git.ok ? {} : { remediation: 'Install Git for staged local-agent workflows.' })
  });

  const npm = await checkCommand(process.platform === 'win32' ? 'npm.cmd' : 'npm');
  checks.push({
    id: 'npm',
    name: 'npm CLI',
    status: npm.ok ? 'ok' : 'fail',
    detail: npm.detail,
    ...(npm.ok ? {} : { remediation: 'Install npm or use a Node distribution that bundles it.' })
  });

  const packageJson = path.join(options.projectRoot, 'package.json');
  checks.push({
    id: 'package-json',
    name: 'Root package manifest',
    status: (await fileExists(packageJson)) ? 'ok' : 'fail',
    detail: packageJson,
    remediation: 'Run doctor from the project root or restore package.json.'
  });

  const projectManifest = path.join(options.projectRoot, '.cad', 'project.json');
  checks.push({
    id: 'project-manifest',
    name: 'ContextOS project manifest',
    status: (await fileExists(projectManifest)) ? 'ok' : 'warn',
    detail: projectManifest,
    remediation: 'Run `cad init --no-index` if the project has not been bootstrapped yet.'
  });

  const secretsTemplate = path.join(options.projectRoot, '.cad', 'secrets.example.json');
  checks.push({
    id: 'secrets-template',
    name: 'Secrets template',
    status: (await fileExists(secretsTemplate)) ? 'ok' : 'warn',
    detail: secretsTemplate,
    remediation:
      'Restore `.cad/secrets.example.json` so local providers can be configured consistently.'
  });

  const webEnvExample = path.join(options.projectRoot, 'cloud', 'apps', 'web', '.env.example');
  checks.push({
    id: 'cloud-env-example',
    name: 'Cloud web env template',
    status: (await fileExists(webEnvExample)) ? 'ok' : 'warn',
    detail: webEnvExample,
    remediation: 'Restore `cloud/apps/web/.env.example` for reproducible local Cloud bootstraps.'
  });

  const supabaseConfig = path.join(options.projectRoot, 'cloud', 'supabase', 'config.toml');
  checks.push({
    id: 'supabase-config',
    name: 'Supabase local config',
    status: (await fileExists(supabaseConfig)) ? 'ok' : 'warn',
    detail: supabaseConfig,
    remediation: 'Restore `cloud/supabase/config.toml` for `cad local up`.'
  });

  if (options.includeLocalStackPrereqs) {
    const docker = await checkDockerReady();
    checks.push({
      id: 'docker',
      name: 'Docker Desktop / engine',
      status: docker.ok ? 'ok' : 'fail',
      detail: docker.detail,
      remediation:
        'Install Docker Desktop and make sure the Docker engine is running before `cad local up`.'
    });

    const supabase = await checkSupabaseCli();
    checks.push({
      id: 'supabase',
      name: 'Supabase CLI (global or npx)',
      status: supabase.ok ? 'ok' : 'fail',
      detail: supabase.detail,
      remediation:
        'Install the Supabase CLI or allow `npx supabase` to resolve it so `cad local up` can boot the database stack.'
    });
  }

  if (options.includePython ?? true) {
    const python = await checkCommand('python');
    checks.push({
      id: 'python',
      name: 'Python runtime',
      status: python.ok ? 'ok' : 'warn',
      detail: python.detail,
      remediation: 'Install Python 3.11+ if you need the labs runtime smoke tests.'
    });
  }

  const summary = summarize(checks);
  return {
    ok: summary.fail === 0,
    generated_at: new Date().toISOString(),
    project_root: options.projectRoot,
    summary,
    checks
  };
}
