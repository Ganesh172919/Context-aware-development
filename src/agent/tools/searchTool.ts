/**
 * Search Tool — Codebase search via BM25 and keyword matching for the agent.
 */

import type { ToolDefinition, ToolHandler, ToolExecutionResult, ToolExecutionContext } from './toolTypes.js';

export const searchToolDef: ToolDefinition = {
  name: 'search',
  description: 'Search the codebase for files, symbols, or text patterns. Supports keyword and regex search.',
  category: 'search',
  parameters: [
    { name: 'query', type: 'string', description: 'Search query or regex pattern', required: true },
    { name: 'mode', type: 'string', description: 'Search mode', required: false, default: 'keyword', enum: ['keyword', 'regex', 'filename'] },
    { name: 'filePattern', type: 'string', description: 'Glob pattern to filter files (e.g. "*.ts")', required: false },
    { name: 'maxResults', type: 'number', description: 'Maximum number of results', required: false, default: 20 },
  ],
  timeoutMs: 15_000,
  mutates: false,
};

export const searchToolHandler: ToolHandler = async (
  args: Record<string, unknown>,
  context: ToolExecutionContext,
): Promise<ToolExecutionResult> => {
  const query = args.query as string;
  const mode = (args.mode as string) ?? 'keyword';
  const maxResults = (args.maxResults as number) ?? 20;
  const filePattern = args.filePattern as string | undefined;
  const fileRegex = toFileRegex(filePattern);

  try {
    const fs = await import('node:fs/promises');
    const path = await import('node:path');
    const results: { file: string; line: number; content: string }[] = [];

    const walkDir = async (dir: string): Promise<string[]> => {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const fullPath = path.join(dir, entry.name);
        if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist') continue;
        if (entry.isDirectory()) files.push(...await walkDir(fullPath));
        else if (!fileRegex || fileRegex.test(entry.name)) files.push(fullPath);
      }
      return files;
    };

    const files = await walkDir(context.projectRoot);

    for (const file of files) {
      if (results.length >= maxResults) break;
      try {
        const content = await fs.readFile(file, 'utf-8');
        const lines = content.split('\n');
        for (let i = 0; i < lines.length && results.length < maxResults; i++) {
          const line = lines[i] ?? '';
          let match = false;
          if (mode === 'filename') {
            match = path.basename(file).toLowerCase().includes(query.toLowerCase());
            if (match) { results.push({ file: path.relative(context.projectRoot, file), line: 1, content: `File: ${path.basename(file)}` }); break; }
          } else if (mode === 'regex') {
            match = new RegExp(query, 'i').test(line);
          } else {
            match = line.toLowerCase().includes(query.toLowerCase());
          }
          if (match && mode !== 'filename') {
            results.push({ file: path.relative(context.projectRoot, file), line: i + 1, content: line.trim().slice(0, 200) });
          }
        }
      } catch { /* skip unreadable files */ }
    }

    const output = results.map(r => `${r.file}:${r.line}: ${r.content}`).join('\n');
    return { success: true, output: output || 'No results found', data: { resultCount: results.length } };
  } catch (err) {
    return { success: false, output: '', error: err instanceof Error ? err.message : String(err) };
  }
};

function toFileRegex(pattern: string | undefined): RegExp | null {
  if (!pattern) return null;
  const trimmed = pattern.trim();
  if (!trimmed) return null;

  const escaped = trimmed
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  return new RegExp(`^${escaped}$`, 'i');
}
