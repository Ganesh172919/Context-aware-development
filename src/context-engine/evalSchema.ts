/**
 * Retrieval evaluation suite schema (Zod).
 *
 * The eval suite is a YAML document used by `cad ctx eval` to benchmark
 * deterministic retrieval behavior for:
 * - `cad ctx package`
 * - `cad ctx semsearch`
 */
import { z } from 'zod';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');
const ContextId = z.string().regex(/^CTX-\d{3,}$/, 'Expected CTX-123 id');
const GoalId = z.string().regex(/^GOAL-\d{3}$/, 'Expected GOAL-123 id');
const ComponentId = z.string().regex(/^COMP-\d{3}$/, 'Expected COMP-123 id');

export const RetrievalEvalCaseSchema = z
  .object({
    id: z.string().min(1),
    task: z.string().min(1).optional(),
    expected_ids: z.array(ContextId).min(1),
    goal_ids: z.array(GoalId).optional(),
    components: z.array(ComponentId).optional(),
    semsearch_query: z.string().min(1).optional(),
    notes: z.string().min(1).optional(),
    tags: z.array(z.string().min(1)).optional(),
    family: z.string().min(1).optional(),
    difficulty: z.enum(['easy', 'medium', 'hard']).optional()
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.task && !value.semsearch_query) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Each case must include task and/or semsearch_query'
      });
    }
    if (new Set(value.expected_ids).size !== value.expected_ids.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'expected_ids must be unique'
      });
    }
    if (
      value.tags &&
      new Set(value.tags.map((t) => t.trim().toLowerCase())).size !== value.tags.length
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'tags must be unique (case-insensitive)'
      });
    }
  });

export type RetrievalEvalCase = z.infer<typeof RetrievalEvalCaseSchema>;

export const RetrievalEvalSuiteSchema = z
  .object({
    version: z.literal(1).default(1),
    metadata: z
      .object({
        name: z.string().min(1),
        description: z.string().min(1).optional(),
        owner: z.string().min(1).optional(),
        created: DateString.optional()
      })
      .strict()
      .optional(),
    cases: z.array(RetrievalEvalCaseSchema).min(1)
  })
  .strict()
  .superRefine((suite, ctx) => {
    const seen = new Set<string>();
    for (const [idx, entry] of suite.cases.entries()) {
      if (seen.has(entry.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['cases', idx, 'id'],
          message: `Duplicate case id: ${entry.id}`
        });
      }
      seen.add(entry.id);
    }
  });

export type RetrievalEvalSuite = z.infer<typeof RetrievalEvalSuiteSchema>;
