/**
 * Context quality diagnostics.
 *
 * `runContextDoctor()` scans context units and reports actionable findings that
 * can degrade retrieval quality or maintenance quality.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { createHash } from 'node:crypto';
import { ContextStore } from './contextStore.js';
import type { ParsedContextUnit } from './io.js';
import { canonicalizeRetrievalText, precomputeRetrievalHaystacks } from './retrieval.js';
import { tokenizeOrdered, tokenizeUnique } from '../shared/tokenization.js';

export type ContextDoctorSeverity = 'low' | 'medium' | 'high';

export type ContextDoctorCategory =
  | 'sparse_signal'
  | 'weak_related_links'
  | 'stale_evidence_reference'
  | 'overlong_statement'
  | 'overdue_review'
  | 'possible_duplicate';

export type ContextDoctorFinding = {
  id: string;
  severity: ContextDoctorSeverity;
  category: ContextDoctorCategory;
  unit_id: string;
  message: string;
  suggestion: string;
};

export type ContextDoctorUnitGroup = {
  unit_id: string;
  highest_severity: ContextDoctorSeverity;
  finding_count: number;
  categories: ContextDoctorCategory[];
  remediation: string;
};

export type ContextDoctorReport = {
  generated_at: string;
  summary: {
    total: number;
    by_category: Record<string, number>;
    by_severity: Record<string, number>;
  };
  grouped_by_unit: ContextDoctorUnitGroup[];
  findings: ContextDoctorFinding[];
};

export type RunContextDoctorOptions = {
  projectRoot?: string;
  contextRoot?: string;
  maxFindings?: number;
  today?: string;
};

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function severityRank(value: ContextDoctorSeverity): number {
  if (value === 'high') return 0;
  if (value === 'medium') return 1;
  return 2;
}

function findingId(unitId: string, category: ContextDoctorCategory): string {
  return `FND-${unitId}-${category}`;
}

function parseYyyyMmDdToUtcDay(dateString: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString);
  if (!match) {
    throw new Error(`Invalid date ${dateString}; expected YYYY-MM-DD`);
  }
  const year = Number.parseInt(match[1] ?? '', 10);
  const month = Number.parseInt(match[2] ?? '', 10);
  const day = Number.parseInt(match[3] ?? '', 10);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    throw new Error(`Invalid date ${dateString}; expected YYYY-MM-DD`);
  }
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

function todayYyyyMmDd(): string {
  return new Date().toISOString().slice(0, 10);
}

function hashSha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

const CATEGORY_REMEDIATION: Record<ContextDoctorCategory, string> = {
  sparse_signal:
    'Expand statement and rationale with concrete intent, constraints, and expected impact.',
  weak_related_links:
    'Add related CTX references so layered retrieval can expand along intent links.',
  stale_evidence_reference:
    'Update or remove stale source references; keep evidence paths repository-valid.',
  overlong_statement:
    'Shorten statement to key intent and move detail into rationale/evidence to preserve package budgets.',
  overdue_review:
    'Review this unit and refresh validity.reviewed/last_reviewed so retrieval favors fresh context.',
  possible_duplicate:
    'Consolidate duplicate units or link them via related to enforce one-fact-one-place.'
};

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function looksLikeRepoPath(reference: string): boolean {
  const trimmed = reference.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return false;
  if (trimmed.startsWith('git+')) return false;
  if (trimmed.includes(' ')) return false;
  return (
    trimmed.includes('/') ||
    trimmed.includes('\\') ||
    trimmed.endsWith('.md') ||
    trimmed.endsWith('.ts') ||
    trimmed.endsWith('.json') ||
    trimmed.endsWith('.yml') ||
    trimmed.endsWith('.yaml')
  );
}

async function checkStaleEvidenceReferences(
  projectRoot: string,
  unit: ParsedContextUnit
): Promise<ContextDoctorFinding[]> {
  const findings: ContextDoctorFinding[] = [];
  for (const reference of unit.source.references) {
    if (!looksLikeRepoPath(reference)) continue;
    const resolved = path.resolve(projectRoot, reference);
    const exists = await pathExists(resolved);
    if (exists) continue;
    findings.push({
      id: findingId(unit.id, 'stale_evidence_reference'),
      severity: 'high',
      category: 'stale_evidence_reference',
      unit_id: unit.id,
      message: `Source reference not found in repository: ${reference}`,
      suggestion: 'Update source.references to valid repo paths or remove stale references.'
    });
  }
  return findings;
}

function checkOverdueReview(
  todayDay: number,
  unit: ParsedContextUnit
): ContextDoctorFinding | undefined {
  const reviewedDay = parseYyyyMmDdToUtcDay(unit.validity.reviewed);
  const dueDay = reviewedDay + unit.validity.review_interval_days;
  const daysOverdue = todayDay - dueDay;
  if (daysOverdue <= 0) return undefined;
  const severity: ContextDoctorSeverity =
    daysOverdue >= 30 ? 'high' : daysOverdue >= 7 ? 'medium' : 'low';
  return {
    id: findingId(unit.id, 'overdue_review'),
    severity,
    category: 'overdue_review',
    unit_id: unit.id,
    message: `Review overdue by ${daysOverdue} day(s).`,
    suggestion: 'Run `cad ctx review mark <id> --today <YYYY-MM-DD>` to refresh review metadata.'
  };
}

type DuplicateCandidate = {
  severity: ContextDoctorSeverity;
  peers: string[];
  reason: 'haystack_hash' | 'token_jaccard';
};

function jaccardScore(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  if (union <= 0) return 0;
  return intersection / union;
}

function compareSeverity(a: ContextDoctorSeverity, b: ContextDoctorSeverity): number {
  return severityRank(a) - severityRank(b);
}

function updateDuplicateCandidate(
  target: Map<string, DuplicateCandidate>,
  unitId: string,
  peerId: string,
  next: { severity: ContextDoctorSeverity; reason: DuplicateCandidate['reason'] }
): void {
  const existing = target.get(unitId);
  if (!existing) {
    target.set(unitId, { severity: next.severity, peers: [peerId], reason: next.reason });
    return;
  }
  if (!existing.peers.includes(peerId)) {
    existing.peers.push(peerId);
    existing.peers.sort((a, b) => a.localeCompare(b));
  }
  if (compareSeverity(next.severity, existing.severity) < 0) {
    existing.severity = next.severity;
    existing.reason = next.reason;
  }
}

function checkPossibleDuplicates(units: ParsedContextUnit[]): ContextDoctorFinding[] {
  if (units.length <= 1) return [];

  const duplicateById = new Map<string, DuplicateCandidate>();
  const haystackCache = precomputeRetrievalHaystacks(units);
  const hashGroups = new Map<string, string[]>();

  for (const unit of units) {
    const haystack = haystackCache.get(unit.id) ?? '';
    const canonical = canonicalizeRetrievalText(haystack);
    const hash = hashSha256(canonical);
    const list = hashGroups.get(hash) ?? [];
    list.push(unit.id);
    hashGroups.set(hash, list);
  }

  for (const ids of hashGroups.values()) {
    const sorted = ids.slice().sort((a, b) => a.localeCompare(b));
    if (sorted.length <= 1) continue;
    for (const id of sorted) {
      for (const peer of sorted) {
        if (peer === id) continue;
        updateDuplicateCandidate(duplicateById, id, peer, {
          severity: 'medium',
          reason: 'haystack_hash'
        });
      }
    }
  }

  const tokenById = new Map<string, Set<string>>();
  for (const unit of units) {
    const tokenSet = new Set(
      tokenizeUnique(
        [
          unit.type,
          unit.scope.level,
          unit.statement,
          unit.rationale,
          ...unit.tags,
          ...unit.scope.components,
          ...unit.scope.applies_to
        ].join('\n')
      )
    );
    tokenById.set(unit.id, tokenSet);
  }

  const sortedUnits = units.slice().sort((a, b) => a.id.localeCompare(b.id));
  const fallbackThreshold = 0.9;
  for (let i = 0; i < sortedUnits.length; i += 1) {
    const a = sortedUnits[i];
    if (!a) continue;
    const aSet = tokenById.get(a.id);
    if (!aSet) continue;
    for (let j = i + 1; j < sortedUnits.length; j += 1) {
      const b = sortedUnits[j];
      if (!b) continue;
      const bSet = tokenById.get(b.id);
      if (!bSet) continue;
      const score = jaccardScore(aSet, bSet);
      if (score < fallbackThreshold) continue;
      updateDuplicateCandidate(duplicateById, a.id, b.id, {
        severity: 'low',
        reason: 'token_jaccard'
      });
      updateDuplicateCandidate(duplicateById, b.id, a.id, {
        severity: 'low',
        reason: 'token_jaccard'
      });
    }
  }

  const findings: ContextDoctorFinding[] = [];
  for (const unitId of [...duplicateById.keys()].sort((a, b) => a.localeCompare(b))) {
    const duplicate = duplicateById.get(unitId);
    if (!duplicate) continue;
    findings.push({
      id: findingId(unitId, 'possible_duplicate'),
      severity: duplicate.severity,
      category: 'possible_duplicate',
      unit_id: unitId,
      message: `Potential duplicate context with: ${duplicate.peers.join(', ')} (${duplicate.reason}).`,
      suggestion:
        'Merge duplicated statements or add related links and clearly mark the canonical source unit.'
    });
  }
  return findings;
}

async function findingsForUnit(
  projectRoot: string,
  unit: ParsedContextUnit,
  todayDay: number
): Promise<ContextDoctorFinding[]> {
  const findings: ContextDoctorFinding[] = [];
  const statementTokens = tokenizeOrdered(unit.statement);
  const rationaleTokens = tokenizeOrdered(unit.rationale);

  if (statementTokens.length < 8 || rationaleTokens.length < 12) {
    findings.push({
      id: findingId(unit.id, 'sparse_signal'),
      severity: 'medium',
      category: 'sparse_signal',
      unit_id: unit.id,
      message: 'Statement/rationale appears sparse for durable retrieval.',
      suggestion:
        'Expand statement and rationale with explicit intent, constraints, and decision context.'
    });
  }

  if (
    unit.related.length === 0 &&
    ['decision', 'tradeoff', 'architecture_intent', 'process'].includes(unit.type)
  ) {
    findings.push({
      id: findingId(unit.id, 'weak_related_links'),
      severity: 'low',
      category: 'weak_related_links',
      unit_id: unit.id,
      message: 'No related context links are present for a relationship-heavy context type.',
      suggestion: 'Add related CTX ids to improve retrieval graph expansion quality.'
    });
  }

  if (unit.statement.length > 320) {
    findings.push({
      id: findingId(unit.id, 'overlong_statement'),
      severity: 'medium',
      category: 'overlong_statement',
      unit_id: unit.id,
      message: `Statement length (${unit.statement.length}) is likely too long for budgeted packaging.`,
      suggestion: 'Keep statement concise and move detail to rationale/evidence when possible.'
    });
  }

  const overdue = checkOverdueReview(todayDay, unit);
  if (overdue) findings.push(overdue);
  findings.push(...(await checkStaleEvidenceReferences(projectRoot, unit)));
  return findings;
}

export async function runContextDoctor(
  options?: RunContextDoctorOptions
): Promise<ContextDoctorReport> {
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const contextRoot = path.resolve(projectRoot, options?.contextRoot ?? 'Context');
  const today = options?.today ?? todayYyyyMmDd();
  const todayDay = parseYyyyMmDdToUtcDay(today);
  const store = new ContextStore({ rootDir: contextRoot });
  const units = await store.list();

  const findings: ContextDoctorFinding[] = [];
  for (const unit of units) {
    findings.push(...(await findingsForUnit(projectRoot, unit, todayDay)));
  }
  findings.push(...checkPossibleDuplicates(units));

  const uniqueById = new Map<string, ContextDoctorFinding>();
  for (const finding of findings) {
    if (!uniqueById.has(finding.id)) uniqueById.set(finding.id, finding);
  }

  const ranked = [...uniqueById.values()].sort(
    (a, b) =>
      severityRank(a.severity) - severityRank(b.severity) ||
      a.unit_id.localeCompare(b.unit_id) ||
      a.category.localeCompare(b.category)
  );
  const limited =
    options?.maxFindings && options.maxFindings > 0 ? ranked.slice(0, options.maxFindings) : ranked;

  const byCategory: Record<string, number> = {};
  const bySeverity: Record<string, number> = {};
  for (const finding of limited) {
    increment(byCategory, finding.category);
    increment(bySeverity, finding.severity);
  }

  const groups = new Map<string, ContextDoctorFinding[]>();
  for (const finding of limited) {
    const list = groups.get(finding.unit_id) ?? [];
    list.push(finding);
    groups.set(finding.unit_id, list);
  }
  const groupedByUnit: ContextDoctorUnitGroup[] = [...groups.entries()]
    .map(([unitId, unitFindings]) => {
      const categories: ContextDoctorCategory[] = [
        ...new Set(unitFindings.map((finding) => finding.category))
      ].sort((a, b) => a.localeCompare(b));
      const highest = unitFindings
        .map((finding) => finding.severity)
        .sort((a, b) => severityRank(a) - severityRank(b))[0];
      const highestSeverity: ContextDoctorSeverity = highest ?? 'low';
      const remediation = categories.map((category) => CATEGORY_REMEDIATION[category]).join(' ');
      return {
        unit_id: unitId,
        highest_severity: highestSeverity,
        finding_count: unitFindings.length,
        categories,
        remediation
      };
    })
    .sort(
      (a, b) =>
        severityRank(a.highest_severity) - severityRank(b.highest_severity) ||
        a.unit_id.localeCompare(b.unit_id)
    );

  return {
    generated_at: new Date().toISOString(),
    summary: {
      total: limited.length,
      by_category: byCategory,
      by_severity: bySeverity
    },
    grouped_by_unit: groupedByUnit,
    findings: limited
  };
}

export function renderContextDoctorMarkdown(report: ContextDoctorReport): string {
  const lines: string[] = [];
  lines.push('# Context Doctor Report');
  lines.push('');
  lines.push(`Generated at: ${report.generated_at}`);
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(`- Total findings: ${report.summary.total}`);
  lines.push(`- High: ${report.summary.by_severity.high ?? 0}`);
  lines.push(`- Medium: ${report.summary.by_severity.medium ?? 0}`);
  lines.push(`- Low: ${report.summary.by_severity.low ?? 0}`);
  lines.push('');
  lines.push('## Grouped Remediation');
  lines.push('');
  if (report.grouped_by_unit.length === 0) {
    lines.push('- No findings.');
  } else {
    for (const group of report.grouped_by_unit) {
      lines.push(
        `- ${group.unit_id} (${group.highest_severity}, ${group.finding_count} finding${group.finding_count === 1 ? '' : 's'})`
      );
      lines.push(`  categories: ${group.categories.join(', ')}`);
      lines.push(`  remediation: ${group.remediation}`);
    }
  }
  lines.push('');
  lines.push('## Detailed Findings');
  lines.push('');
  if (report.findings.length === 0) {
    lines.push('- No findings.');
  } else {
    for (const finding of report.findings) {
      lines.push(
        `- ${finding.severity.toUpperCase()} ${finding.unit_id} ${finding.category}: ${finding.message}`
      );
      lines.push(`  suggestion: ${finding.suggestion}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}
