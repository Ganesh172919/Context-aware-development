import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { isKnownCloudV3Operation } from '../src/cloud/generated/cloudV3Manifest.js';

describe('cloud OpenAPI v3 + SDK manifest', () => {
  it('contains required public v3 paths', async () => {
    const file = path.resolve(process.cwd(), 'cloud/openapi/v3.yaml');
    const raw = await fs.readFile(file, 'utf8');
    const spec = YAML.parse(raw) as { paths?: Record<string, unknown> };
    const paths = spec.paths ?? {};

    expect(paths['/api/v3/agent/runs']).toBeDefined();
    expect(paths['/api/v3/agent/runs/{runId}']).toBeDefined();
    expect(paths['/api/v3/usage/events']).toBeDefined();
    expect(paths['/api/v3/billing/entitlements']).toBeDefined();
    expect(paths['/api/v3/plugins/publish']).toBeDefined();
    expect(paths['/api/v3/plugins/{pluginId}/artifact']).toBeDefined();
    expect(paths['/api/v3/runners/register']).toBeDefined();
    expect(paths['/api/v3/runners/heartbeat']).toBeDefined();
    expect(paths['/api/v3/runners/claim']).toBeDefined();
    expect(paths['/api/v3/runners/report']).toBeDefined();
    expect(paths['/api/v3/recommendations']).toBeDefined();
  });

  it('matches known v3 operations including templated paths', () => {
    expect(isKnownCloudV3Operation('GET', '/api/v3/agent/runs')).toBe(true);
    expect(isKnownCloudV3Operation('GET', '/api/v3/agent/runs/123')).toBe(true);
    expect(isKnownCloudV3Operation('GET', '/api/v3/plugins/123/artifact')).toBe(true);
    expect(isKnownCloudV3Operation('POST', '/api/v3/plugins/publish')).toBe(true);
    expect(isKnownCloudV3Operation('POST', '/api/v3/runners/claim')).toBe(true);
    expect(isKnownCloudV3Operation('POST', '/api/v3/unknown')).toBe(false);
  });
});
