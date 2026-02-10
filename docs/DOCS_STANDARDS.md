---
doc_id: DOC-DOCS-STANDARDS
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
  - contributor
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/README.md
  - schemas/doc-metadata.schema.json
---

# Documentation Standards (ContextOS)

This document defines repository-wide documentation standards for determinism, traceability, and maintainability.

## Scope

Applies to `docs/`, `README.md`, and documentation-like surfaces in `agent-cognition-research/` where operational claims are made.

## Frontmatter Contract

Active docs should include frontmatter keys (phased rollout):

- `doc_id`
- `owner`
- `audience`
- `status`
- `last_verified`
- `review_cycle_days`
- `source_of_truth`
- `depends_on`

Reference schema:

- `schemas/doc-metadata.schema.json`

## Generated Block Protocol

For hybrid docs, generated content must be marker-bounded:

- `<!-- BEGIN GENERATED:<block-id> -->`
- `<!-- END GENERATED:<block-id> -->`

Rules:

- generators may edit only content inside marker bounds;
- narrative text outside markers remains human-authored;
- generation must be idempotent;
- generated sections must remain deterministic on identical repo state.

## Writing Standards

1. Keep claims evidence-linked to code, commands, tests, CI, or schema files.
2. Use explicit command examples (`node dist/cli.js ...` or `cad ...`).
3. Separate theory claims from implementation status.
4. Mark roadmap/future work explicitly; do not present as current behavior.
5. Prefer concise sections with clear operational outcomes.

## Cross-Referencing Standards

1. Every major doc should have at least one inbound link from another active doc.
2. Critical operational docs must be linked from `docs/README.md` or audience hubs:

- `docs/API_REFERENCE.md`
- `docs/CONFIGURATION.md`
- `docs/eval/README.md`
- `docs/experiment-logs/README.md`

3. Archive exceptions must be explicit and isolated to `docs/archive/`.

## Determinism and Reproducibility Standards

1. Docs checks and generators must run offline.
2. Generated docs must not embed non-deterministic timestamps.
3. Reproducibility steps must reference pinned artifacts where possible.
4. Documentation claims must remain true under `npm run local:verify`.

## Docs Verification Workflow

- Generate: `npm run docs:generate`
- Check (phase-aware): `npm run docs:check`
- Blocking verification baseline: `npm run docs:verify`
- Baseline/health report refresh: `npm run docs:report`

## Change Checklist

When behavior changes:

1. Update at least one relevant doc section.
2. Update traceability mapping if concept/metric linkage changed.
3. Refresh generated blocks.
4. Run docs checks and tests.
