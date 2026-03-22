#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function findTscBinary(startDir) {
  let current = path.resolve(startDir);
  while (true) {
    const candidate = path.join(current, 'node_modules', 'typescript', 'bin', 'tsc');
    if (fs.existsSync(candidate)) return candidate;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

const tscPath = findTscBinary(process.cwd());
if (!tscPath) {
  process.stderr.write(
    'Unable to locate node_modules/typescript/bin/tsc from the current workspace. Run npm install first.\n'
  );
  process.exit(1);
}

const result = spawnSync(process.execPath, [tscPath, ...process.argv.slice(2)], {
  cwd: process.cwd(),
  stdio: 'inherit',
  env: process.env
});

if (typeof result.status === 'number') {
  process.exit(result.status);
}
process.exit(1);
