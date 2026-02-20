import path from 'node:path';
import { execShell } from './exec.js';

export type SupabaseStatus = {
  apiUrl: string;
  anonKey: string;
  serviceRoleKey: string;
};

function sanitizeStatusValue(value: string): string {
  return value.trim().replace(/^['"]|['"]$/g, '');
}

function parseStatusText(raw: string): SupabaseStatus | null {
  const apiUrlMatch = raw.match(/(?:API URL|API):\s*(https?:\/\/[^\s]+)/i);
  const anonMatch = raw.match(/(?:anon key|anon_key|ANON_KEY):\s*([^\s]+)/i);
  const serviceRoleMatch = raw.match(
    /(?:service_role key|service_role_key|SERVICE_ROLE_KEY):\s*([^\s]+)/i
  );
  const apiUrl = apiUrlMatch?.[1] ? sanitizeStatusValue(apiUrlMatch[1]) : '';
  const anonKey = anonMatch?.[1] ? sanitizeStatusValue(anonMatch[1]) : '';
  const serviceRoleKey = serviceRoleMatch?.[1] ? sanitizeStatusValue(serviceRoleMatch[1]) : '';
  if (!apiUrl || !anonKey || !serviceRoleKey) return null;
  return { apiUrl, anonKey, serviceRoleKey };
}

export async function supabaseStart(options: {
  projectRoot: string;
  reset?: boolean;
}): Promise<
  { ok: true; status: SupabaseStatus; resetApplied: boolean } | { ok: false; error: string }
> {
  const cwd = path.join(options.projectRoot, 'cloud', 'supabase');

  const start = await execShell('npx supabase start', { cwd, timeoutMs: 10 * 60 * 1000 });
  if (!start.ok) {
    return {
      ok: false,
      error:
        start.stderr.trim() ||
        start.stdout.trim() ||
        `supabase start failed (exit=${start.exitCode})`
    };
  }

  if (options.reset) {
    const reset = await execShell('npx supabase db reset', { cwd, timeoutMs: 10 * 60 * 1000 });
    if (!reset.ok) {
      return {
        ok: false,
        error:
          reset.stderr.trim() ||
          reset.stdout.trim() ||
          `supabase db reset failed (exit=${reset.exitCode})`
      };
    }
  }

  const status = await supabaseStatus({ projectRoot: options.projectRoot });
  if (!status.ok) return status;
  return { ok: true, status: status.status, resetApplied: Boolean(options.reset) };
}

export async function supabaseStop(options: {
  projectRoot: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const cwd = path.join(options.projectRoot, 'cloud', 'supabase');
  const stop = await execShell('npx supabase stop', { cwd, timeoutMs: 10 * 60 * 1000 });
  if (!stop.ok) {
    return {
      ok: false,
      error:
        stop.stderr.trim() || stop.stdout.trim() || `supabase stop failed (exit=${stop.exitCode})`
    };
  }
  return { ok: true };
}

export async function supabaseStatus(options: {
  projectRoot: string;
}): Promise<{ ok: true; status: SupabaseStatus } | { ok: false; error: string }> {
  const cwd = path.join(options.projectRoot, 'cloud', 'supabase');

  const json = await execShell('npx supabase status --output json', { cwd, timeoutMs: 60_000 });
  if (json.ok) {
    try {
      const parsed = JSON.parse(json.stdout) as Record<string, unknown>;
      const apiUrl = typeof parsed.api_url === 'string' ? parsed.api_url : '';
      const anonKey = typeof parsed.anon_key === 'string' ? parsed.anon_key : '';
      const serviceRoleKey =
        typeof parsed.service_role_key === 'string' ? parsed.service_role_key : '';
      if (apiUrl && anonKey && serviceRoleKey) {
        return {
          ok: true,
          status: {
            apiUrl: apiUrl.trim(),
            anonKey: anonKey.trim(),
            serviceRoleKey: serviceRoleKey.trim()
          }
        };
      }
    } catch {
      // Fall back to text parsing.
    }
  }

  const text = await execShell('npx supabase status', { cwd, timeoutMs: 60_000 });
  if (!text.ok) {
    return {
      ok: false,
      error:
        text.stderr.trim() || text.stdout.trim() || `supabase status failed (exit=${text.exitCode})`
    };
  }
  const parsed = parseStatusText(`${text.stdout}\n${text.stderr}`);
  if (!parsed) {
    return { ok: false, error: 'Failed to parse supabase status output.' };
  }
  return { ok: true, status: parsed };
}
