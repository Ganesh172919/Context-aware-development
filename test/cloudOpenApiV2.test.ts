import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import YAML from 'yaml';
import { isKnownCloudV2Operation } from '../src/cloud/generated/cloudV2Manifest.js';

describe('cloud OpenAPI v2 + SDK manifest', () => {
  it('contains required public v2 paths', async () => {
    const file = path.resolve(process.cwd(), 'cloud/openapi/v2.yaml');
    const raw = await fs.readFile(file, 'utf8');
    const spec = YAML.parse(raw) as { paths?: Record<string, unknown> };
    const paths = spec.paths ?? {};

    expect(paths['/api/v2/agent/runs']).toBeDefined();
    expect(paths['/api/v2/agent/runs/{runId}']).toBeDefined();
    expect(paths['/api/v2/usage/summary']).toBeDefined();
    expect(paths['/api/v2/billing/subscription']).toBeDefined();
    expect(paths['/api/v2/plugins/{pluginId}/install']).toBeDefined();
  });

  it('matches known operations including templated paths', () => {
    expect(isKnownCloudV2Operation('GET', '/api/v2/agent/runs')).toBe(true);
    expect(isKnownCloudV2Operation('GET', '/api/v2/agent/runs/123')).toBe(true);
    expect(isKnownCloudV2Operation('POST', '/api/v2/plugins/abc/install')).toBe(true);
    expect(isKnownCloudV2Operation('POST', '/api/v2/unknown')).toBe(false);
  });
});
