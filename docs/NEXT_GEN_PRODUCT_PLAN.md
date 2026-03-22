---
doc_id: DOC-NEXT-GEN-PRODUCT-PLAN
owner: ContextOS Maintainers
audience:
  - founder
  - engineer
  - maintainer
status: active
last_verified: 2026-03-22
review_cycle_days: 14
source_of_truth: tested
depends_on:
  - README.md
  - docs/ARCHITECTURE.md
  - docs/GETTING_STARTED.md
  - docs/LOCAL_AGENT_WALKTHROUGH.md
  - docs/FILE_INVENTORY.md
---

# Next-Generation Product Plan

This document is the launch-oriented technical plan for turning ContextOS from a broad AI-generated repository into a reliable product.

It is based on a repo audit and localhost verification performed on **2026-03-22** in the current workspace state.

## Executive Summary

ContextOS already has a meaningful product thesis:

- local-first context packaging
- review-first local agent runs
- token/cost tracing
- recommendation queues
- imported session telemetry
- an optional Cloud control plane

The strongest part of the repository is the root CLI and SDK lane under `src/`.

The weakest part is release coherence across the monorepo:

- the root lane can look healthy while adjacent surfaces are broken
- workspace package boundaries are not currently self-consistent in this checkout
- repo-scale agent execution is too expensive and too slow for launch confidence
- the terminal and web dashboards expose useful data, but they do not yet behave like an opinionated product for reducing token waste across multiple agent tools

The highest-value product direction is to make ContextOS the **token control plane for agentic engineering**:

1. ingest runs from Codex, Claude Code, Cursor/Copilot-style tools, and local custom agents
2. normalize them into one token and waste model
3. recommend and enforce cheaper execution paths before spend happens
4. give solo developers and teams a terminal-native operating surface for budget, routing, cache reuse, and regression control

## Scope Of The Audit

Primary lane reviewed:

- `src/`
- root `package.json`
- root tests under `test/`
- `docs/`
- local stack flow under `src/local/` and `cloud/apps/web/`

Secondary lanes reviewed:

- `cloud/apps/web/`
- `cloud/apps/worker/`
- `context-ide/vscode/`
- `website/`
- `platform/`

Repo-wide navigation support:

- `docs/FILE_INVENTORY.md` currently indexes **1107** tracked files and is the file-by-file map for deeper review.

## Verified On 2026-03-22

The following commands were executed in this workspace:

```powershell
npm test
node dist/cli.js doctor --json
node dist/cli.js check --json
node dist/cli.js demo seed --json
node dist/cli.js ui --once
node dist/cli.js local up --lite --demo --json
node dist/cli.js local status --json
node dist/cli.js ctx package --task "Trace token hotspots in local agent runs and imported sessions" --budget-tokens 1200 --format summary
node dist/cli.js agent local profile --requirement "Add a smoke test for package install" --validation-profile fast --provider mock --json
npm run cloud:web:typecheck
npm run cloud:worker:test
npm run cloud:worker:typecheck
npm run website:typecheck
npm run website:build
npm run labs:python:smoke
```

Observed results:

- `npm test`: passed, 95 files and 280 tests
- `doctor`, `check`, `demo seed`, `ui --once`: passed
- `local up --lite --demo --json`: started the local web process, but returned an empty stdout payload
- `ctx package`: worked and surfaced relevant local run plus imported-session artifacts
- `agent local profile --provider mock`: worked and produced actionable token/waste recommendations
- repo-scale `agent local run` with the mock provider did not complete within 10 minutes and had to be canceled
- `cloud:web:typecheck`: failed because `@contextos/contracts` and `@contextos/plugins` could not be resolved
- `cloud:worker:test`: failed because `vitest` was not resolvable from that invocation path
- `cloud:worker:typecheck`: passed
- `website:typecheck`: passed
- `website:build`: failed because runtime imports expected `@contextos/plugins`, which was not resolvable
- `labs:python:smoke`: passed

Mock use case simulated:

- goal: assess token hotspots and attempt a local agent change with mock data
- comparison data: `cad demo seed` produced `demo_claude_cache` and `demo_codex_prefix`
- profile result: estimated total token use `2109`, but already `over_budget`
- historical real repo mock runs in `.cad/runs/` show failed executions at `16528`, `22145`, `50746`, and `51386` tokens
- the waste model correctly identified retrieved context, model output, and prompt overhead as primary drivers

## What Is Strong Today

### 1. Core product thesis is clear

The repo already has a coherent narrative:

- retrieve minimal context
- run with review-first staging
- optimize based on measured token economics

That is more differentiated than generic "AI coding assistant" positioning.

### 2. File-backed local artifacts are a good design choice

The `.cad/runs/<id>/` artifact model is launch-friendly:

- debuggable
- inspectable without vendor lock-in
- easy to sync later into Cloud
- good fit for enterprise and regulated teams

### 3. Terminal UX is already meaningful

`cad ui` is not a toy. It already exposes:

- budget status
- retrieval package data
- waste drivers
- recommendation queue
- imported sessions
- local stack health

This is a real foundation for a terminal-native product.

### 4. The repo has real quality instrumentation

The root lane includes:

- structured doctor checks
- invariant checks
- extensive Vitest coverage
- run lifecycle and trace artifacts
- docs generation and verification flows

That is the right base for shipping a developer platform.

## Current Launch Blockers

### P0: Monorepo package boundaries are broken in the current workspace

The repo declares and depends on workspace packages such as:

- `packages/contracts`
- `packages/core-engine`
- `packages/orchestration`
- `packages/plugins`

In the current checkout those package directories are empty, and `git status` shows the tracked files as deleted. This causes downstream breakage in Cloud and website surfaces.

Launch implication:

- the repo is not reproducible from a clean checkout unless package boundaries are restored or removed
- root health signals can become misleading if adjacent surfaces depend on missing workspace packages

### P0: Repo-scale local agent runs are too expensive and too slow

The local agent can succeed in isolated smoke tests, but on the real repository:

- mock runs consumed very high token counts
- repair loops repeated expensive validations
- a real repo-scale mock run exceeded the 10 minute test window

Launch implication:

- the product does not yet prove its main promise on its own codebase
- token governance tooling must reduce spend before execution, not just report it afterward

### P0: Launch path is not fully automation-safe

`cad local up --lite --demo --json` started the stack but returned an empty stdout payload in this run.

Launch implication:

- setup automation and CI-based smoke flows cannot trust the command contract
- "zero manual intervention" is not achieved until stdout and exit-code behavior are deterministic

### P1: Cloud and website lanes are not release-coherent

Observed failures:

- unresolved internal package imports in `cloud/apps/web`
- `website` build failure on missing `@contextos/plugins`
- worker test script depends on local binary resolution that is not robust on Windows

Launch implication:

- marketing site, hosted dashboard, and worker lane cannot be treated as optional polish if they are listed as active product surfaces

### P1: Safety and validation loops create false work and noisy failures

Observed run evidence shows:

- very large generated patch attempts
- hallucination safety checks triggered by incomplete known-file context
- repeated `npm test` repair loops with little evidence that the prompt is getting better
- failure payloads polluted with long test log dumps

Launch implication:

- users pay tokens for retries they did not ask for
- failures become harder to understand and harder to monetize as a premium reliability product

### P1: Local state and dashboards need better trust semantics

Observed UX issues:

- `cad ui` can show stack metadata even when no processes are recorded
- the web dashboard exposes useful metrics but does not clearly separate live, stale, and historical values
- the local web app emits a favicon 404 in a fresh session
- Next.js warns about multiple lockfiles and ambiguous workspace root

Launch implication:

- dashboards risk looking polished while representing stale or ambiguous state

## Product Positioning For Launch

ContextOS should not try to be "another coding agent."

It should be positioned as:

> **The token control plane for AI coding workflows.**

Primary customer:

- solo developers who already use agentic coding tools and want to cut wasted spend

Secondary customer:

- small engineering teams that need shared policy, visibility, and budget enforcement across mixed AI tooling

Core value proposition:

- measure token waste across tools
- reduce spend before execution
- keep artifacts local-first and review-first
- give teams policy and auditability without forcing them into one model vendor

## Next-Generation Feature Roadmap

### Phase 0: Stabilize the repo and release contract

Goal:

- make the repository install, build, and verify cleanly from scratch

Required work:

- restore or remove broken workspace packages and make package boundaries truthful
- add one canonical workspace installation path and enforce it in CI
- make all active lanes runnable from a clean checkout on Windows, macOS, and Linux
- fix `local up` output determinism
- add a single `npm run launch:verify` command that proves launch readiness

Definition of done:

- a new contributor can clone, install, run doctor, run tests, start lite stack, and build docs/site without manual fixes

### Phase 1: Make token reduction proactive instead of observational

Goal:

- reduce waste before a run starts

New features:

- **Budget Broker**
  - predicts token cost before execution
  - chooses safe, balanced, or lean plan
  - blocks runs that exceed user policy unless explicitly overridden
- **Context Slice Planner**
  - splits a large requirement into retrieval, edit, validate, and compare stages
  - prevents one oversized prompt from absorbing the entire budget
- **Prompt Fingerprint Ledger**
  - tracks repeated prompt scaffolding cost across runs
  - highlights reusable prompt prefixes and cache candidates
- **Validation Cost Forecaster**
  - estimates the token and wall-clock cost of each validation command
  - recommends cheaper fast-path validation for bounded edits

Definition of done:

- profile mode should be able to say "do not run this as one job"

### Phase 2: Become multi-agent-tool native

Goal:

- make ContextOS useful even when the user is not using the local agent

New features:

- import adapters for Codex, Claude Code, Cursor/Copilot-style JSON, Aider, and generic OpenAI/Anthropic traces
- normalized session schema with provider, model, cache, tool, MCP, and subagent cost breakdowns
- side-by-side run comparison:
  - same task
  - same repo
  - different tool
  - different model route
- "best known execution pattern" recommendations derived from historical imports and local runs

Definition of done:

- ContextOS remains valuable even if the user never lets it execute code directly

### Phase 3: Build the terminal-native operating surface

Goal:

- make the terminal experience good enough that developers keep it open all day

Terminal UX improvements:

- interactive split panes for queue, runs, sessions, budgets, and diff preview
- searchable run history
- keyboard triage for queue items and budget policy changes
- sticky alerts for:
  - stale runs
  - budget overruns
  - repeated repair loops
  - missing cache opportunities
- a focused "preflight" screen:
  - estimated tokens
  - likely failure modes
  - recommended cheaper route
  - validation cost

Definition of done:

- `cad ui` should feel like an operator console, not just a report dump

### Phase 4: Add team policies and monetizable collaboration

Goal:

- create a product teams will pay for

Cloud and team features:

- shared cost policies and guardrails
- org-level recommendation queue
- budget ownership by repo, project, engineer, and provider
- run approval gates for expensive routes
- artifact sync and audit trails
- weekly token savings reports and executive summaries

Monetizable units:

- free: local CLI + imports + single-user dashboard
- pro: advanced imports, comparison history, richer queue, premium terminal UX
- team: Cloud policy engine, shared dashboards, audit logs, billing analytics, org-level governance

### Phase 5: Build the ROI loop

Goal:

- prove saved money, not just interesting analytics

New features:

- before/after savings ledger per recommendation
- "saved this week" and "saved this month" metrics
- false-positive tracking for recommendations
- auto-apply safe optimization rules for repeated patterns
- launch report generator for procurement and team leads

Definition of done:

- users can answer: "How much did ContextOS save us?"

## Architecture Changes Needed

### 1. Reduce product-lane coupling

Actions:

- make root CLI/SDK fully self-sufficient
- either restore the internal workspace packages as real packages or collapse them into `src/` until they deserve their own boundary
- stop shipping references to absent internal packages

### 2. Split run execution into explicit stages

Current pain:

- large repair loops spend too much time inside one run lifecycle

Target design:

- `retrieve`
- `plan`
- `edit`
- `validate-fast`
- `validate-full`
- `compare`
- `publish`

This makes cancellation, replay, caching, and cost accounting much easier.

### 3. Make traces first-class contracts

Actions:

- define one canonical schema for:
  - prompt tokens
  - completion tokens
  - cached tokens
  - tool tokens
  - MCP output tokens
  - validation cost
  - wall-clock time
- require every imported session adapter and every local run to emit it

### 4. Add explicit policy evaluation before run start

Policies should cover:

- max token budget
- max USD budget
- max validation time
- allowed providers/models
- allowed workspace mode
- allowed patch size

### 5. Treat recommendations as executable product units

Each recommendation should have:

- evidence
- expected savings
- confidence
- affected workflow
- remediation command or setting change
- resolution tracking

## Quality And Release Plan

### Release gates that should exist before launch

- `npm ci`
- root build and tests
- lite local stack smoke
- mock local agent profile smoke
- mock local agent bounded-run smoke on the repo
- cloud web typecheck
- cloud worker typecheck and tests
- website build
- VS Code build/package smoke
- Python smoke
- docs drift and docs link checks

### New tests to add

- repo-scale local agent budget regression tests
- queue deduplication and recommendation aging
- `local up --json` stdout contract tests
- stale-state dashboard tests
- Windows-specific workspace binary resolution tests
- package-boundary integrity tests for every declared workspace

### Operational hardening

- shorten failure envelopes and link to artifacts instead of dumping full logs
- mark stale local stack state explicitly
- record run phase duration metrics
- cap repair retries by predicted remaining value, not only count

## Launch Checklist

This repo is ready for a public launch only when all of the following are true:

- clean clone installs without missing internal packages
- lite local stack boot returns deterministic JSON and healthy dashboard state
- repo-scale mock local run completes inside a reasonable time budget
- profile mode consistently recommends cheaper execution paths before waste happens
- Cloud and website lanes build from the same checkout
- terminal UI supports daily operator usage
- product messaging leads with saved money and governance, not generic AI assistance

## Recommended Execution Order

1. Repair monorepo package truth and release contracts.
2. Make `profile` and `preflight` the center of the product.
3. Turn imported session support into a first-class comparative workflow.
4. Upgrade `cad ui` into the default operator console.
5. Launch solo-developer pricing first.
6. Add team governance once the savings story is measurable and trusted.

## Short Version

ContextOS should launch as a **local-first token intelligence product for agentic coding**, not as a general autonomous agent platform.

If the product helps developers answer these five questions quickly, it will be valuable:

1. What is going to cost me tokens before I run it?
2. What wasted the most tokens after I ran it?
3. Which tool or route would have been cheaper for the same task?
4. Which fixes should I apply to reduce waste next time?
5. How much money did I actually save over time?
