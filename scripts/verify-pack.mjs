/**
 * `npm pack` verification script.
 *
 * Ensures the published tarball contains the expected files (dist + schemas),
 * can be installed into a clean temp project, and that the SDK can be imported
 * by TypeScript without type errors.
 *
 * Used by: `npm run pack:verify`
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

function exec(command, args, options) {
  return execFileSync(command, args, { encoding: 'utf8', ...options });
}

function mustInclude(paths, required) {
  const missing = required.filter((p) => !paths.has(p));
  if (missing.length > 0) {
    throw new Error(`npm pack tarball is missing required files:\n- ${missing.join('\n- ')}`);
  }
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';

console.log('Packing npm tarball...');
const packOut = exec(npmCmd, ['pack', '--silent'], {
  cwd: repoRoot,
  shell: process.platform === 'win32'
}).trim();
const tarballName = packOut.split(/\r?\n/).pop();
if (!tarballName) throw new Error('npm pack did not produce a tarball name on stdout.');

const tarballPath = path.resolve(repoRoot, tarballName);
console.log(`Created: ${tarballPath}`);

const listing = exec('tar', ['-tf', tarballPath], { cwd: repoRoot });
const entries = new Set(listing.split(/\r?\n/).filter((l) => l.length > 0));

mustInclude(entries, [
  'package/package.json',
  'package/README.md',
  'package/LICENSE',
  'package/dist/cli.js',
  'package/dist/cad-sdk/index.js',
  'package/dist/cad-sdk/index.d.ts',
  'package/schemas/context-unit.schema.json',
  'package/node_modules/@contextos/contracts/package.json',
  'package/node_modules/@contextos/contracts/dist/index.js',
  'package/node_modules/@contextos/core-engine/package.json',
  'package/node_modules/@contextos/core-engine/dist/index.js',
  'package/node_modules/@contextos/orchestration/package.json',
  'package/node_modules/@contextos/orchestration/dist/index.js',
  'package/node_modules/@contextos/plugins/package.json',
  'package/node_modules/@contextos/plugins/dist/index.js'
]);

console.log('Tarball contents look good.');

console.log('Installing tarball into a temp project...');
const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cad-pack-test-'));
await fs.writeFile(
  path.join(tmpDir, 'package.json'),
  JSON.stringify({ name: 'cad-pack-test', private: true, type: 'module' }, null, 2) + '\n',
  'utf8'
);

exec(npmCmd, ['install', '--silent', '--no-audit', '--no-fund', tarballPath], {
  cwd: tmpDir,
  stdio: 'inherit',
  shell: process.platform === 'win32'
});

const cadBin = path.join(
  tmpDir,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'cad.cmd' : 'cad'
);
console.log(`Running: ${cadBin} --help`);
exec(cadBin, ['--help'], { cwd: tmpDir, stdio: 'inherit', shell: process.platform === 'win32' });

console.log('Running TypeScript SDK import smoke test...');
await fs.writeFile(
  path.join(tmpDir, 'index.ts'),
  [
    "import { ContextProvider } from 'context-aware-development';",
    '',
    'async function main(): Promise<void> {',
    "  const provider = new ContextProvider({ projectRoot: '.' });",
    "  const text = await provider.buildPackageText({ task: 'smoke', format: 'summary' });",
    '  console.log(text.length);',
    '}',
    '',
    'void main();',
    ''
  ].join('\n'),
  'utf8'
);

await fs.writeFile(
  path.join(tmpDir, 'tsconfig.json'),
  JSON.stringify(
    {
      compilerOptions: {
        target: 'ES2022',
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        strict: true,
        skipLibCheck: true,
        noEmit: true
      },
      include: ['index.ts']
    },
    null,
    2
  ) + '\n',
  'utf8'
);

const tscEntry = path.join(repoRoot, 'node_modules', 'typescript', 'bin', 'tsc');
exec('node', [tscEntry, '-p', tmpDir], { cwd: repoRoot, stdio: 'inherit' });

console.log('Pack verification OK.');
