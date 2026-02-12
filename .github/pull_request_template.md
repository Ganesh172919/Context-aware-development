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

---

## Tips for a high-signal PR (Added)

### What “good” looks like in this repo

- **Determinism first**: if you changed a generator, include the updated generated blocks/artifacts in the same PR.
- **Make drift explicit**: if a file is generated (indexes, hybrid docs blocks), prefer running the appropriate generator
  rather than editing output by hand.
- **Link to memory**: if the change is architectural, include a decision update. If it adds a long-lived constraint,
  add/adjust an invariant. If it is a scoped fact that will matter again, add a context unit.

### Example summary (copy/paste shape)

> This PR improves retrieval package ranking for “solo workflow” cases by adjusting the hybrid-v2 related-proximity boost.
> Evidence: updated `docs/eval/latest/retrieval-report.solo.json`, scorecard shows recall@10 improved from X to Y with no
> regression in core suite; `npm test` and `cad check` pass.

### Common pitfalls reviewers will flag

- Editing `Context/index.md` or `Iterations/index.md` directly (regenerate instead).
- Changing registry anchor headings/markers (parsers rely on them).
- Adding a new YAML code fence above the “real” registry fence (breaks “first YAML fence after anchor” extraction).
