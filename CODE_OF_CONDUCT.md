# Code of Conduct

This project aims to be a welcoming, constructive environment for research and engineering collaboration.

## Our standards

We expect:

- respectful, professional communication,
- thoughtful technical critique,
- openness to peer review and correction,
- careful handling of claims (no unsupported assertions presented as facts),
- prioritization of reproducibility and clarity.

We do not tolerate:

- harassment, discrimination, or personal attacks,
- doxxing or publishing private information,
- sustained disruptive behavior.

## Scope

This code of conduct applies to:

- GitHub issues and pull requests,
- code review discussions,
- any official project communication channels.

## Enforcement

Project maintainers may:

- ask for behavior changes,
- remove content that violates these standards,
- restrict participation for repeated or severe violations.

## Reporting

If you experience or witness unacceptable behavior, contact the project maintainers.

---

## Practical examples (Added)

This repository mixes research discussion with production-quality engineering. The examples below are meant to remove
ambiguity about what “constructive” looks like in day-to-day collaboration.

### Constructive technical critique

Good:

- “This change makes `cad check` slower. Can we add a benchmark case to `cad perf bench` or a perf regression gate?”
- “The registry edit changes an anchor heading; that will break parsing. Could we keep the heading stable and move the prose?”
- “The proposed context unit is high-signal but too broad. Can we split it into two units and connect them via `related:`?”

Not good:

- “This is dumb / pointless.” (no actionable reasoning)
- “Just do X.” (no constraints, tradeoffs, or evidence)

### How to disagree productively (research + engineering)

When there is a disagreement about “the right approach”, prefer:

1. State the **goal** youâ€™re optimizing (e.g., reproducibility, retrieval recall, contributor DX).
2. State the **constraints** (e.g., local-first, deterministic, schema-validated stores).
3. Propose an experiment or evidence:
   - add a retrieval eval case/suite and compare recall,
   - add a benchmark scenario and compare latency/memory,
   - add a docs traceability mapping and make the claim auditable.

### Handling claims (avoid accidental misinformation)

Research-style writing is welcome here, but avoid presenting speculation as fact.
If something is uncertain, label it explicitly and (ideally) link to:

- an experiment log in `docs/experiment-logs/`,
- a decision record in `agent-cognition-research/registries/decision_history.md`,
- or a test/benchmark that demonstrates the behavior.
