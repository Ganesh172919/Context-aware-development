/**
 * Component Registry schema (Zod).
 *
 * Components are the repo’s “living architecture map”: each entry describes a
 * component’s purpose, interfaces, dependencies, and lifecycle state.
 *
 * Like other stores, ContextOS uses two schema variants:
 * - persisted entries (`ComponentEntrySchema`) require a concrete `COMP-###` id
 * - drafts (`ComponentDraftSchema`) allow missing ids or placeholders (`COMP-XXX`)
 *
 * References:
 * - Storage location: `agent-cognition-research/registries/component_registry.md`
 * - Registry editing pitfalls: `docs/EDGE_CASES.md`
 */
import { z } from 'zod';

const DateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD');

export const ComponentStatus = z.enum([
  'proposed',
  'in_development',
  'testing',
  'active',
  'deprecated',
  'archived'
]);

export const StabilityLevel = z.enum(['experimental', 'alpha', 'beta', 'stable', 'frozen']);

const ComponentFieldsSchema = z
  .object({
    name: z.string().min(1),
    type: z.string().min(1),
    status: ComponentStatus,
    stability: StabilityLevel,

    location: z
      .object({
        path: z.string().min(1),
        module: z.string().min(1),
        namespace: z.string().min(1).optional()
      })
      .strict(),

    purpose: z
      .object({
        description: z.string().min(1),
        intent: z.string().min(1)
      })
      .strict(),

    interfaces: z
      .object({
        provides: z.array(z.string()),
        requires: z.array(z.string())
      })
      .strict(),

    relationships: z
      .object({
        dependencies: z.array(z.string()),
        dependents: z.array(z.string()),
        related: z.array(z.string())
      })
      .strict(),

    history: z
      .object({
        created: DateString,
        created_by: z.string().min(1),
        last_modified: DateString,
        modification_count: z.number().int().nonnegative()
      })
      .strict(),

    metadata: z
      .object({
        tags: z.array(z.string()),
        owner: z.string().min(1),
        notes: z.string().min(1)
      })
      .strict()
  })
  .strict();

export const ComponentEntrySchema = ComponentFieldsSchema.extend({
  id: z.string().regex(/^COMP-\d{3}$/, 'Expected COMP-123 id')
}).strict();

export type ComponentEntry = z.infer<typeof ComponentEntrySchema>;

export const ComponentDraftSchema = ComponentFieldsSchema.extend({
  id: z
    .string()
    .regex(/^COMP-(?:\d{3}|XXX)$/, 'Expected COMP-XXX placeholder or COMP-123 id')
    .optional()
}).strict();

export type ComponentDraft = z.infer<typeof ComponentDraftSchema>;
