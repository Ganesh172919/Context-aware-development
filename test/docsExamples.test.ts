/**
 * Docs examples validity tests.
 *
 * Ensures examples under `docs/examples/` stay schema-valid and runnable.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { ContextUnitDraftSchema } from '../src/context-engine/contextUnitSchema.js';
import { ContextSuggestionSchema } from '../src/context-engine/contextSuggestionSchema.js';
import { GoalDraftSchema } from '../src/goal-tracker/goalSchema.js';
import { DecisionDraftSchema } from '../src/decision-recorder/decisionSchema.js';
import { ComponentDraftSchema } from '../src/component-registry/componentSchema.js';
import { IterationDraftSchema } from '../src/iteration-memory/iterationSchema.js';
import { CadBundleSchema } from '../src/bundle/bundleSchema.js';

const describeDocs = process.env.CAD_SKIP_DOCS_TESTS === '1' ? describe.skip : describe;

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

describeDocs('docs/examples', () => {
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

  it('contains schema valid/invalid pairs for documentation examples', async () => {
    const root = process.cwd();
    const ex = (p: string) => path.resolve(root, 'docs', 'examples', 'schemas', p);

    const contextValid = parseSingleYamlDocument(await readText(ex('context-unit.valid.yml')));
    const contextInvalid = parseSingleYamlDocument(await readText(ex('context-unit.invalid.yml')));
    const goalValid = parseSingleYamlDocument(await readText(ex('goal.valid.yml')));
    const goalInvalid = parseSingleYamlDocument(await readText(ex('goal.invalid.yml')));

    const suggestionValid = JSON.parse(
      await readText(ex('context-suggestion.valid.json'))
    ) as unknown;
    const suggestionInvalid = JSON.parse(
      await readText(ex('context-suggestion.invalid.json'))
    ) as unknown;

    expect(() => ContextUnitDraftSchema.parse(contextValid)).not.toThrow();
    expect(() => ContextUnitDraftSchema.parse(contextInvalid)).toThrow();

    expect(() => GoalDraftSchema.parse(goalValid)).not.toThrow();
    expect(() => GoalDraftSchema.parse(goalInvalid)).toThrow();

    expect(() => ContextSuggestionSchema.parse(suggestionValid)).not.toThrow();
    expect(() => ContextSuggestionSchema.parse(suggestionInvalid)).toThrow();
  });

  it('contains parseable CLI JSON examples', async () => {
    const root = process.cwd();
    const cliRoot = path.resolve(root, 'docs', 'examples', 'cli');
    const entries = await fs.readdir(cliRoot, { withFileTypes: true });
    const jsonFiles = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));

    expect(jsonFiles.length).toBeGreaterThan(0);

    for (const file of jsonFiles) {
      const parsed = JSON.parse(await readText(path.join(cliRoot, file))) as unknown;
      expect(parsed).not.toBeNull();
      expect(['object', 'string']).toContain(typeof parsed);
    }
  });
});
