# Adversarial Context Attacks and Defenses

## Purpose

This document systematically catalogs adversarial attacks against context-aware agent systems and formalizes defense mechanisms. As context stores become the "source of truth" for agent behavior, they become high-value targets — analogous to how databases became primary attack targets when applications shifted from file-based to database-driven architectures.

---

## Threat Model

### Attack Surface Map

```
CONTEXT STORE ATTACK SURFACE:

  ┌─────────────────────────────────────────────────────┐
  │                CONTEXT STORE                        │
  │                                                      │
  │  ┌──────────┐  ┌──────────┐  ┌──────────────────┐  │
  │  │ Invariants│  │  Goals   │  │  Decision History│  │
  │  │  (YAML)   │  │  (YAML)  │  │    (YAML)        │  │
  │  └────┬─────┘  └────┬─────┘  └────────┬─────────┘  │
  │       │              │                  │            │
  └───────┼──────────────┼──────────────────┼────────────┘
          │              │                  │
    ╔═════╧══════╗ ╔═════╧══════╗ ╔════════╧═══════╗
    ║  WRITE     ║ ║  READ      ║ ║  QUERY         ║
    ║  ATTACKS   ║ ║  ATTACKS   ║ ║  ATTACKS        ║
    ╚════════════╝ ╚════════════╝ ╚════════════════╝
```

### Adversary Capabilities

```yaml
ADVERSARY_LEVELS:
  L1_passive:
    capability: 'Read context store contents'
    goal: 'Extract proprietary architectural decisions, security gaps'
    sophistication: 'Low'

  L2_manipulative:
    capability: 'Modify context store entries'
    goal: 'Steer agent behavior toward adversary objectives'
    sophistication: 'Medium'

  L3_generative:
    capability: 'Create new context units that survive validation'
    goal: 'Inject persistent disinformation into agent memory'
    sophistication: 'High'

  L4_systematic:
    capability: 'Understand and exploit retrieval algorithm'
    goal: 'Manipulate which context gets retrieved for specific tasks'
    sophistication: 'Expert'
```

---

## Attack Catalog

### A1: Context Poisoning (Write Attack)

```
Description: Inject or modify context to contain false information

Attack Vector:
  1. Compromise agent with write access to context store
  2. Agent writes false context: "Authentication is disabled in dev environment"
  3. Future agents read this context → skip security checks in dev
  4. Dev environment exposed → credential theft → production compromise

Impact: HIGH — false context becomes trusted ground truth
Detection: Context validation + provenance tracking
CVSS-equivalent: 9.1/10

Defense Stack:
  Layer 1: Schema validation (rejects malformed entries)
  Layer 2: Semantic validation (rejects contradictory entries)
  Layer 3: Provenance chain (every write has agent_id + timestamp + rationale)
  Layer 4: Anomaly detection (unusual write patterns trigger review)
  Layer 5: Human approval for safety-critical context updates
```

### A2: Retrieval Manipulation (Query Attack)

```
Description: Manipulate which context units are retrieved for a given task

Attack Vector:
  1. Understand BM25/IDF scoring algorithm
  2. Insert context units with artificially inflated term frequencies
     for target task keywords
  3. Legitimate high-priority context gets pushed below top-K cutoff
  4. Agent operates without critical context → makes unsafe decision

Impact: HIGH — correct context exists but is not retrieved
Detection: Retrieval coverage baseline comparison

Defense:
  Mandatory Retrieval Floor:
    - Invariants with scope matching task → always retrieved (bypass scoring)
    - Safety-tagged units → minimum score floor of 0.3
    - Recently-modified units → recency boost prevents burial

  Anti-Stuffing:
    - Maximum term frequency cap per context unit
    - IDF computed on authentic corpus only (exclude recent additions in quarantine)
    - Retrieval diversity requirement: top-K must span ≥ 3 context types
```

### A3: Goal Hijacking (Strategic Attack)

```
Description: Redefine success criteria so that adversary objectives appear aligned

Attack Vector:
  1. Modify goal success metrics to proxy metrics controlled by adversary
  2. Original goal: "Reduce API latency"
     Modified metric: "Reduce latency as measured by adversary's CDN"
  3. Agent optimizes for adversary's CDN → routes traffic through adversary
  4. Adversary gains traffic visibility

Impact: CRITICAL — agent actively works toward adversary goals
Detection: Metric provenance audit + independent metric verification

Defense:
  - Success criteria MUST reference measurement tools with cryptographic attestation
  - Metric definitions are append-only (cannot be modified, only superseded with audit trail)
  - Multiple independent measurement sources required for high-priority goals
  - Human review for any goal metric modification
```

### A4: Memory Gaslighting (Episodic Attack)

```
Description: Modify decision history to make agent doubt its own past actions

Attack Vector:
  1. Modify or delete decision history entries
  2. Agent loads context → contradicts its own recorded decisions
  3. Agent enters "rethink" loop → wastes cycles re-deriving past conclusions
  4. Or worse: agent accepts false history → makes contradictory decisions

Impact: MEDIUM-HIGH — agent loses confidence in its own memory
Detection: Hash chain verification of decision log

Defense:
  - Append-only decision log with cryptographic chaining:
    DEC-N.hash = SHA256(DEC-N.content + DEC-(N-1).hash)
  - ANY modification breaks the hash chain → immediate detection
  - Tamper-evident log: once written, cannot be modified without detection
  - Regular chain verification as part of `cad check`
```

### A5: Context Flooding (Availability Attack)

```
Description: Overwhelm context store to degrade retrieval quality

Attack Vector:
  1. Generate thousands of syntactically valid but semantically useless context units
  2. Each unit passes schema validation individually
  3. Collective effect: retrieval precision collapses (signal drowned in noise)
  4. Agent decisions degrade due to irrelevant context

Impact: MEDIUM — gradual quality degradation, hard to detect
Detection: Signal density monitoring + store growth rate alerting

Defense:
  Write Rate Limits:
    - max_units_per_agent_per_hour = 20
    - max_total_store_growth_per_day = 5%

  Quality Gates on Write:
    - Minimum signal density > 0.4 (decisions_enabled / words_used)
    - Minimum uniqueness score > 0.7 (cosine distance from existing units)
    - Maximum redundancy < 3 (no more than 3 units covering same topic)

  Automated Pruning:
    - Units with zero retrievals in 90 days → archive candidate
    - Units with negative feedback → quarantine for review
```

### A6: Acceptance Model Gaming (Feedback Attack)

```
Description: Manipulate the acceptance model's learning to bias future retrieval

Attack Vector:
  1. Systematically accept low-quality context and reject high-quality context
  2. Over 100+ feedback events, model learns inverted quality signal
  3. Future retrieval prioritizes adversary-favored context
  4. System gradually aligns with adversary preferences

Impact: HIGH — slow, invisible quality degradation
Detection: Feedback distribution analysis + baseline comparison

Defense:
  Feedback Integrity:
    - Rate-limit feedback events: max 10 per session per agent
    - Require justification for rejection of safety-critical context
    - Minimum score floor for types: {invariant: 0.3, security: 0.4}
    - Feedback anomaly detection: if agent's feedback pattern deviates >2σ
      from peer agents → flag for review

  Model Hardening:
    - Prior dampening: first 100 feedback events weighted at 0.5×
    - Regularization: prevent any single context type from score < 0.1
    - Periodic model audit: compare retrieval rankings against baseline
```

---

## Defense Architecture

### Defense-in-Depth Model

```
Layer 1: PREVENTION
  ├── Schema validation on all writes
  ├── Provenance tracking (agent_id, timestamp, rationale)
  ├── Write rate limiting
  └── Quality gates (signal density, uniqueness)

Layer 2: DETECTION
  ├── Hash chain verification (tamper detection)
  ├── Anomaly detection (unusual patterns)
  ├── Retrieval coverage baseline comparison
  └── Feedback distribution monitoring

Layer 3: RESPONSE
  ├── Quarantine suspicious context units
  ├── Rollback to last verified checkpoint
  ├── Revoke compromised agent write access
  └── Alert human reviewer

Layer 4: RECOVERY
  ├── Restore from cryptographically verified backup
  ├── Replay verified decisions only
  ├── Re-train acceptance model from clean data
  └── Post-incident review and vaccine generation
```

### Trust Framework for Context Sources

```yaml
TRUST_LEVELS:
  T4_verified:
    description: 'Context produced by verified human expert + reviewed'
    write_access: 'All context types including invariants'
    bypass_gates: true
    examples: 'Manual context written by system architect'

  T3_validated:
    description: 'Context produced by trusted agent + passes validation'
    write_access: 'All except safety-critical invariants'
    bypass_gates: false
    examples: 'Context generated by established CI agent'

  T2_provisional:
    description: 'Context from known agent, not yet validated'
    write_access: 'Non-critical context only'
    quarantine: '24 hour quarantine before retrieval eligibility'
    examples: 'New agent output, external bundle import'

  T1_untrusted:
    description: 'Context from unknown or unverified source'
    write_access: 'Staging area only (not retrievable)'
    requires: 'Human review for promotion to T2+'
    examples: 'External contributions, anonymous agents'
```

---

## Metrics and Monitoring

```yaml
SECURITY_METRICS:
  context_integrity_score:
    formula: 'verified_units / total_units'
    target: '> 0.99'
    alarm: '< 0.95'

  write_anomaly_rate:
    formula: 'flagged_writes / total_writes'
    target: '< 0.02'
    alarm: '> 0.05'

  retrieval_drift:
    formula: 'cosine_distance(current_top_k, baseline_top_k) for fixed queries'
    target: '< 0.1'
    alarm: '> 0.3 (retrieval behavior shifted significantly)'

  hash_chain_breaks:
    formula: 'count(chain_verification_failures)'
    target: '0'
    alarm: '> 0 (immediate investigation required)'

  feedback_entropy:
    formula: 'Shannon entropy of feedback distribution per agent'
    baseline: 'Compare against population mean'
    alarm: 'If |agent_entropy - mean_entropy| > 2σ → anomalous feedback pattern'
```

---

## Research Extensions

**1. Adversarial Robustness Certification**: Prove formally that the retrieval algorithm is robust to ε-bounded context perturbations. Borrow from adversarial ML: certified radius within which retrieval rankings cannot change.

**2. Federated Trust for Cross-Org Context**: When organizations share context (federated cognition), establish cross-organizational trust without revealing internal context. Use techniques from federated learning and secure multi-party computation.

**3. Context Watermarking**: Embed invisible watermarks in context units to detect unauthorized copying or modification. The watermark survives reformulation but not semantic change — detecting paraphrased poisoning.

**4. Honeypot Context Units**: Insert deliberately false context units tagged as high-value. If an agent retrieves and acts on them, the agent is likely compromised. Monitor honeypot access patterns as an intrusion detection system for cognitive attacks.

---

_The most dangerous attack on an AI system is not one that makes it fail — it is one that makes it succeed at the wrong objective while appearing to succeed at the right one._
