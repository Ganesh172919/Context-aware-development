import { z } from 'zod';

export const UuidSchema = z.string().uuid();

export const IsoDateTimeSchema = z.string().datetime({ offset: true });

export const MonthBucketSchema = z.string().regex(/^\d{4}-\d{2}-01$/);

export const JsonRecordSchema = z.record(z.string(), z.unknown());

export const NonEmptyStringSchema = z.string().min(1);

export const PositiveIntSchema = z.number().int().positive();
export const NonNegativeIntSchema = z.number().int().min(0);

export function parseWithSchema<T>(
  schema: z.ZodType<T>,
  value: unknown,
  options?: { label?: string },
): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const label = options?.label ? `${options.label}: ` : '';
  const firstIssue = parsed.error.issues[0];
  const issueText = firstIssue
    ? `${firstIssue.path.join('.') || '<root>'}: ${firstIssue.message}`
    : parsed.error.message;
  throw new Error(`${label}Schema validation failed: ${issueText}`);
}

