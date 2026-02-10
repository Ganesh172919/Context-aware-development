/**
 * Context quality diagnostics.
 *
 * `runContextDoctor()` scans context units and reports actionable findings that
 * can degrade retrieval quality or maintenance quality.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { ContextStore } from './contextStore.js';
import type { ParsedContextUnit } from './io.js';

export type ContextDoctorSeverity = 'low' | 'medium' | 'high';

export type ContextDoctorCategory =
  | 'sparse_signal'
  | 'weak_related_links'
  | 'stale_evidence_reference'
  | 'overlong_statement';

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
};

function increment(map: Record<string, number>, key: string): void {
  map[key] = (map[key] ?? 0) + 1;
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_-]+/g)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

function severityRank(value: ContextDoctorSeverity): number {
  if (value === 'high') return 0;
  if (value === 'medium') return 1;
  return 2;
}

function findingId(unitId: string, category: ContextDoctorCategory): string {
  return `FND-${unitId}-${category}`;
}

const CATEGORY_REMEDIATION: Record<ContextDoctorCategory, string> = {
  sparse_signal:
    'Expand statement and rationale with concrete intent, constraints, and expected impact.',
  weak_related_links:
    'Add related CTX references so layered retrieval can expand along intent links.',
  stale_evidence_reference:
    'Update or remove stale source references; keep evidence paths repository-valid.',
  overlong_statement:
    'Shorten statement to key intent and move detail into rationale/evidence to preserve package budgets.'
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

async function findingsForUnit(
  projectRoot: string,
  unit: ParsedContextUnit
): Promise<ContextDoctorFinding[]> {
  const findings: ContextDoctorFinding[] = [];
  const statementTokens = tokenize(unit.statement);
  const rationaleTokens = tokenize(unit.rationale);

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

  findings.push(...(await checkStaleEvidenceReferences(projectRoot, unit)));
  return findings;
}

export async function runContextDoctor(
  options?: RunContextDoctorOptions
): Promise<ContextDoctorReport> {
  const projectRoot = path.resolve(options?.projectRoot ?? process.cwd());
  const contextRoot = path.resolve(projectRoot, options?.contextRoot ?? 'Context');
  const store = new ContextStore({ rootDir: contextRoot });
  const units = await store.list();

  const findings: ContextDoctorFinding[] = [];
  for (const unit of units) {
    findings.push(...(await findingsForUnit(projectRoot, unit)));
  }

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
