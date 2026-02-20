#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';

const ROOT = process.cwd();
const SPEC_FILE = path.join(ROOT, 'cloud', 'openapi', 'v3.yaml');
const MANIFEST_FILE = path.join(ROOT, 'src', 'cloud', 'generated', 'cloudV3Manifest.ts');

const REQUIRED_PATHS = [
  '/api/v3/agent/runs',
  '/api/v3/agent/runs/{runId}',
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
  const specRaw = await fs.readFile(SPEC_FILE, 'utf8');
  const spec = YAML.parse(specRaw);
  const paths = spec?.paths && typeof spec.paths === 'object' ? spec.paths : {};

  for (const requiredPath of REQUIRED_PATHS) {
    if (!(requiredPath in paths)) {
      throw new Error(`Missing required OpenAPI path: ${requiredPath}`);
    }
  }

  const operationIds = [];
  for (const pathItem of Object.values(paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
      const op = pathItem[method];
      if (!op || typeof op !== 'object') continue;
      if (typeof op.operationId === 'string' && op.operationId.trim().length > 0) {
        operationIds.push(op.operationId.trim());
      }
    }
  }

  const manifest = await fs.readFile(MANIFEST_FILE, 'utf8');
  for (const operationId of operationIds) {
    if (!manifest.includes(`'${operationId}'`)) {
      throw new Error(`Generated SDK manifest missing operationId: ${operationId}`);
    }
  }

  process.stdout.write(
    `OpenAPI v3 check passed (${operationIds.length} operations, ${REQUIRED_PATHS.length} required paths)\n`
  );
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
