import { z } from 'zod';
import { IsoDateTimeSchema, UuidSchema } from '../common.js';

export const CloudProjectSchema = z
  .object({
    id: UuidSchema,
    name: z.string().min(1).max(120),
    created_at: IsoDateTimeSchema
  })
  .strict();

export type CloudProject = z.infer<typeof CloudProjectSchema>;

export const CloudListProjectsResponseSchema = z
  .object({
    projects: z.array(CloudProjectSchema)
  })
  .strict();

export type CloudListProjectsResponse = z.infer<typeof CloudListProjectsResponseSchema>;

export const CloudCreateProjectRequestSchema = z
  .object({
    name: z.string().min(1).max(120)
  })
  .strict();

export type CloudCreateProjectRequest = z.infer<typeof CloudCreateProjectRequestSchema>;

