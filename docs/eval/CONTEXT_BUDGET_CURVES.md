---
doc_id: DOC-CONTEXT-BUDGET-CURVES
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-02-12
review_cycle_days: 90
source_of_truth: narrative
depends_on:
  - scripts/ops/context-budget-curve.mjs
---

# Context Budget Curves

Context budget curves quantify how retrieval quality changes as the **package character budget** (`budget_chars`) increases. This is useful for:

- Finding a “minimal viable context” budget that achieves near-max recall.
- Detecting regressions where higher budgets no longer improve recall as expected.
- Stress-testing retrieval strategies under context overload.

## Generate the artifact

Run from the repo root (after `npm run build`):

```bash
node scripts/ops/context-budget-curve.mjs \
  --suite docs/eval/suites/retrieval-core.yml docs/eval/suites/retrieval-solo-workflows.yml \
  --budgets 1000,2000,4000,6000,8000 \
  --strategy hybrid-v2 \
  --top-k 10 \
  --out docs/eval/latest/context-budget-curve.json
```

Notes:

- The script drives `cad ctx eval --mode package` using a generated temporary retrieval profile.
- Results are deterministic for a fixed store + suite set.

## Output schema (high level)

`docs/eval/latest/context-budget-curve.json` includes:

- `budgets`: the evaluated budget points (chars).
- `suites[]`: per-suite metrics for each budget:
  - macro `precision_at_k`, `recall_at_k`, `mrr_at_k`
  - `zero_hit_cases` count
  - `knee_point`: first budget where recall is within **2%** of the suite’s max recall.
- `overall.knee_budget_chars`: a conservative knee point across suites (max of suite knee points).

---

## Learning Notes (Added)

### How to choose a budget in practice

Budgets are in **characters of YAML** (not LLM tokens). A practical workflow is:

1. Use the curve to find a knee point (diminishing returns).
2. Choose a budget slightly above the knee (to absorb small store changes without constantly retuning).
3. If you use multiple suites (core + solo + productivity), prefer the conservative overall knee.

### Avoiding misleading conclusions

When comparing curves across commits, make sure:

- suites are unchanged (same cases and expected IDs),
- store contents are comparable (major context rewrites will change the curve shape),
- and you note any retrieval strategy/profile changes (curves are not strategy-agnostic).

### Using curves as a regression signal

If a new commit shifts the knee dramatically upward, that can indicate:

- retrieval scoring got noisier (more irrelevant units being pulled in),
- units became less discoverable (worse tags/scope/related links),
- or a deterministic tie-break changed ordering in a way that harms recall.
