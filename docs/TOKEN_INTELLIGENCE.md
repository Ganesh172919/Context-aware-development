---
doc_id: DOC-TOKEN-INTELLIGENCE
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-21
review_cycle_days: 30
source_of_truth: hybrid
depends_on:
  - docs/ARCHITECTURE.md
  - docs/TRACE_SCHEMA.md
---

# How ContextOS Reduces Agent Token Consumption

ContextOS is designed to lower token spend before, during, and after a local agent run.

## Retrieve

The retrieval layer reduces waste by selecting the smallest useful context package for the task:

- goal and component anchoring keep retrieval task-specific
- token-aware budgets sit alongside legacy char budgets
- retrieval diagnostics explain why units were selected or excluded
- persistent caches reduce repeated corpus/index rebuild work
- token hotspot tasks can pull from `.cad/runs/*` traces, optimization artifacts, and imported agent-session telemetry
- supplemental sources make runtime evidence first-class instead of relying only on handwritten `Context/` units

Primary entrypoints:

- `cad ctx package --budget-tokens <n>`
- `cad ctx package --task "Trace token hotspots in local agent runs and imported sessions" --json`
- `ContextProvider.buildPackage({ budgetTokens: ... })`

## Run

The local agent reduces avoidable spend by making costs visible during execution:

- pre-flight profiling forecasts token usage and cost
- local runs can enforce `--budget-tokens` and `--budget-usd`
- staged execution preserves a review-first flow instead of applying blindly
- task sessions and run traces record the exact retrieval and prompt shape used
- traces now include additive cache and execution fields such as `prompt_fingerprint`, `cached_tokens`, `tool_definition_tokens`, `mcp_output_tokens`, and `subagent_count`

Primary entrypoints:

- `cad agent local profile`
- `cad agent local run --emit-trace`
- `cad ui`
- `ContextProvider.profileLocalRun()`

## Optimize

After execution, ContextOS turns telemetry into savings guidance:

- `trace.json` records the token and cost model for the run
- `optimization.json` ranks waste drivers
- `cad optimize report` surfaces recommended savings actions
- `cad optimize compare` measures before/after changes across local runs and imported sessions
- `cad ingest` imports external session telemetry into `.cad/telemetry/sessions/`
- `cad ui` provides a terminal control plane for budget health, waste-driver ranking, recommendations, and recent sessions
- `cad metrics --agent-cost` rolls those savings signals into a local value scoreboard

Optimization recommendations currently focus on:

- reducing context scope
- compressing excerpts
- warming or reusing caches
- switching to a narrower retrieval profile
- lowering model cost when risk is low
- splitting broad tasks into staged runs
- stabilizing reusable prompt prefixes for provider-side prompt caching
- trimming tool definitions and MCP output when CLI equivalents are cheaper
- reducing unnecessary subagent fan-out
- moving repeated instructions into reusable templates or skills

Provider-aware guidance includes:

- OpenAI prefix reuse and `prompt_cache_key` opportunities
- Anthropic cache breakpoint and MCP-overhead detection
- general cache, CLI-over-MCP, and prompt-template recommendations

## Design Rules

1. Token budgeting is the primary planning model. Char budgets remain as a compatibility alias for YAML package sizing.
2. Savings telemetry is local-first. The core lane stores evidence under `.cad/` and does not require a hosted service.
3. Retrieval, SDK, local agent, and metrics should all consume the same token/cost vocabulary.
4. Imported external telemetry should normalize into `agent-session.v1` so comparisons stay vendor-neutral.
