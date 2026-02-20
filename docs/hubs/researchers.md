---
doc_id: DOC-HUB-RESEARCHERS
owner: ContextOS Maintainers
audience:
  - researcher
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/THEORY_OVERVIEW.md
  - docs/EXPERIMENTS.md
  - docs/traceability/README.md
---

# Researcher Hub

Use this path for theoretical rigor, experiment framing, and measurable outcomes.

## Primary Path (max 10 links)

1. `docs/THEORY_OVERVIEW.md`
2. `docs/THEORY_TO_PRACTICE.md`
3. `agent-cognition-research/research/research_agenda.md`
4. `docs/EXPERIMENTS.md`
5. `docs/REPRODUCIBILITY.md`
6. `docs/eval/README.md`
7. `docs/traceability/README.md`
8. `docs/traceability/TRACEABILITY_MATRIX.md`
9. `docs/ROADMAP.md`

## Operational Commands

```powershell
node dist/cli.js check
npm run ctx:eval
npm run ctx:eval:solo
npm run eval:compare
npm run docs:report
```

---

## Learning Notes (Added)

### How “research” becomes measurable here

This repo is designed so that a theoretical claim can be tied to:

- a stored artifact (context unit / goal / invariant / decision),
- a deterministic workflow (CLI/SDK),
- and a measurable outcome (eval report / benchmark / adoption signal).

If you canâ€™t point to a command that produces an artifact, the claim is still “hypothesis stage”.

### Suggested first experiment (low-cost)

Goal: observe how retrieval behavior changes with package budgets.

1. Read: `docs/eval/CONTEXT_BUDGET_CURVES.md`
2. Generate a curve artifact (see the doc for exact scripts/flags).
3. Record the result in `docs/experiment-logs/` with:
   - the command used,
   - the suite(s),
   - the before/after baseline comparison,
   - and any new hypotheses.

### Where to add new research “inputs”

- New theory framing: `agent-cognition-research/research/`
- New eval cases/suites: `docs/eval/`
- New traceability mappings: `docs/traceability/` (YAML inputs + generated matrix)
