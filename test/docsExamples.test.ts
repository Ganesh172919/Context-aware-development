import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { ContextUnitDraftSchema } from '../src/context-engine/contextUnitSchema.js';
import { GoalDraftSchema } from '../src/goal-tracker/goalSchema.js';
import { DecisionDraftSchema } from '../src/decision-recorder/decisionSchema.js';
import { ComponentDraftSchema } from '../src/component-registry/componentSchema.js';
import { IterationDraftSchema } from '../src/iteration-memory/iterationSchema.js';
import { CadBundleSchema } from '../src/bundle/bundleSchema.js';

async function readText(p: string): Promise<string> {
  return fs.readFile(p, 'utf8');
}

function parseSingleYamlDocument(text: string): unknown {
  const docs = YAML.parseAllDocuments(text);
  const values: unknown[] = docs
    .map((d) => d.toJS() as unknown)
    .filter((v) => v !== null && v !== undefined);
  if (values.length !== 1) {
    throw new Error(`Expected exactly 1 YAML document, found ${values.length}`);
  }
  return values[0];
}

describe('docs/examples', () => {
  it('contains schema-valid example inputs', async () => {
    const root = process.cwd();
    const ex = (p: string) => path.resolve(root, 'docs', 'examples', p);

    const ctx = parseSingleYamlDocument(await readText(ex('context-unit.yml')));
    const goal = parseSingleYamlDocument(await readText(ex('goal.yml')));
    const decision = parseSingleYamlDocument(await readText(ex('decision.yml')));
    const component = parseSingleYamlDocument(await readText(ex('component.yml')));
    const iteration = parseSingleYamlDocument(await readText(ex('iteration.yml')));
    const bundle = JSON.parse(await readText(ex('bundle.json'))) as unknown;

    expect(() => ContextUnitDraftSchema.parse(ctx)).not.toThrow();
    expect(() => GoalDraftSchema.parse(goal)).not.toThrow();
    expect(() => DecisionDraftSchema.parse(decision)).not.toThrow();
    expect(() => ComponentDraftSchema.parse(component)).not.toThrow();
    expect(() => IterationDraftSchema.parse(iteration)).not.toThrow();
    expect(() => CadBundleSchema.parse(bundle)).not.toThrow();
  });
});
