/**
 * File System Tool — Safe file read/write/delete operations for the AI agent.
 *
 * All operations are scoped to the project root to prevent path traversal.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { ToolDefinition, ToolHandler, ToolExecutionResult, ToolExecutionContext } from './toolTypes.js';

// ---------------------------------------------------------------------------
// Tool Definition
// ---------------------------------------------------------------------------

export const fileSystemToolDef: ToolDefinition = {
  name: 'filesystem',
  description: 'Read, write, or delete files within the project directory. All paths are relative to the project root.',
  category: 'filesystem',
  parameters: [
    { name: 'action', type: 'string', description: 'Action to perform', required: true, enum: ['read', 'write', 'delete', 'list', 'exists'] },
    { name: 'path', type: 'string', description: 'Relative file path', required: true },
    { name: 'content', type: 'string', description: 'File content (for write action)', required: false },
  ],
  timeoutMs: 10_000,
  mutates: true,
};

// ---------------------------------------------------------------------------
// Tool Handler
// ---------------------------------------------------------------------------

export const fileSystemToolHandler: ToolHandler = async (
  args: Record<string, unknown>,
  context: ToolExecutionContext,
): Promise<ToolExecutionResult> => {
  const action = args.action as string;
  const relPath = args.path as string;

  // Security: prevent path traversal
  const resolvedPath = path.resolve(context.projectRoot, relPath);
  if (!resolvedPath.startsWith(path.resolve(context.projectRoot))) {
    return { success: false, output: '', error: 'Path traversal not allowed' };
  }

  try {
    switch (action) {
      case 'read': {
        const content = await fs.readFile(resolvedPath, 'utf-8');
        const sha256 = createHash('sha256').update(content).digest('hex');
        return { success: true, output: content, data: { sha256, size: content.length, path: relPath } };
      }
      case 'write': {
        const content = args.content as string;
        if (!content && content !== '') return { success: false, output: '', error: 'Content is required for write action' };
        await fs.mkdir(path.dirname(resolvedPath), { recursive: true });
        await fs.writeFile(resolvedPath, content);
        return { success: true, output: `Written ${content.length} bytes to ${relPath}`, filesModified: [relPath] };
      }
      case 'delete': {
        await fs.unlink(resolvedPath);
        return { success: true, output: `Deleted ${relPath}`, filesModified: [relPath] };
      }
      case 'list': {
        const entries = await fs.readdir(resolvedPath, { withFileTypes: true });
        const listing = entries.map(e => `${e.isDirectory() ? 'd' : 'f'} ${e.name}`).join('\n');
        return { success: true, output: listing, data: { count: entries.length } };
      }
      case 'exists': {
        try { await fs.access(resolvedPath); return { success: true, output: 'true' }; }
        catch { return { success: true, output: 'false' }; }
      }
      default:
        return { success: false, output: '', error: `Unknown action: ${action}` };
    }
  } catch (err) {
    return { success: false, output: '', error: err instanceof Error ? err.message : String(err) };
  }
};
