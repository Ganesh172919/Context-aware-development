# Component Registry Entry Template

## Usage

Use this template when registering new components.
Copy and fill in all relevant fields.

---

## Template

```yaml
# Component Entry

id: COMP-XXX # Assign unique ID
name: <Human-readable name>
type: <structural|data|behavioral|infrastructure>/<subtype>
status: <proposed|in_development|testing|active|deprecated|archived>
stability: <experimental|alpha|beta|stable|frozen>

## Location

location:
  path: <File path or directory>
  module: <Containing module>
  namespace: <Namespace if applicable>

## Purpose

purpose:
  description: |
    <What this component does>

  intent: |
    <Why this component exists>

  non_goals:
    - <What this component does NOT do>

## Interfaces

interfaces:
  provides:
    - name: <What this exposes>
      type: <function|class|endpoint|event|etc>
      description: <Brief description>

  requires:
    - name: <What this depends on>
      component: <Providing component>
      type: <Dependency type>

## Relationships

relationships:
  dependencies:
    - component: <Component ID>
      reason: <Why this dependency>

  dependents:
    - component: <Component ID>
      reason: <Why they depend on this>

  related:
    - component: <Component ID>
      relationship: <How they're related>

## Quality

quality:
  test_coverage: <percentage or description>
  documentation: <none|minimal|adequate|comprehensive>
  technical_debt: <none|low|medium|high>

## History

history:
  created: YYYY-MM-DD
  created_by: <Iteration or decision ID>
  last_modified: YYYY-MM-DD
  modification_count: <number>
  version: <semantic version if applicable>

## Metadata

metadata:
  owner: <Responsible entity>
  tags:
    - <tag1>
    - <tag2>
  notes: |
    <Additional information>
```

---

## Field Guidelines

### Required Fields

| Field               | Description                         |
| ------------------- | ----------------------------------- |
| id                  | Unique identifier (COMP-XXX format) |
| name                | Human-readable name                 |
| type                | Category of component               |
| status              | Current lifecycle status            |
| location.path       | Where to find this component        |
| purpose.description | What it does                        |

### Recommended Fields

| Field          | Description                 |
| -------------- | --------------------------- |
| stability      | How stable the interface is |
| purpose.intent | Why it exists               |
| interfaces     | What it provides/requires   |
| relationships  | How it connects to others   |

### Optional Fields

| Field           | Description              |
| --------------- | ------------------------ |
| quality         | Quality metrics          |
| metadata.notes  | Additional context       |
| history.version | For versioned components |

---

## Component Types Reference

### Structural Components

```yaml
types:
  structural/module: Self-contained functional unit
  structural/service: Long-running process
  structural/library: Reusable code collection
  structural/interface: Contract definition
```

### Data Components

```yaml
types:
  data/model: Data structure definition
  data/schema: Data validation rules
  data/store: Data persistence mechanism
  data/migration: Data transformation
```

### Behavioral Components

```yaml
types:
  behavioral/handler: Request/event processor
  behavioral/transformer: Data transformer
  behavioral/validator: Input validator
  behavioral/orchestrator: Workflow coordinator
```

### Infrastructure Components

```yaml
types:
  infrastructure/config: Configuration
  infrastructure/utility: Helper functions
  infrastructure/adapter: External system bridge
  infrastructure/middleware: Request pipeline
```

---

## Examples

### Minimal Entry

```yaml
id: COMP-101
name: User Service
type: structural/service
status: active
stability: stable

location:
  path: /src/services/user/
  module: services

purpose:
  description: Manages user accounts and authentication
```

### Full Entry

```yaml
id: COMP-102
name: Payment Processor
type: behavioral/handler
status: active
stability: beta

location:
  path: /src/handlers/payment/
  module: payments
  namespace: app.payments

purpose:
  description: |
    Processes payment transactions including charges,
    refunds, and voids

  intent: |
    Centralize payment logic to ensure consistent
    handling across all payment flows

  non_goals:
    - Does NOT store payment credentials
    - Does NOT handle subscription billing

interfaces:
  provides:
    - name: processPayment
      type: function
      description: Execute a payment transaction
    - name: refundPayment
      type: function
      description: Refund a previous payment

  requires:
    - name: PaymentGateway
      component: COMP-050
      type: adapter

relationships:
  dependencies:
    - component: COMP-050
      reason: External payment processing
    - component: COMP-030
      reason: Transaction logging

  dependents:
    - component: COMP-200
      reason: Order completion requires payment

  related:
    - component: COMP-103
      relationship: Sibling payment components

quality:
  test_coverage: 85%
  documentation: adequate
  technical_debt: low

history:
  created: 2024-01-15
  created_by: DEC-025
  last_modified: 2024-03-01
  modification_count: 7
  version: 2.1.0

metadata:
  owner: payments_team
  tags:
    - payments
    - critical_path
    - pci_scope
  notes: |
    Part of PCI compliance scope.
    Requires security review for changes.
```

---

## Status Transition Rules

```
VALID_TRANSITIONS:
  proposed → in_development
  in_development → testing
  testing → active
  testing → in_development (issues found)
  active → deprecated
  deprecated → archived

INVALID_TRANSITIONS:
  proposed → active (must go through development)
  archived → active (must re-create)
```

---

## Best Practices

1. **Register early**: Create entry when starting development
2. **Update often**: Keep entry current with component
3. **Link relationships**: Components don't exist in isolation
4. **Document intent**: Why matters more than what
5. **Track dependencies**: Both what you need and what needs you

---

_A component not registered might as well not exist for agents trying to understand the system._

---

## Learning Notes (Added)

### Where components live and how theyâ€™re used

Components are stored in:

- `agent-cognition-research/registries/component_registry.md`

They support:

- discovery (“what exists?”),
- dependency discipline (graph/audit),
- and IDE workflows (inferring a component for an active file).

Useful commands:

```powershell
node dist/cli.js comp validate
node dist/cli.js comp audit --json
node dist/cli.js comp graph --format mermaid --out docs/component-graph.mmd
```

### Practical tip: treat components as “stable nouns”

Components work best when they are relatively stable concepts (services, subsystems, packages) rather than:

- temporary branches,
- single tickets,
- or one-off scripts.

If a component is short-lived, consider recording it as an iteration artifact instead.
