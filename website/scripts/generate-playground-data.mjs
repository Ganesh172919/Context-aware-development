import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const GENERATED_AT = '1970-01-01T00:00:00.000Z';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const websiteRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(websiteRoot, '..');
const outDir = path.join(websiteRoot, 'static', 'data');

function normalizePathForLog(filePath) {
  return path.relative(websiteRoot, filePath).replaceAll('\\', '/');
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function sortById(list) {
  return [...list].sort((left, right) => String(left?.id ?? '').localeCompare(String(right?.id ?? '')));
}

async function writeJson(filePath, payload) {
  await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, { encoding: 'utf8' });
  console.log(`[playground] Wrote ${normalizePathForLog(filePath)}`);
}

async function main() {
  if (process.env.CONTEXTOS_SKIP_PLAYGROUND_DATA === '1') {
    console.log('[playground] Skipping data generation (CONTEXTOS_SKIP_PLAYGROUND_DATA=1).');
    return;
  }

  await fs.mkdir(outDir, { recursive: true });

  const cliPath = path.join(repoRoot, 'dist', 'cli.js');
  if (!(await fileExists(cliPath))) {
    console.error(`[playground] Missing dist CLI: ${cliPath}`);
    console.error('[playground] Run "npm run build" at the repo root, then re-run the website build.');
    process.exitCode = 1;
    return;
  }

  const bundlePath = path.join(outDir, 'repo-bundle.json');
  const result = spawnSync(process.execPath, [cliPath, 'bundle', 'export', '--out', bundlePath], {
    cwd: repoRoot,
    stdio: 'inherit',
  });
  if (result.status !== 0) {
    process.exitCode = result.status ?? 1;
    return;
  }

  const bundleRaw = JSON.parse(await fs.readFile(bundlePath, { encoding: 'utf8' }));
  const normalized = {
    ...bundleRaw,
    generated_at: GENERATED_AT,
    context_units: sortById(Array.isArray(bundleRaw.context_units) ? bundleRaw.context_units : []),
    goals: sortById(Array.isArray(bundleRaw.goals) ? bundleRaw.goals : []),
    invariants: sortById(Array.isArray(bundleRaw.invariants) ? bundleRaw.invariants : []),
    decisions: sortById(Array.isArray(bundleRaw.decisions) ? bundleRaw.decisions : []),
    components: sortById(Array.isArray(bundleRaw.components) ? bundleRaw.components : []),
    iterations: sortById(Array.isArray(bundleRaw.iterations) ? bundleRaw.iterations : []),
  };
  await writeJson(bundlePath, normalized);

  const examplesDir = path.join(repoRoot, 'docs', 'examples', 'cli');
  const examplesOutPath = path.join(outDir, 'cli-examples.json');
  if (!(await fileExists(examplesDir))) {
    console.warn(`[playground] Skipped CLI examples export (missing ${examplesDir}).`);
    return;
  }

  const names = (await fs.readdir(examplesDir))
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort((a, b) => a.localeCompare(b));

  const examples = [];
  for (const name of names) {
    const filePath = path.join(examplesDir, name);
    const payload = JSON.parse(await fs.readFile(filePath, { encoding: 'utf8' }));
    examples.push({ name, payload });
  }

  await writeJson(examplesOutPath, { generated_at: GENERATED_AT, examples });
}

main().catch((err) => {
  console.error('[playground] Failed to generate playground data.');
  console.error(err);
  process.exitCode = 1;
});

