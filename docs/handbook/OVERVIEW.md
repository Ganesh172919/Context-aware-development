---
doc_id: DOC-HANDBOOK-OVERVIEW
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
  - stakeholder
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/README.md
  - README.md
  - docs/ARCHITECTURE.md
---

# Project Overview

## Purpose

ContextOS is a local-first developer system for AI-assisted software delivery.
Its purpose is to reduce context waste, improve run reproducibility, and make agent-assisted coding workflows easier to inspect, validate, and optimize.

## The Problem It Solves

Most AI coding workflows break down in the same places:

- too much irrelevant context is sent to the model
- useful context is missing or inconsistently reused
- agent runs are hard to inspect after the fact
- costs and token waste are visible only after money and time are already lost
- IDE integrations and hosted surfaces drift away from the actual core logic

ContextOS addresses that by treating developer context as a managed system rather than an ad hoc prompt.

## Core Design Idea

The central design idea is simple:

- store important context as structured, reviewable local data
- retrieve only the context needed for the current task
- execute agent work in a review-first, artifact-backed flow
- capture enough trace and optimization data to improve the next run

That leads to three product pillars:

- `Retrieve`: package the smallest useful context bundle for a task
- `Run`: execute a local-first agent workflow with budgets, evidence, and staged output
- `Optimize`: inspect waste, cache reuse, and opportunities to lower cost or improve relevance

## Target Audience

Primary audience:

- individual developers using AI agents in local repositories
- contributors building or extending ContextOS itself
- teams experimenting with reproducible local-plus-cloud agent workflows

Secondary audience:

- researchers studying context selection, traceability, and agent memory
- platform engineers integrating the SDK or CLI into other developer tools

## Key Features

- deterministic context packaging with explicit budget controls
- file-backed context, goals, decisions, invariants, components, and iteration history
- CLI-first workflows that remain usable without a hosted backend
- TypeScript SDK for programmatic integration
- review-first local agent runs with persisted run artifacts
- retrieval diagnostics, tuning flows, and feedback-driven improvement loops
- local runtime caches for retrieval and search acceleration
- optional cloud control plane, runner, and dashboard surfaces
- documentation, docs checks, and traceability expectations treated as part of the system

## Real-World Use Cases

### 1. Local AI-assisted feature delivery

A developer wants to implement a change in a large repo without sending the whole repository to a model.
ContextOS can package only the relevant context, run a local agent flow, and save a patch plus evidence for review.

### 2. Repository health and governance

A maintainer wants repeatable checks over context, registries, docs, and run artifacts.
ContextOS provides validation, docs checks, metrics, and release verification commands.

### 3. Retrieval experimentation

A contributor wants to improve relevance and reduce token waste.
ContextOS includes retrieval strategies, profiling, evaluation suites, and tuning workflows.

### 4. IDE integration without logic drift

A VS Code extension or another tool wants to expose project workflows while keeping one source of truth.
ContextOS keeps the CLI as the contract and uses thin wrappers on top.

### 5. Local-to-cloud coordination

A team wants to keep core logic local-first while optionally adding a hosted dashboard, runners, and billing.
ContextOS separates the cloud control plane from the core CLI/SDK lane instead of making the cloud service mandatory.

## Product Boundaries

Stable root lane:

- `cad` CLI
- TypeScript SDK exported by `context-aware-development`
- local stores and run artifacts that power the core workflows

Active but secondary or optional lanes:

- `cloud/` hosted control plane
- `context-ide/vscode/` editor wrapper
- `website/` docs site and marketing surface
- `platform/` experimental Python lane
- `agent-cognition-research/` and `research/` research and reproducibility surfaces

## What Success Looks Like

When the system is working well:

- developers can run `cad` commands from a repo and get deterministic, inspectable results
- retrieval chooses relevant context without bloating prompts
- local-agent runs produce evidence and staged patches rather than hidden mutations
- optimization output helps reduce future run cost and waste
- IDE and cloud surfaces remain wrappers or extensions of the CLI, not forks of it
