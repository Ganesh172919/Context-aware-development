#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

const repoRoot = process.cwd();
const lockPath = path.resolve(process.cwd(), 'package-lock.json');
const packageJsonPath = path.resolve(repoRoot, 'package.json');
const ignoredPrefixes = ['node_modules/@contextos/'];
const internalPackagePaths = new Set();
const internalNodeModulesPaths = new Set();
const resolvedLicenseCache = new Map();

function extractLicense(meta) {
  if (typeof meta?.license === 'string' && meta.license.trim().length > 0) {
    return meta.license.trim();
  }

  if (Array.isArray(meta?.licenses)) {
    const values = [
      ...new Set(
        meta.licenses
          .map((entry) => (typeof entry?.type === 'string' ? entry.type.trim() : ''))
          .filter(Boolean)
      )
    ];
    if (values.length > 0) {
      return values.join(' | ');
    }
  }

  return null;
}

async function loadWorkspaceMetadata() {
  const raw = await fs.readFile(packageJsonPath, 'utf8');
  const packageJson = JSON.parse(raw);
  const patterns = Array.isArray(packageJson.workspaces) ? packageJson.workspaces : [];
  const rootName =
    typeof packageJson.name === 'string' && packageJson.name.trim().length > 0
      ? packageJson.name.trim()
      : null;

  if (rootName) {
    internalNodeModulesPaths.add(`node_modules/${rootName}`);
  }

  for (const pattern of patterns) {
    const workspacePaths = await expandWorkspacePattern(pattern);
    for (const workspacePath of workspacePaths) {
      internalPackagePaths.add(workspacePath);
      const workspaceManifestPath = path.join(repoRoot, workspacePath, 'package.json');
      const workspaceRaw = await fs.readFile(workspaceManifestPath, 'utf8');
      const workspaceManifest = JSON.parse(workspaceRaw);
      if (typeof workspaceManifest.name === 'string' && workspaceManifest.name.trim().length > 0) {
        internalNodeModulesPaths.add(`node_modules/${workspaceManifest.name.trim()}`);
      }
    }
  }
}

async function expandWorkspacePattern(pattern) {
  const normalized = pattern.split(path.sep).join('/');
  if (!normalized.includes('*')) {
    const manifestPath = path.join(repoRoot, normalized, 'package.json');
    try {
      await fs.access(manifestPath);
      return [normalized];
    } catch {
      return [];
    }
  }

  if (!normalized.endsWith('/*')) {
    return [];
  }

  const baseDir = normalized.slice(0, -2);
  const absoluteBaseDir = path.join(repoRoot, baseDir);
  const entries = await fs.readdir(absoluteBaseDir, { withFileTypes: true });
  const matches = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = `${baseDir}/${entry.name}`;
    try {
      await fs.access(path.join(repoRoot, candidate, 'package.json'));
      matches.push(candidate);
    } catch {
      continue;
    }
  }
  return matches.sort((a, b) => a.localeCompare(b));
}

function shouldIgnore(packagePath) {
  if (packagePath.length === 0) return true;
  if (ignoredPrefixes.some((prefix) => packagePath.startsWith(prefix))) return true;
  if (internalPackagePaths.has(packagePath)) return true;
  if (
    [...internalNodeModulesPaths].some(
      (prefix) => packagePath === prefix || packagePath.startsWith(`${prefix}/`)
    )
  ) {
    return true;
  }
  return false;
}

async function resolveLicense(packagePath, meta) {
  const cacheKey = `${packagePath}::${JSON.stringify(meta ?? {})}`;
  const cached = resolvedLicenseCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const direct = extractLicense(meta);
  if (direct) {
    resolvedLicenseCache.set(cacheKey, direct);
    return direct;
  }

  const packageDir = path.resolve(repoRoot, packagePath);
  const manifestPath = path.join(packageDir, 'package.json');
  try {
    const manifestRaw = await fs.readFile(manifestPath, 'utf8');
    const manifest = JSON.parse(manifestRaw);
    const manifestLicense = extractLicense(manifest);
    if (manifestLicense) {
      resolvedLicenseCache.set(cacheKey, manifestLicense);
      return manifestLicense;
    }
  } catch {
    // Fall through to license-file scan.
  }

  try {
    const entries = await fs.readdir(packageDir, { withFileTypes: true });
    const hasLicenseFile = entries.some((entry) => {
      if (!entry.isFile()) return false;
      return /^(license|licence|copying)(\.[^.]+)?$/iu.test(entry.name);
    });
    if (hasLicenseFile) {
      resolvedLicenseCache.set(cacheKey, 'SEE LICENSE FILE');
      return 'SEE LICENSE FILE';
    }
  } catch {
    // Ignore unreadable package directories.
  }

  resolvedLicenseCache.set(cacheKey, null);
  return null;
}

async function collectLicenseCounts(packages) {
  const counts = new Map();
  for (const [packagePath, meta] of Object.entries(packages)) {
    if (shouldIgnore(packagePath)) continue;
    const license = await resolveLicense(packagePath, meta);
    if (!license) continue;
    counts.set(license, (counts.get(license) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

async function main() {
  await loadWorkspaceMetadata();
  const raw = await fs.readFile(lockPath, 'utf8');
  const lock = JSON.parse(raw);
  const packages = lock.packages ?? {};
  const missing = [];
  for (const [packagePath, meta] of Object.entries(packages)) {
    if (shouldIgnore(packagePath)) continue;
    const license = await resolveLicense(packagePath, meta);
    if (!license) {
      missing.push(packagePath);
    }
  }
  missing.sort((a, b) => a.localeCompare(b));

  if (missing.length > 0) {
    process.stderr.write(
      `Missing license metadata for ${missing.length} package-lock entries:\n${missing
        .map((entry) => `- ${entry}`)
        .join('\n')}\n`
    );
    process.exitCode = 1;
    return;
  }

  const counts = await collectLicenseCounts(packages);
  process.stdout.write(
    `${JSON.stringify(
      {
        checked_entries: Object.keys(packages).filter((packagePath) => !shouldIgnore(packagePath))
          .length,
        license_summary: counts.map(([license, count]) => ({ license, count }))
      },
      null,
      2
    )}\n`
  );
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
