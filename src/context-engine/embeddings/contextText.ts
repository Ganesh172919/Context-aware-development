import type { ParsedContextUnit } from '../io.js';
import type { ContextCompiledIndexUnit } from '../indexRenderer.js';

export function contextUnitToEmbeddingText(unit: ParsedContextUnit): string {
  return [
    unit.id,
    unit.type,
    unit.scope.level,
    ...unit.scope.components,
    ...unit.scope.applies_to,
    unit.statement,
    unit.rationale,
    ...unit.tags,
    ...unit.related
  ].join('\n');
}

export function compiledIndexUnitToEmbeddingText(entry: ContextCompiledIndexUnit): string {
  return [
    entry.id,
    entry.type,
    entry.scope.level,
    ...entry.scope.components,
    ...entry.scope.applies_to,
    entry.statement,
    entry.rationale,
    ...entry.tags,
    ...entry.related
  ].join('\n');
}

