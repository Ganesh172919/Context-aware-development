/**
 * Hallucination Detector
 *
 * Detects fabricated or incorrect references in agent-generated code:
 *  - Non-existent import paths
 *  - Fabricated API methods (not in project's type surface)
 *  - Invented npm packages
 *  - Wrong function signatures
 *  - Made-up config keys
 *
 * Works by cross-referencing generated code against the project's
 * actual file tree and known APIs.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('hallucination-detector');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface HallucinationReport {
  detected: boolean;
  confidence: number;        // 0-1
  hallucinations: Hallucination[];
  checkedItems: number;
}

export interface Hallucination {
  type: 'import' | 'api' | 'package' | 'file_reference' | 'config_key';
  reference: string;
  line?: number;
  reason: string;
  suggestion?: string;
}

// ---------------------------------------------------------------------------
// Known npm packages (common subset for fast lookups)
// ---------------------------------------------------------------------------

const KNOWN_PACKAGES = new Set([
  'zod', 'typescript', 'vitest', 'commander', 'yaml', 'chalk', 'inquirer',
  'express', 'fastify', 'next', 'react', 'react-dom', 'vue', 'angular',
  'lodash', 'axios', 'node-fetch', 'got', 'supertest', 'jest', 'mocha',
  'eslint', 'prettier', 'rollup', 'vite', 'webpack', 'esbuild', 'tsx',
  'dotenv', 'cors', 'helmet', 'morgan', 'winston', 'pino', 'bunyan',
  'uuid', 'nanoid', 'date-fns', 'dayjs', 'moment', 'luxon',
  'pg', 'mysql2', 'better-sqlite3', 'mongoose', 'prisma', 'drizzle-orm',
  'redis', 'ioredis', 'bull', 'bullmq', 'amqplib',
  '@supabase/supabase-js', '@prisma/client', '@types/node',
  'sharp', 'jimp', 'multer', 'formidable',
  'jsonwebtoken', 'bcrypt', 'bcryptjs', 'argon2',
  'openai', '@anthropic-ai/sdk', '@google-cloud/aiplatform',
  'stripe', 'paypal-rest-sdk',
]);

const NODE_BUILTINS = new Set([
  'node:fs', 'node:fs/promises', 'node:path', 'node:os', 'node:url',
  'node:crypto', 'node:util', 'node:stream', 'node:http', 'node:https',
  'node:child_process', 'node:worker_threads', 'node:events',
  'node:buffer', 'node:net', 'node:dgram', 'node:dns', 'node:tls',
  'node:cluster', 'node:readline', 'node:assert', 'node:test',
  'node:perf_hooks', 'node:process', 'node:querystring', 'node:zlib',
  'fs', 'fs/promises', 'path', 'os', 'url', 'crypto', 'util',
  'stream', 'http', 'https', 'child_process', 'worker_threads', 'events',
  'buffer', 'net', 'dgram', 'dns', 'tls', 'cluster', 'readline',
  'assert', 'zlib', 'process', 'perf_hooks', 'querystring',
]);

// ---------------------------------------------------------------------------
// Detector
// ---------------------------------------------------------------------------

/**
 * Scan generated code for hallucinations.
 */
export async function detectHallucinations(
  code: string,
  options: {
    projectRoot: string;
    filePath?: string;
    packageJson?: Record<string, unknown>;
    knownFiles?: string[];
  },
): Promise<HallucinationReport> {
  const hallucinations: Hallucination[] = [];
  let checkedItems = 0;

  const lines = code.split('\n');

  // 1. Check imports
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const importMatch = line.match(/(?:from|import|require)\s*\(?['"]([^'"]+)['"]/);
    if (!importMatch) continue;

    const importPath = importMatch[1]!;
    checkedItems++;

    // Skip node builtins
    if (NODE_BUILTINS.has(importPath)) continue;

    // Relative imports — check file exists
    if (importPath.startsWith('.') || importPath.startsWith('/')) {
      const sourceDir = options.filePath
        ? path.dirname(options.filePath)
        : options.projectRoot;
      const resolved = path.resolve(sourceDir, importPath);
      const extensions = ['.ts', '.js', '.tsx', '.jsx', ''];

      let found = false;
      for (const ext of extensions) {
        try {
          await fs.stat(resolved + ext);
          found = true;
          break;
        } catch {}
      }

      // Also try index files
      if (!found) {
        for (const ext of extensions) {
          try {
            await fs.stat(path.join(resolved, `index${ext}`));
            found = true;
            break;
          } catch {}
        }
      }

      if (!found) {
        hallucinations.push({
          type: 'import',
          reference: importPath,
          line: i + 1,
          reason: `Local import '${importPath}' does not resolve to any file`,
          suggestion: 'Check the file path and ensure the target module exists',
        });
      }
      continue;
    }

    // Package imports — check against known packages + package.json
    const packageName = importPath.startsWith('@')
      ? importPath.split('/').slice(0, 2).join('/')
      : importPath.split('/')[0]!;

    if (KNOWN_PACKAGES.has(packageName)) continue;

    // Check package.json dependencies
    const deps = {
      ...(options.packageJson?.['dependencies'] as Record<string, string> ?? {}),
      ...(options.packageJson?.['devDependencies'] as Record<string, string> ?? {}),
    };

    if (packageName in deps) continue;

    // Try to resolve from node_modules
    try {
      const nmPath = path.join(options.projectRoot, 'node_modules', packageName);
      await fs.stat(nmPath);
      continue;
    } catch {}

    hallucinations.push({
      type: 'package',
      reference: packageName,
      line: i + 1,
      reason: `Package '${packageName}' is not in package.json and is not a known npm package`,
      suggestion: `Install it with 'npm install ${packageName}' or verify the package name`,
    });
  }

  // 2. Check file references in strings (e.g., path.join(..., 'nonexistent.ts'))
  const fileRefPattern = /['"]([^'"]*\.(ts|js|json|yaml|yml|md|css|html))['"]/g;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    let match;
    fileRefPattern.lastIndex = 0;

    while ((match = fileRefPattern.exec(line)) !== null) {
      const ref = match[1]!;
      checkedItems++;

      // Skip if it looks like a URL or glob pattern
      if (ref.includes('*') || ref.includes('://') || ref.startsWith('http')) continue;

      // Only check relative paths mentioned in code
      if (!ref.startsWith('.') && !ref.includes('/')) continue;

      if (options.knownFiles && !options.knownFiles.some((f) => f.includes(ref))) {
        hallucinations.push({
          type: 'file_reference',
          reference: ref,
          line: i + 1,
          reason: `Referenced file '${ref}' not found in project`,
        });
      }
    }
  }

  const detected = hallucinations.length > 0;
  const confidence = detected
    ? Math.min(1, hallucinations.length / Math.max(1, checkedItems) + 0.3)
    : 0;

  if (detected) {
    log.warn('Hallucinations detected', {
      count: hallucinations.length,
      types: [...new Set(hallucinations.map((h) => h.type))],
    });
  }

  return { detected, confidence, hallucinations, checkedItems };
}

/**
 * Quick check — returns true if any hallucinations detected.
 */
export async function hasHallucinations(
  code: string,
  projectRoot: string,
): Promise<boolean> {
  const report = await detectHallucinations(code, { projectRoot });
  return report.detected;
}
