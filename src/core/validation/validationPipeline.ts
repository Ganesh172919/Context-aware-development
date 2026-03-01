/**
 * Composable Validation Pipeline
 *
 * Provides a fluent API for building validation chains:
 *
 *   const result = await validate(input)
 *     .schema(MyZodSchema)
 *     .check('name is unique', async (data) => isNameUnique(data.name))
 *     .sanitize((data) => ({ ...data, email: data.email.toLowerCase() }))
 *     .run();
 *
 * Features:
 *  - Zod schema validation with field-level error mapping
 *  - Custom async validators (business rules)
 *  - Input sanitization transforms
 *  - Error aggregation (collects ALL errors, not just first)
 *  - Type-safe through generics
 */
import { z, type ZodType, type ZodError, type ZodIssue } from 'zod';
import { ValidationError, ErrorCode, type ErrorCodeValue } from '../errors/appError.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FieldError {
  field: string;
  message: string;
  code?: string;
}

export interface ValidationResult<T> {
  ok: boolean;
  data?: T;
  errors: FieldError[];
}

type AsyncValidator<T> = (data: T) => Promise<boolean | string>;
type SyncValidator<T> = (data: T) => boolean | string;
type Sanitizer<T> = (data: T) => T | Promise<T>;

interface ValidationStep<T> {
  type: 'schema' | 'check' | 'sanitize';
  label: string;
  fn: (data: unknown) => Promise<{ ok: boolean; data?: unknown; errors?: FieldError[] }>;
}

// ---------------------------------------------------------------------------
// Pipeline builder
// ---------------------------------------------------------------------------

export class ValidationPipeline<T = unknown> {
  private readonly input: unknown;
  private steps: Array<ValidationStep<T>> = [];
  private abortOnFirst = false;

  constructor(input: unknown) {
    this.input = input;
  }

  /**
   * Validate against a Zod schema.
   * Field-level errors are extracted from ZodError.
   */
  schema<S extends ZodType>(zodSchema: S): ValidationPipeline<z.infer<S>> {
    this.steps.push({
      type: 'schema',
      label: 'schema',
      fn: async (data: unknown) => {
        const result = zodSchema.safeParse(data);
        if (result.success) {
          return { ok: true, data: result.data };
        }
        const errors = mapZodErrors(result.error);
        return { ok: false, errors };
      },
    } as ValidationStep<T>);
    return this as unknown as ValidationPipeline<z.infer<S>>;
  }

  /**
   * Add a custom validation check.
   * Return true for pass, false or a string error message for fail.
   */
  check(
    label: string,
    validator: AsyncValidator<T> | SyncValidator<T>,
    options?: { field?: string; code?: string },
  ): this {
    this.steps.push({
      type: 'check',
      label,
      fn: async (data: unknown) => {
        try {
          const result = await Promise.resolve(validator(data as T));
          if (result === true) return { ok: true, data };
          const message = typeof result === 'string' ? result : label;
          const error: FieldError = {
            field: options?.field ?? '_root',
            message,
          };
          if (options?.code !== undefined) error.code = options.code;
          return {
            ok: false,
            errors: [
              error,
            ],
          };
        } catch (err) {
          const error: FieldError = {
            field: options?.field ?? '_root',
            message: err instanceof Error ? err.message : String(err),
          };
          if (options?.code !== undefined) error.code = options.code;
          return {
            ok: false,
            errors: [
              error,
            ],
          };
        }
      },
    });
    return this;
  }

  /**
   * Add a synchronous check (convenience wrapper).
   */
  checkSync(
    label: string,
    validator: SyncValidator<T>,
    options?: { field?: string; code?: string },
  ): this {
    return this.check(label, validator, options);
  }

  /**
   * Add a sanitization/transformation step.
   * Transforms are applied in order and the result is passed to the next step.
   */
  sanitize(transform: Sanitizer<T>): this {
    this.steps.push({
      type: 'sanitize',
      label: 'sanitize',
      fn: async (data: unknown) => {
        try {
          const transformed = await Promise.resolve(transform(data as T));
          return { ok: true, data: transformed };
        } catch (err) {
          return {
            ok: false,
            errors: [
              {
                field: '_root',
                message: `Sanitization failed: ${err instanceof Error ? err.message : String(err)}`,
              },
            ],
          };
        }
      },
    });
    return this;
  }

  /**
   * If set, pipeline stops at first failure instead of collecting all errors.
   */
  stopOnFirstError(): this {
    this.abortOnFirst = true;
    return this;
  }

  /**
   * Execute the validation pipeline.
   * Returns a result with aggregated errors (if any).
   */
  async run(): Promise<ValidationResult<T>> {
    let currentData: unknown = this.input;
    const allErrors: FieldError[] = [];

    for (const step of this.steps) {
      const result = await step.fn(currentData);

      if (result.ok && result.data !== undefined) {
        currentData = result.data;
      }

      if (!result.ok && result.errors) {
        allErrors.push(...result.errors);
        if (this.abortOnFirst) break;

        // For schema failures, don't continue with invalid data
        if (step.type === 'schema') break;
      }
    }

    if (allErrors.length > 0) {
      return { ok: false, errors: allErrors };
    }

    return { ok: true, data: currentData as T, errors: [] };
  }

  /**
   * Execute and throw a ValidationError if validation fails.
   */
  async runOrThrow(errorCode?: ErrorCodeValue): Promise<T> {
    const result = await this.run();
    if (!result.ok) {
      throw new ValidationError('Validation failed', {
        code: errorCode ?? ErrorCode.VALIDATION_FAILED,
        fields: result.errors.map((e) => ({ field: e.field, message: e.message })),
        details: { errors: result.errors },
      });
    }
    return result.data!;
  }
}

// ---------------------------------------------------------------------------
// Zod error mapping
// ---------------------------------------------------------------------------

function mapZodErrors(zodError: ZodError): FieldError[] {
  return zodError.issues.map((issue: ZodIssue) => ({
    field: issue.path.length > 0 ? issue.path.join('.') : '_root',
    message: issue.message,
    code: issue.code,
  }));
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * Start a validation pipeline.
 *
 * @example
 * ```ts
 * const result = await validate(userInput)
 *   .schema(UserSchema)
 *   .check('email unique', async (data) => isEmailUnique(data.email))
 *   .sanitize((data) => ({ ...data, email: data.email.trim().toLowerCase() }))
 *   .run();
 * ```
 */
export function validate(input: unknown): ValidationPipeline {
  return new ValidationPipeline(input);
}

// ---------------------------------------------------------------------------
// Common validators (reusable)
// ---------------------------------------------------------------------------

/**
 * Check that a string is not empty after trimming.
 */
export function notEmpty(field: string): SyncValidator<Record<string, unknown>> {
  return (data) => {
    const value = data[field];
    if (typeof value === 'string' && value.trim().length > 0) return true;
    return `${field} must not be empty`;
  };
}

/**
 * Check that a number is within a range.
 */
export function inRange(
  field: string,
  min: number,
  max: number,
): SyncValidator<Record<string, unknown>> {
  return (data) => {
    const value = data[field];
    if (typeof value === 'number' && value >= min && value <= max) return true;
    return `${field} must be between ${min} and ${max}`;
  };
}

/**
 * Check that an array has at most N elements.
 */
export function maxArrayLength(
  field: string,
  max: number,
): SyncValidator<Record<string, unknown>> {
  return (data) => {
    const value = data[field];
    if (Array.isArray(value) && value.length <= max) return true;
    return `${field} must have at most ${max} elements`;
  };
}

/**
 * Check that a string matches a regex pattern.
 */
export function matchesPattern(
  field: string,
  pattern: RegExp,
  hint?: string,
): SyncValidator<Record<string, unknown>> {
  return (data) => {
    const value = data[field];
    if (typeof value === 'string' && pattern.test(value)) return true;
    return hint ?? `${field} does not match required pattern`;
  };
}

/**
 * Input sanitizer that trims all string fields.
 */
export function trimStrings<T extends Record<string, unknown>>(): Sanitizer<T> {
  return (data: T): T => {
    const result = { ...data };
    for (const key of Object.keys(result)) {
      const val = result[key];
      if (typeof val === 'string') {
        (result as Record<string, unknown>)[key] = val.trim();
      }
    }
    return result;
  };
}
