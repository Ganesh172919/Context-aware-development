import { z } from 'zod';
import { IsoDateTimeSchema, JsonRecordSchema, UuidSchema } from '../common.js';

export const PluginVisibilitySchema = z.enum(['private', 'public']);
export type PluginVisibility = z.infer<typeof PluginVisibilitySchema>;

export const CloudPluginSchema = z
  .object({
    id: UuidSchema,
    org_id: UuidSchema,
    name: z.string().min(1),
    version: z.string().min(1),
    visibility: PluginVisibilitySchema,
    description: z.string(),
    manifest: JsonRecordSchema,
    status: z.string().min(1),
    artifact_path: z.string().nullable(),
    artifact_sha256: z.string().nullable(),
    artifact_size_bytes: z.number().int().nullable(),
    entrypoint: z.string().nullable(),
    capabilities: JsonRecordSchema,
    created_at: IsoDateTimeSchema,
    updated_at: IsoDateTimeSchema
  })
  .strict();

export type CloudPlugin = z.infer<typeof CloudPluginSchema>;

export const CloudListPluginsResponseSchema = z
  .object({
    plugins: z.array(CloudPluginSchema)
  })
  .strict();

export type CloudListPluginsResponse = z.infer<typeof CloudListPluginsResponseSchema>;

export const CloudPublishPluginResponseSchema = z
  .object({
    plugin: CloudPluginSchema
  })
  .strict();

export type CloudPublishPluginResponse = z.infer<typeof CloudPublishPluginResponseSchema>;

