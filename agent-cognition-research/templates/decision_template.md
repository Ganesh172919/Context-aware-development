# Decision Record Template

## Usage

Use this template when recording significant decisions.
Copy this template and fill in all relevant fields.

---

## Template

```yaml
# Decision Record

id: DEC-XXX # Assign unique ID
title: <Short descriptive title>
type: <architectural|design|priority|scope|process>
status: <proposed|decided|superseded|reversed>
date: YYYY-MM-DD

## Decision

statement: |
  <Clear statement of what was decided>

rationale: |
  <Why this decision was made>

## Context

situation: |
  <What prompted this decision?>

constraints:
  - <Constraint 1>
  - <Constraint 2>

goals_served:
  - <Goal 1>
  - <Goal 2>

system_state: |
  <Relevant state of the system at decision time>

## Alternatives Considered

alternatives:
  - option: <Alternative 1>
    pros:
      - <Advantage 1>
      - <Advantage 2>
    cons:
      - <Disadvantage 1>
      - <Disadvantage 2>
    rejection_reason: <Why not chosen>

  - option: <Alternative 2>
    pros:
      - <Advantage 1>
    cons:
      - <Disadvantage 1>
    rejection_reason: <Why not chosen>

## Consequences

expected:
  - <Expected outcome 1>
  - <Expected outcome 2>

risks:
  - <Potential risk 1>
  - <Potential risk 2>

mitigation:
  - <How risks are addressed>

## Relationships

components_affected:
  - <Component 1>
  - <Component 2>

supersedes: <Previous decision ID if any>
related_decisions:
  - <Related decision ID 1>
  - <Related decision ID 2>

## Metadata

decision_maker: <Who/what made this decision>
confidence: <high|medium|low>
reversibility: <easy|moderate|difficult|irreversible>
review_date: YYYY-MM-DD # When to revisit this decision
tags:
  - <tag1>
  - <tag2>
```

---

## Field Guidelines

### Required Fields

| Field     | Description                        |
| --------- | ---------------------------------- |
| id        | Unique identifier (DEC-XXX format) |
| title     | Short, descriptive name            |
| type      | Category of decision               |
| statement | What was decided                   |
| rationale | Why it was decided                 |

### Recommended Fields

| Field                 | Description                  |
| --------------------- | ---------------------------- |
| alternatives          | Options that were considered |
| expected consequences | What should happen           |
| components_affected   | What this impacts            |

### Optional Fields

| Field       | Description                 |
| ----------- | --------------------------- |
| risks       | Potential negative outcomes |
| mitigation  | How risks are addressed     |
| review_date | When to revisit             |

---

## Examples

### Minimal Decision

```yaml
id: DEC-042
title: Use HTTPS for all endpoints
type: design
status: decided
date: 2024-03-15

statement: 'All API endpoints must use HTTPS'
rationale: 'Security requirement, industry standard'

components_affected: [api_gateway, all_endpoints]
```

### Full Decision

```yaml
id: DEC-043
title: Implement Caching Layer
type: architectural
status: decided
date: 2024-03-15

statement: |
  Add Redis caching layer between API and database

rationale: |
  Reduce database load and improve response times for
  frequently accessed data

context:
  situation: Database becoming bottleneck under load
  constraints:
    - Budget limits cloud database scaling
    - Must maintain data consistency
  goals_served:
    - P95 response time under 200ms
    - Handle 10x traffic growth
  system_state: |
    Current P95: 800ms
    Database at 80% capacity

alternatives:
  - option: Scale database vertically
    pros: [Simple, no code changes]
    cons: [Expensive, has limits]
    rejection_reason: Cost prohibitive

  - option: Database read replicas
    pros: [Distributed load]
    cons: [Replication lag, complexity]
    rejection_reason: Consistency concerns

expected:
  - P95 drops to under 200ms
  - Database load reduced by 70%

risks:
  - Cache invalidation bugs
  - Memory pressure

mitigation:
  - TTL-based invalidation with conservative TTLs
  - Memory monitoring and alerts

components_affected:
  - api_layer
  - data_access_layer
  - infrastructure

related_decisions:
  - DEC-012 # Original architecture

decision_maker: architecture_team
confidence: high
reversibility: moderate
review_date: 2024-06-15
tags: [performance, infrastructure, caching]
```

---

## Best Practices

1. **Be specific**: "Use X" is better than "Consider using X"
2. **Include rationale**: Future readers need to understand why
3. **Document alternatives**: Shows thoroughness, prevents re-debate
4. **Link relationships**: Decisions don't exist in isolation
5. **Set review dates**: Decisions may need revisiting

---

_A decision without documentation will be re-debated. A decision with documentation enables progress._

---

## Learning Notes (Added)

### Where decisions live in this repository

Decisions are stored in a machine-parsed registry:

- `agent-cognition-research/registries/decision_history.md`

The registry is YAML inside a Markdown code fence with strict anchors. Prefer using the CLI:

```powershell
node dist/cli.js dec add --from docs/examples/decision.yml
node dist/cli.js dec validate
node dist/cli.js check
```

### Decision vs context unit (practical distinction)

- A **decision record** answers: “what did we choose and why, including alternatives?”
- A **context unit** answers: “what claim should future work treat as decision-shaping memory?”

In practice, a significant architectural change often produces both:

- one decision record (auditable rationale + alternatives),
- and one or more context units (atomic constraints/principles derived from the decision).

### Keeping decisions usable over time

The most helpful decision records:

- include rejected alternatives (so future maintainers donâ€™t restart the debate),
- include a review date for reversible decisions,
- link to affected components and goals so retrieval can find them.
