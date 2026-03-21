import fs from 'node:fs/promises';
import path from 'node:path';

const websiteRoot = process.cwd();
const repoRoot = path.resolve(websiteRoot, '..');
const outDir = path.join(websiteRoot, 'project-docs');

const FILES = [
  { src: 'README.md', dest: 'index.md' },
  { src: 'CHANGELOG.md', dest: 'CHANGELOG.md' },
  { src: 'CONTRIBUTING.md', dest: 'CONTRIBUTING.md' },
  { src: 'SECURITY.md', dest: 'SECURITY.md' },
  { src: 'CODE_OF_CONDUCT.md', dest: 'CODE_OF_CONDUCT.md' },
  { src: 'context-ide/vscode/README.md', dest: 'context-ide-vscode.md' },
  { src: 'platform/README.md', dest: 'platform-runtime.md' },
  { src: 'LICENSE', dest: 'LICENSE.md', wrapInCodeBlock: true },
];

async function readUtf8(relPath) {
  const absPath = path.join(repoRoot, relPath);
  return fs.readFile(absPath, { encoding: 'utf8' });
}

function formatAsMarkdownCodeFile(title, body) {
  return `# ${title}\n\n\`\`\`text\n${body.replace(/\r?\n$/, '')}\n\`\`\`\n`;
}

async function main() {
  await fs.rm(outDir, { recursive: true, force: true });
  await fs.mkdir(outDir, { recursive: true });

  for (const file of FILES) {
    const content = await readUtf8(file.src);
    const outPath = path.join(outDir, file.dest);
    const payload = file.wrapInCodeBlock ? formatAsMarkdownCodeFile('License', content) : content;
    await fs.writeFile(outPath, payload, { encoding: 'utf8' });
  }
}

main().catch((err) => {
  console.error('[project-docs] Failed to sync root docs into website/project-docs');
  console.error(err);
  process.exitCode = 1;
});
