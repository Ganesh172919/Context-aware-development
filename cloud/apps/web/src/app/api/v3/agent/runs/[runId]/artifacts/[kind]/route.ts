export const runtime = 'nodejs';

import { createHash } from 'crypto';
import { gunzipSync } from 'zlib';
import { handleApiV3 } from '@/lib/api/v3Handler';
import { logEvent } from '@/lib/obs/logger';

type ArtifactKind = 'patch.diff' | 'evidence.json';

function asArtifactKind(value: string): ArtifactKind | null {
  const normalized = value.trim();
  if (normalized === 'patch.diff') return 'patch.diff';
  if (normalized === 'evidence.json') return 'evidence.json';
  return null;
}

function parseAttempt(value: string | null): number {
  if (!value) return 1;
  const n = Number(value);
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(20, Math.floor(n)));
}

function contentTypeFor(kind: ArtifactKind): string {
  if (kind === 'patch.diff') return 'text/plain; charset=utf-8';
  return 'application/json; charset=utf-8';
}

function sha256Hex(buffer: Buffer): string {
  return createHash('sha256').update(buffer).digest('hex');
}

export async function GET(
  request: Request,
  context: { params: Promise<{ runId: string; kind: string }> }
): Promise<Response> {
  const { runId, kind: rawKind } = await context.params;
  const kind = asArtifactKind(rawKind);
  if (!kind) return Response.json({ error: 'Invalid artifact kind' }, { status: 400 });

  const url = new URL(request.url);
  const attempt = parseAttempt(url.searchParams.get('attempt'));

  return await handleApiV3(
    request,
    {
      endpoint: 'v3.agent_runs.artifacts.get',
      allowSessionAuth: true
    },
    async (ctx) => {
      const { data: run, error: runError } = await ctx.admin
        .from('agent_runs')
        .select('id,org_id,project_id')
        .eq('id', runId)
        .eq('org_id', ctx.auth.orgId)
        .maybeSingle();
      if (runError) throw new Error(runError.message);
      if (!run) return Response.json({ error: 'Run not found' }, { status: 404 });

      const { data: artifact, error: artifactError } = await ctx.admin
        .from('run_artifacts')
        .select('kind,storage_path,sha256,size_bytes')
        .eq('run_id', runId)
        .eq('attempt', attempt)
        .eq('kind', kind)
        .maybeSingle();
      if (artifactError) throw new Error(artifactError.message);
      if (!artifact) {
        return Response.json(
          { error: 'Artifact not found', kind, attempt },
          { status: 404 }
        );
      }

      const storagePath = String((artifact as any).storage_path ?? '').trim();
      if (!storagePath) {
        return Response.json({ error: 'Artifact not found' }, { status: 404 });
      }

      const download = await ctx.admin.storage.from('run-artifacts').download(storagePath);
      if (download.error || !download.data) {
        throw new Error(download.error?.message ?? 'Unable to download artifact');
      }

      const gz = Buffer.from(await download.data.arrayBuffer());
      let buf: Buffer;
      try {
        buf = Buffer.from(gunzipSync(gz));
      } catch {
        // If storage contains raw bytes for some reason, serve them as-is.
        buf = gz;
      }

      const expectedSha = String((artifact as any).sha256 ?? '').trim().toLowerCase();
      if (expectedSha) {
        const actualSha = sha256Hex(buf).trim().toLowerCase();
        if (actualSha !== expectedSha) {
          logEvent('error', 'run_artifact_integrity_mismatch', {
            request_id: ctx.requestId,
            run_id: runId,
            kind,
            attempt,
            expected_sha256: expectedSha,
            actual_sha256: actualSha
          });

          // Best-effort abuse signal for investigation/alerting.
          try {
            await ctx.admin.from('abuse_signals').insert({
              org_id: ctx.auth.orgId,
              signal_type: 'artifact_integrity_mismatch',
              severity: 'high',
              details: {
                run_id: runId,
                kind,
                attempt,
                expected_sha256: expectedSha,
                actual_sha256: actualSha
              },
              resolved: false,
              created_at: ctx.now.toISOString()
            });
          } catch {
            // ignore
          }

          return Response.json({ error: 'Artifact integrity check failed' }, { status: 500 });
        }
      }

      const headers = new Headers();
      headers.set('content-type', contentTypeFor(kind));
      headers.set('cache-control', 'private, no-store');
      headers.set('x-contextos-run-id', runId);
      headers.set('x-contextos-artifact-kind', kind);
      headers.set('x-contextos-artifact-attempt', String(attempt));

      const sha = String((artifact as any).sha256 ?? '').trim();
      if (sha) headers.set('x-contextos-artifact-sha256', sha);
      const size = Number((artifact as any).size_bytes ?? 0);
      if (Number.isFinite(size) && size > 0) headers.set('x-contextos-artifact-size', String(size));

      return new Response(buf.toString('utf8'), { status: 200, headers });
    }
  );
}
