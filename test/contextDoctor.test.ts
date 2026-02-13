/**
 * Tests for `runContextDoctor()` diagnostics.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  renderContextDoctorMarkdown,
  runContextDoctor
} from '../src/context-engine/contextDoctor.js';

const tempDirs: string[] = [];

async function createDoctorFixture(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-doctor-'));
  tempDirs.push(root);
  const contextDir = path.join(root, 'Context', 'units');
  await fs.mkdir(contextDir, { recursive: true });
  const unit = `id: CTX-001
type: decision
scope:
  level: system
  components: [COMP-003]
  applies_to: [context_retrieval]
  temporal: always
statement: Short.
rationale: Tiny.
source:
  origin: repository
  references:
    - src/does-not-exist.ts
evidence:
  kind: paraphrase
  details: generated
validity:
  state: confirmed
  reviewed: 2026-02-10
  review_interval_days: 30
confidence: medium
tags: []
related: []
last_reviewed: 2026-02-10
`;
  await fs.writeFile(path.join(contextDir, 'CTX-001.md'), `${unit}\n`, 'utf8');
  return root;
}

async function createDuplicateFixture(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-doctor-dup-'));
  tempDirs.push(root);
  const contextDir = path.join(root, 'Context', 'units');
  await fs.mkdir(contextDir, { recursive: true });
  await fs.writeFile(path.join(root, 'README.md'), '# duplicate fixture\n', 'utf8');
  const unitOne = `id: CTX-101
type: decision
scope:
  level: system
  components: [COMP-001]
  applies_to: [context_retrieval]
  temporal: always
statement: Canonical retrieval package behavior remains deterministic across repeated runs and review windows.
rationale: This rationale provides enough token coverage to avoid sparse signal findings while intentionally matching duplicate content.
source:
  origin: repository
  references:
    - README.md
evidence:
  kind: paraphrase
  details: deterministic duplicate fixture
validity:
  state: confirmed
  reviewed: 2025-01-01
  review_interval_days: 7
confidence: medium
tags: [retrieval, deterministic]
related: [CTX-102]
last_reviewed: 2025-01-01
`;
  const unitTwo = `id: CTX-102
type: decision
scope:
  level: system
  components: [COMP-001]
  applies_to: [context_retrieval]
  temporal: always
statement: Canonical retrieval package behavior remains deterministic across repeated runs and review windows.
rationale: This rationale provides enough token coverage to avoid sparse signal findings while intentionally matching duplicate content.
source:
  origin: repository
  references:
    - README.md
evidence:
  kind: paraphrase
  details: deterministic duplicate fixture
validity:
  state: confirmed
  reviewed: 2026-02-10
  review_interval_days: 90
confidence: medium
tags: [retrieval, deterministic]
related: [CTX-101]
last_reviewed: 2026-02-10
`;
  await fs.writeFile(path.join(contextDir, 'CTX-101.md'), `${unitOne}\n`, 'utf8');
  await fs.writeFile(path.join(contextDir, 'CTX-102.md'), `${unitTwo}\n`, 'utf8');
  return root;
}

describe('context doctor', () => {
  afterEach(async () => {
    while (tempDirs.length > 0) {
      const next = tempDirs.pop();
      if (!next) continue;
      await fs.rm(next, { recursive: true, force: true });
    }
  });

  it('reports sparse signal and stale reference findings', async () => {
    const root = await createDoctorFixture();
    const report = await runContextDoctor({ projectRoot: root });
    expect(report.summary.total).toBeGreaterThan(0);
    expect(report.findings.some((finding) => finding.category === 'sparse_signal')).toBe(true);
    expect(report.findings.some((finding) => finding.category === 'stale_evidence_reference')).toBe(
      true
    );
    expect(report.grouped_by_unit.some((group) => group.unit_id === 'CTX-001')).toBe(true);

    const markdown = renderContextDoctorMarkdown(report);
    expect(markdown).toContain('# Context Doctor Report');
    expect(markdown).toContain('## Grouped Remediation');
  });

  it('reports overdue review and possible duplicate findings deterministically', async () => {
    const root = await createDuplicateFixture();
    const report = await runContextDoctor({ projectRoot: root, today: '2026-02-12' });

    expect(report.findings.map((finding) => finding.id)).toEqual([
      'FND-CTX-101-overdue_review',
      'FND-CTX-101-possible_duplicate',
      'FND-CTX-102-possible_duplicate'
    ]);
    expect(report.summary.by_category.overdue_review).toBe(1);
    expect(report.summary.by_category.possible_duplicate).toBe(2);
    expect(report.grouped_by_unit[0]?.unit_id).toBe('CTX-101');

    const limited = await runContextDoctor({
      projectRoot: root,
      today: '2026-02-12',
      maxFindings: 1
    });
    expect(limited.findings).toHaveLength(1);
    expect(limited.findings[0]?.id).toBe('FND-CTX-101-overdue_review');
  });
});
