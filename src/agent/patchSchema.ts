import { z } from 'zod';

const RelativePathSchema = z
  .string()
  .min(1)
  .max(260)
  .refine((value) => !value.includes('\\'), 'Use forward slashes in paths')
  .refine((value) => !value.startsWith('/'), 'Path must be project-relative, not absolute')
  .refine((value) => !value.includes('..'), 'Path must not include .. segments')
  .refine((value) => value.trim() === value, 'Path must not have leading/trailing whitespace');

export const PatchCreateFileSchema = z
  .object({
    op: z.literal('create'),
    path: RelativePathSchema,
    content: z.string().max(2_000_000)
  })
  .strict();

export const PatchUpdateFileSchema = z
  .object({
    op: z.literal('update'),
    path: RelativePathSchema,
    original_sha256: z.string().min(64).max(64),
    content: z.string().max(2_000_000)
  })
  .strict();

export const PatchDeleteFileSchema = z
  .object({
    op: z.literal('delete'),
    path: RelativePathSchema,
    original_sha256: z.string().min(64).max(64)
  })
  .strict();

export const PatchOperationSchema = z.discriminatedUnion('op', [
  PatchCreateFileSchema,
  PatchUpdateFileSchema,
  PatchDeleteFileSchema
]);

export type PatchOperation = z.infer<typeof PatchOperationSchema>;

export const PatchPlanSchema = z
  .object({
    summary: z.string().min(1).max(4000),
    justification: z.string().min(1).max(12_000),
    operations: z.array(PatchOperationSchema).min(1).max(40)
  })
  .strict();

export type PatchPlan = z.infer<typeof PatchPlanSchema>;
