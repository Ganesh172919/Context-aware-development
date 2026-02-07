/**
 * YAML serialization helpers for context units.
 *
 * ContextOS uses YAML as a human-friendly storage format, but stable ordering
 * matters for:
 * - diff readability,
 * - deterministic bundle normalization,
 * - character-budget accounting in retrieval.
 *
 * `formatContextUnitAsYaml()` reorders fields into a stable layout before
 * stringifying, so the same unit tends to serialize the same way over time.
 */
import YAML from 'yaml';
import type { ContextUnit } from './contextUnitSchema.js';

export function formatContextUnitAsYaml(unit: ContextUnit): string {
  const ordered = {
    id: unit.id,
    type: unit.type,
    scope: unit.scope,
    statement: unit.statement,
    rationale: unit.rationale,
    source: unit.source,
    evidence: unit.evidence,
    validity: unit.validity,
    confidence: unit.confidence,
    tags: unit.tags,
    related: unit.related,
    last_reviewed: unit.last_reviewed
  };
  const yaml = YAML.stringify(ordered, {
    lineWidth: 1000
  }).trimEnd();
  return yaml;
}
