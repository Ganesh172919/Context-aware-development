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
});
