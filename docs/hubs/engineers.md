---
doc_id: DOC-HUB-ENGINEERS
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
status: active
last_verified: 2026-02-10
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/ARCHITECTURE.md
  - docs/CLI_REFERENCE.md
  - docs/API_REFERENCE.md
---

# Engineer Hub

Use this path for architecture, implementation surfaces, and verification workflows.

## Primary Path (<=10 links)

1. `docs/ARCHITECTURE.md`
2. `docs/CLI_REFERENCE.md`
3. `docs/API_REFERENCE.md`
4. `docs/SCHEMA_REFERENCE.md`
5. `docs/CONFIGURATION.md`
6. `docs/DEVELOPER_GUIDE.md`
7. `docs/CI_CD.md`
8. `docs/REPRODUCIBILITY.md`
9. `docs/VSCODE_EXTENSION.md`
10. `docs/FILE_CATALOG.md`

## Supplemental Navigation

- `docs/FILE_INVENTORY.md` (generated) - complete file index with editability status and summaries.

## Verification Commands

```powershell
npm run build
node dist/cli.js check
npm test
npm run docs:generate
npm run docs:check
```
