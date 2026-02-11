#!/usr/bin/env node
/**
 * Unicode hygiene checker (docs guardrail).
 *
 * Detects common mojibake patterns in tracked Markdown files (e.g. UTF-8 bytes
 * interpreted as Latin-1), which often show up as sequences like `â€œ`.
 *
 * Used by: `npm run docs:check` (phase-dependent).
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const MOJIBAKE_PATTERNS = [
  {
    id: 'utf8_latin1_euro_sequence',
    regex: /\u00e2\u20ac[\u0098-\u009f\u2013\u2014\u2018\u2019\u201c\u201d\u2026]/u
  },
  {
    id: 'utf8_latin1_c3_sequence',
    regex: /\u00c3[\u0080-\u00bf]/u
  },
  {
    id: 'utf8_latin1_c2_sequence',
    regex: /\u00c2[\u0080-\u00bf]/u
  }
];

function parseArgs(argv) {
  const args = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token || !token.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args.set(token, next);
      i += 1;
      continue;
    }
    args.set(token, true);
  }
  return args;
}

function toPosix(input) {
  return input.split(path.sep).join('/');
}

async function listTrackedMarkdownFiles(projectRoot) {
  try {
    const { stdout } = await execFileAsync('git', ['ls-files', '-z'], { cwd: projectRoot });
    return stdout
      .split('\0')
      .filter(Boolean)
      .map((entry) => toPosix(entry))
      .filter((entry) => entry.toLowerCase().endsWith('.md'))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return await listMarkdownFilesFallback(projectRoot);
  }
}

async function listMarkdownFilesFallback(projectRoot) {
  const files = [];
  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === '.git' || entry.name === 'node_modules') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!entry.name.toLowerCase().endsWith('.md')) continue;
      files.push(toPosix(path.relative(projectRoot, full)));
    }
  }
  await walk(projectRoot);
  return files.sort((a, b) => a.localeCompare(b));
}

function detectMojibake(line) {
  const matches = [];
  for (const pattern of MOJIBAKE_PATTERNS) {
    if (pattern.regex.test(line)) matches.push(pattern.id);
  }
  return matches;
}

export async function runCheckUnicodeHygiene(options = {}) {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  const enforce = options.enforce ?? true;
  const markdownFiles = await listTrackedMarkdownFiles(projectRoot);
  const findings = [];

  for (const relPath of markdownFiles) {
    const absPath = path.resolve(projectRoot, relPath);
    let text = '';
    try {
      text = await fs.readFile(absPath, 'utf8');
    } catch {
      continue;
    }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      const matchedPatterns = detectMojibake(line);
      if (matchedPatterns.length === 0) continue;
      findings.push({
        file: relPath,
        line: i + 1,
        patterns: matchedPatterns,
        snippet: line.trim().slice(0, 160)
      });
    }
  }

  const payload = {
    ok: findings.length === 0,
    scanned_files: markdownFiles.length,
    findings
  };

  if (options.json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Unicode hygiene scan complete: ${markdownFiles.length} markdown files, ${findings.length} findings.\n`
    );
    for (const finding of findings) {
      process.stderr.write(
        `- ${finding.file}:${String(finding.line)} [${finding.patterns.join(', ')}] ${finding.snippet}\n`
      );
    }
  }

  if (!payload.ok && enforce) {
    throw new Error(`Found ${findings.length} unicode hygiene findings.`);
  }
  return payload;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await runCheckUnicodeHygiene({
    enforce: !args.has('--no-enforce'),
    json: args.has('--json'),
    ...(args.has('--project-root') ? { projectRoot: String(args.get('--project-root')) } : {})
  });
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
