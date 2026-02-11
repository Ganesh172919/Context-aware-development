## Workstream (pick one)

- [ ] Adoption evidence
- [ ] Retrieval quality
- [ ] Stability / DX
- [ ] Release automation
- [ ] Docs-only

## Evidence (required)

- CI artifact: `ci-evidence` (Ubuntu Node 22) or link to equivalent local outputs
- Adoption: `docs/eval/latest/adoption-check.json` and `docs/eval/latest/adoption-snapshot.v1.json`
- Retrieval: `docs/eval/latest/retrieval-scorecard.*.json` and `docs/eval/latest/retrieval-report.*.json`
- Stability (if relevant): `docs/eval/latest/stability-baseline.json` or nightly artifact
- Release candidates: `docs/eval/latest/release-evidence.md` and `npm run changelog:evidence:check`

## Local checks

- [ ] `npm run local:verify` (or explain why not)

## Summary

What changed and why?

## Risk

What could break, and what evidence covers it?

