/**
 * Refactor Tool — Automated code transformations for the AI agent.
 */

import type { ToolDefinition, ToolHandler, ToolExecutionResult, ToolExecutionContext } from './toolTypes.js';

export const refactorToolDef: ToolDefinition = {
  name: 'refactor',
  description: 'Perform automated code refactoring operations: rename symbols, extract functions, move code between files.',
  category: 'refactor',
  parameters: [
    { name: 'action', type: 'string', description: 'Refactoring action', required: true, enum: ['rename', 'extract_function', 'inline', 'move'] },
    { name: 'targetFile', type: 'string', description: 'File to refactor (relative path)', required: true },
    { name: 'oldName', type: 'string', description: 'Current name (for rename)', required: false },
    { name: 'newName', type: 'string', description: 'New name (for rename/extract)', required: false },
    { name: 'startLine', type: 'number', description: 'Start line (for extract)', required: false },
    { name: 'endLine', type: 'number', description: 'End line (for extract)', required: false },
    { name: 'destinationFile', type: 'string', description: 'Destination file (for move)', required: false },
  ],
  timeoutMs: 15_000,
  mutates: true,
};

export const refactorToolHandler: ToolHandler = async (
  args: Record<string, unknown>,
  context: ToolExecutionContext,
): Promise<ToolExecutionResult> => {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');

  const action = args.action as string;
  const targetFile = path.resolve(context.projectRoot, args.targetFile as string);

  if (!targetFile.startsWith(path.resolve(context.projectRoot))) {
    return { success: false, output: '', error: 'Path traversal not allowed' };
  }

  try {
    const content = await fs.readFile(targetFile, 'utf-8');
    const lines = content.split('\n');
    const relPath = path.relative(context.projectRoot, targetFile);

    switch (action) {
      case 'rename': {
        const oldName = args.oldName as string;
        const newName = args.newName as string;
        if (!oldName || !newName) return { success: false, output: '', error: 'oldName and newName required for rename' };
        const regex = new RegExp(`\\b${oldName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g');
        const updated = content.replace(regex, newName);
        const count = (content.match(regex) ?? []).length;
        if (count === 0) return { success: false, output: '', error: `Symbol "${oldName}" not found in ${relPath}` };
        await fs.writeFile(targetFile, updated);
        return { success: true, output: `Renamed "${oldName}" → "${newName}" (${count} occurrences) in ${relPath}`, filesModified: [relPath] };
      }
      case 'extract_function': {
        const startLine = Number(args.startLine);
        const endLine = Number(args.endLine);
        const start = startLine - 1;
        const end = endLine - 1;
        const fnName = args.newName as string;
        if (!fnName || !Number.isFinite(startLine) || !Number.isFinite(endLine)) {
          return { success: false, output: '', error: 'newName, startLine, endLine required for extract_function' };
        }
        if (start < 0 || end < start || end >= lines.length) {
          return { success: false, output: '', error: `Invalid line range: ${startLine}-${endLine}` };
        }
        const extracted = lines.slice(start, end + 1).join('\n');
        const indent = lines[start]?.match(/^\s*/)?.[0] ?? '';
        const fnDef = `\nfunction ${fnName}() {\n${extracted}\n}\n`;
        lines.splice(start, end - start + 1, `${indent}${fnName}();`);
        lines.push(fnDef);
        await fs.writeFile(targetFile, lines.join('\n'));
        return { success: true, output: `Extracted lines ${start + 1}-${end + 1} into function "${fnName}"`, filesModified: [relPath] };
      }
      case 'move': {
        const dest = args.destinationFile as string;
        if (!dest) return { success: false, output: '', error: 'destinationFile required for move' };
        const destPath = path.resolve(context.projectRoot, dest);
        if (!destPath.startsWith(path.resolve(context.projectRoot))) return { success: false, output: '', error: 'Path traversal not allowed' };
        await fs.mkdir(path.dirname(destPath), { recursive: true });
        await fs.rename(targetFile, destPath);
        return { success: true, output: `Moved ${relPath} → ${dest}`, filesModified: [relPath, dest] };
      }
      default:
        return { success: false, output: '', error: `Unknown refactor action: ${action}` };
    }
  } catch (err) {
    return { success: false, output: '', error: err instanceof Error ? err.message : String(err) };
  }
};
