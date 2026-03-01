#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';

const ROOT = process.cwd();
const OUTPUT_FILE = path.join(ROOT, 'cloud', 'openapi', 'v3.yaml');

const REQUIRED_PATHS = [
  '/api/v3/agent/runs',
  '/api/v3/agent/runs/{runId}',
  '/api/v3/agent/runs/{runId}/artifacts/{kind}',
  '/api/v3/usage/events',
  '/api/v3/billing/entitlements',
  '/api/v3/plugins/publish',
  '/api/v3/plugins/{pluginId}/artifact',
  '/api/v3/runners/register',
  '/api/v3/runners/heartbeat',
  '/api/v3/runners/claim',
  '/api/v3/runners/report',
  '/api/v3/recommendations'
];

async function main() {
  const raw = await fs.readFile(OUTPUT_FILE, 'utf8');
  const parsed = YAML.parse(raw);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid OpenAPI v3 source document');
  }
  if (parsed.openapi !== '3.1.0') {
    throw new Error('OpenAPI v3 spec must declare openapi: 3.1.0');
  }
  if (!parsed.info || typeof parsed.info !== 'object') {
    throw new Error('OpenAPI v3 spec missing info block');
  }

  const paths = parsed.paths ?? {};
  for (const requiredPath of REQUIRED_PATHS) {
    if (!(requiredPath in paths)) {
      throw new Error(`Missing required OpenAPI v3 path: ${requiredPath}`);
    }
  }

  // Deterministically rewrite the YAML for stable diffs.
  const formatted = `${YAML.stringify(parsed).trimEnd()}\n`;
  await fs.writeFile(OUTPUT_FILE, formatted, 'utf8');
  process.stdout.write(
    `OpenAPI v3 source validated and normalized (${REQUIRED_PATHS.length} required paths)\n`
  );
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
