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

## Primary Path (<=10 links)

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
