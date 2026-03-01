import { z } from 'zod';
import { writeAuditEvent } from '@/lib/api/audit';
import { monthBucketUtc } from '@/lib/api/usageCost';
import { handleApiV2, type ApiV2AuthedContext } from '@/lib/api/v2Handler';
import { handleApiV3 } from '@/lib/api/v3Handler';
import { getEnvConfig } from '@/lib/config/env';
import { computeArtifactHash, signPluginArtifact } from '@/lib/domain/plugins/pluginSigning';
import {
  validatePluginManifest,
  type PluginManifest
} from '@/lib/domain/plugins/pluginValidation';

export type PluginsApiVersion = 'v2' | 'v3';

const MAX_PLUGIN_ARTIFACT_BYTES = 2_000_000;

const CreatePluginBody = z
  .object({
    name: z
      .string()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9][a-z0-9-_]{1,79}$/i, 'Expected slug-like plugin name'),
    version: z
      .string()
      .min(1)
      .max(32)
      .regex(/^\d+\.\d+\.\d+(?:[-+][a-z0-9.-]+)?$/i, 'Expected semver-like version'),
    visibility: z.enum(['private', 'public']).default('private'),
    description: z.string().max(500).optional(),
    manifest: z.record(z.string(), z.unknown()).optional(),
    artifact_base64: z.string().max(8_000_000).optional(),
    entrypoint: z.string().min(1).max(200).optional(),
    capabilities: z.record(z.string(), z.unknown()).optional()
  })
  .strict();

const ListPluginsQuery = z
  .object({
    visibility: z.enum(['private', 'public', 'all']).default('all'),
    limit: z.number().int().min(1).max(200).default(100)
  })
  .strict();

async function handleVersionedAuthedRequest(
  request: Request,
  options: {
    apiVersion: PluginsApiVersion;
    endpoint: string;
  },
  handler: (ctx: ApiV2AuthedContext) => Promise<Response>
): Promise<Response> {
  if (options.apiVersion === 'v3') {
    return await handleApiV3(request, { endpoint: options.endpoint }, handler);
  }
  return await handleApiV2(request, { endpoint: options.endpoint }, handler);
}

export async function listPlugins(
  request: Request,
  options: { apiVersion: PluginsApiVersion }
): Promise<Response> {
  return await handleVersionedAuthedRequest(
    request,
    { apiVersion: options.apiVersion, endpoint: `${options.apiVersion}.plugins.list` },
    async (ctx) => {
      const url = new URL(request.url);
      const parsed = ListPluginsQuery.safeParse({
        visibility: url.searchParams.get('visibility') ?? undefined,
        limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined
      });
      if (!parsed.success) return Response.json({ error: 'Invalid query' }, { status: 400 });

      let query = ctx.admin
        .from('plugins')
        .select(
          'id,org_id,name,version,visibility,description,manifest,status,artifact_path,artifact_sha256,artifact_size_bytes,entrypoint,capabilities,created_at,updated_at'
        )
        .or(`org_id.eq.${ctx.auth.orgId},visibility.eq.public`)
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(parsed.data.limit);

      if (parsed.data.visibility === 'private') {
        query = query.eq('org_id', ctx.auth.orgId).eq('visibility', 'private');
      } else if (parsed.data.visibility === 'public') {
        query = query.eq('visibility', 'public');
      }

      const { data, error } = await query;
      if (error) throw new Error(error.message);

      return Response.json({ plugins: data ?? [] });
    }
  );
}

export async function publishPlugin(
  request: Request,
  options: { apiVersion: PluginsApiVersion }
): Promise<Response> {
  return await handleVersionedAuthedRequest(
    request,
    { apiVersion: options.apiVersion, endpoint: `${options.apiVersion}.plugins.publish` },
    async (ctx) => {
      const body = await request.json().catch(() => null);
      const parsed = CreatePluginBody.safeParse(body);
      if (!parsed.success) return Response.json({ error: 'Invalid request' }, { status: 400 });

      let validatedManifest: PluginManifest | null = null;
      let manifestWarnings: string[] = [];
      if (parsed.data.manifest) {
        const validation = validatePluginManifest(parsed.data.manifest, {
          maxArtifactBytes: MAX_PLUGIN_ARTIFACT_BYTES
        });
        if (!validation.valid) {
          return Response.json(
            {
              error: 'Invalid plugin manifest',
              details: { errors: validation.errors, warnings: validation.warnings }
            },
            { status: 400 }
          );
        }
        validatedManifest = validation.manifest ?? null;
        manifestWarnings = validation.warnings;
      }

      if (parsed.data.visibility === 'private' && !ctx.entitlements.features.privatePlugins) {
        return Response.json(
          { error: 'Private plugins require a plan with private plugin support.' },
          { status: 402 }
        );
      }
      if (parsed.data.visibility === 'public' && !ctx.entitlements.features.publicPlugins) {
        return Response.json(
          { error: 'Public plugin publishing requires an upgraded plan.' },
          { status: 402 }
        );
      }

      if (parsed.data.visibility === 'public') {
        if (!validatedManifest) {
          return Response.json(
            { error: 'Public plugin publishing requires a valid manifest.' },
            { status: 400 }
          );
        }
        if (!parsed.data.artifact_base64) {
          return Response.json(
            { error: 'Public plugin publishing requires an artifact.' },
            { status: 400 }
          );
        }
      }

      const monthBucket = monthBucketUtc(ctx.now);
      const { count, error: countError } = await ctx.admin
        .from('plugins')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', ctx.auth.orgId)
        .gte('created_at', `${monthBucket}T00:00:00.000Z`);
      if (countError) throw new Error(countError.message);
      if ((count ?? 0) >= ctx.entitlements.limits.pluginPublishMonthly) {
        return Response.json(
          {
            error:
              `Plugin publish monthly limit reached for plan=${ctx.entitlements.plan} ` +
              `(limit=${ctx.entitlements.limits.pluginPublishMonthly}).`
          },
          { status: 402 }
        );
      }

      let artifact: {
        path: string;
        sha256: string;
        size_bytes: number;
      } | null = null;
      let artifactBytes: Buffer | null = null;
      if (parsed.data.artifact_base64) {
        const bytes = Buffer.from(parsed.data.artifact_base64, 'base64');
        if (bytes.byteLength <= 0) {
          return Response.json({ error: 'Invalid request' }, { status: 400 });
        }
        if (bytes.byteLength > MAX_PLUGIN_ARTIFACT_BYTES) {
          return Response.json(
            { error: `Plugin artifact too large (max_bytes=${MAX_PLUGIN_ARTIFACT_BYTES}).` },
            { status: 413 }
          );
        }

        const sha256 = computeArtifactHash(bytes);
        const storagePath = `${ctx.auth.orgId}/${parsed.data.name}/${parsed.data.version}/${sha256}.bin`;
        const upload = await ctx.admin.storage
          .from('plugin-artifacts')
          .upload(storagePath, bytes, { contentType: 'application/octet-stream', upsert: false });
        if (
          upload.error &&
          upload.error.message &&
          upload.error.message.includes('already exists')
        ) {
          // idempotent
        } else if (upload.error) {
          throw new Error(upload.error.message);
        }
        artifact = { path: storagePath, sha256, size_bytes: bytes.byteLength };
        artifactBytes = bytes;
      }

      const env = getEnvConfig();
      const signingPrivate = env.CONTEXTOS_PLUGIN_SIGNING_PRIVATE_KEY_BASE64?.trim() || '';
      const signingPublic = env.CONTEXTOS_PLUGIN_SIGNING_PUBLIC_KEY_BASE64?.trim() || '';
      const signingEnabled = signingPrivate.length > 0 && signingPublic.length > 0;

      const signature =
        signingEnabled && artifactBytes
          ? signPluginArtifact(artifactBytes, {
              privateKeyBase64: signingPrivate,
              publicKeyBase64: signingPublic
            })
          : null;

      if (parsed.data.visibility === 'public' && artifactBytes && signingEnabled && signature) {
        if (signature.artifactSha256 !== (artifact?.sha256 ?? '')) {
          return Response.json(
            { error: 'Plugin signing sha256 mismatch; refusing publish.' },
            { status: 500 }
          );
        }
      }

      if (parsed.data.visibility === 'public' && artifactBytes && !signingEnabled) {
        // Public marketplace plugins should be signed in production deployments.
        // Keep this as a hard error to prevent unsigned public artifacts.
        return Response.json(
          { error: 'Plugin artifact signing is not configured for public plugins.' },
          { status: 500 }
        );
      }

      const manifest = validatedManifest ?? null;
      if (manifest) {
        if (manifest.name !== parsed.data.name) {
          return Response.json(
            { error: 'Plugin manifest name must match publish name.' },
            { status: 400 }
          );
        }
        if (manifest.version !== parsed.data.version) {
          return Response.json(
            { error: 'Plugin manifest version must match publish version.' },
            { status: 400 }
          );
        }
      }

      const resolvedEntrypoint =
        parsed.data.entrypoint?.trim() ||
        manifest?.entrypoint?.trim() ||
        (artifact ? 'plugin.js' : null);

      const resolvedDescription = parsed.data.description ?? manifest?.description ?? '';

      const resolvedCapabilities =
        parsed.data.capabilities ??
        (manifest ? { capabilities: manifest.capabilities, permissions: manifest.permissions } : {});

      const { data, error } = await ctx.admin
        .from('plugins')
        .insert({
          org_id: ctx.auth.orgId,
          name: parsed.data.name,
          version: parsed.data.version,
          visibility: parsed.data.visibility,
          description: resolvedDescription,
          manifest: manifest ?? parsed.data.manifest ?? {},
          ...(artifact
            ? {
                artifact_path: artifact.path,
                artifact_sha256: artifact.sha256,
                artifact_size_bytes: artifact.size_bytes,
                entrypoint: resolvedEntrypoint ?? 'plugin.js',
                capabilities: resolvedCapabilities,
                ...(signature
                  ? {
                      artifact_signature: signature.signature,
                      artifact_signing_public_key: signature.publicKey,
                      artifact_signing_algorithm: signature.algorithm
                    }
                  : {})
              }
            : {
                entrypoint: resolvedEntrypoint ?? null,
                capabilities: resolvedCapabilities,
                ...(signature
                  ? {
                      artifact_signature: signature.signature,
                      artifact_signing_public_key: signature.publicKey,
                      artifact_signing_algorithm: signature.algorithm
                    }
                  : {})
              }),
          status: 'active'
        })
        .select(
          'id,org_id,name,version,visibility,description,manifest,status,artifact_path,artifact_sha256,artifact_size_bytes,artifact_signature,artifact_signing_public_key,artifact_signing_algorithm,entrypoint,capabilities,created_at,updated_at'
        )
        .single();
      if (error) throw new Error(error.message);

      await writeAuditEvent(ctx.admin, {
        orgId: ctx.auth.orgId,
        actor: { type: 'api_key', id: ctx.auth.apiKeyId },
        action: 'plugin.publish',
        target: { type: 'plugin', id: data.id },
        ip: ctx.ip,
        userAgent: ctx.userAgent,
        requestId: ctx.requestId,
        details: {
          name: data.name,
          version: data.version,
          visibility: data.visibility,
          ...(artifact
            ? {
                artifact_path: artifact.path,
                artifact_sha256: artifact.sha256,
                artifact_size_bytes: artifact.size_bytes
              }
            : {}),
          ...(signature
            ? {
                artifact_signature: signature.signature,
                artifact_signing_algorithm: signature.algorithm
              }
            : {}),
          ...(manifestWarnings.length > 0 ? { manifest_warnings: manifestWarnings } : {})
        }
      });

      return Response.json({ plugin: data }, { status: 201 });
    }
  );
}
