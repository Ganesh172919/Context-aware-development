---
doc_id: DOC-PRODUCT-METRICS-SPEC
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-02-15
review_cycle_days: 30
source_of_truth: hybrid
depends_on: []
---

# Product Metrics Spec (Phase 0)

`cad.product_metrics_snapshot` is the local-first metrics contract for activation, retention, retrieval usage, suggestion adoption, and quality drift signals.

Schema location:

- `schemas/product-metrics.schema.json`

Builder implementation:

- `src/analytics/productMetricsSnapshot.ts`

CLI surfaces:

- `cad metrics --json` includes `product_metrics`
- `cad metrics --product-snapshot <dir>`
- `cad metrics --product-snapshot-file <file>`
- `cad support bundle` exports `product-metrics.v1.json`

## Privacy posture

The snapshot includes only:

- counts,
- IDs,
- dates/timestamps,
- deterministic hashes.

It intentionally excludes source code and free-form context text payloads.

## Metric families

- Activation (`7d`): init presence + invariant-check signals + context-package signals
- Retention (`7d`): weekly active repo (`>=5` commands OR `>=2` task sessions)
- Retrieval: feedback totals, acceptance rate, package/semsearch request counters
- Suggestions (`30d`): created/applied/dismissed and acceptance rate
- Quality: overdue review rate and duplicate-cluster rate
