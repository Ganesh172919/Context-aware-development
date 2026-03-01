/**
 * Test Generator Tool — Auto-generate vitest-compatible smoke tests for exported symbols.
 *
 * Design goal: produce runnable tests with no TODO/FIXME placeholders.
 */

import type {
  ToolDefinition,
  ToolHandler,
  ToolExecutionContext,
  ToolExecutionResult
} from './toolTypes.js';

export const testGeneratorToolDef: ToolDefinition = {
  name: 'test_generator',
  description:
    'Generate vitest-compatible smoke tests for a source file. Emits compile-safe tests with no TODO placeholders.',
  category: 'test',
  parameters: [
    {
      name: 'sourceFile',
      type: 'string',
      description: 'Source file to generate tests for (relative path)',
      required: true
    },
    {
      name: 'testDir',
      type: 'string',
      description: 'Test directory (relative path)',
      required: false,
      default: 'test'
    },
    {
      name: 'style',
      type: 'string',
      description: 'Test style',
      required: false,
      default: 'unit',
      enum: ['unit', 'integration']
    }
  ],
  timeoutMs: 10_000,
  mutates: true
};

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractExports(source: string): {
  functions: string[];
  classes: string[];
  consts: string[];
} {
  const exportedFunctions = [...source.matchAll(/export\s+(?:async\s+)?function\s+(\w+)/g)].map(
    (m) => m[1]
  );
  const exportedClasses = [...source.matchAll(/export\s+class\s+(\w+)/g)].map((m) => m[1]);
  const exportedConsts = [...source.matchAll(/export\s+(?:const|let)\s+(\w+)/g)].map((m) => m[1]);
  return {
    functions: exportedFunctions.filter((v): v is string => Boolean(v)),
    classes: exportedClasses.filter((v): v is string => Boolean(v)),
    consts: exportedConsts.filter((v): v is string => Boolean(v))
  };
}

export const testGeneratorToolHandler: ToolHandler = async (
  args: Record<string, unknown>,
  context: ToolExecutionContext
): Promise<ToolExecutionResult> => {
  const fs = await import('node:fs/promises');
  const pathMod = await import('node:path');

  function resolveWithinRoot(projectRoot: string, relativePath: string): string | null {
    const root = pathMod.resolve(projectRoot);
    const resolved = pathMod.resolve(root, relativePath);
    const prefix = root.endsWith(pathMod.sep) ? root : `${root}${pathMod.sep}`;
    if (resolved === root) return resolved;
    if (!resolved.startsWith(prefix)) return null;
    return resolved;
  }

  function toImportPath(fromFile: string, toFile: string): string {
    const rel = pathMod.relative(pathMod.dirname(fromFile), toFile).replace(/\\/g, '/');
    return rel.startsWith('.') ? rel : `./${rel}`;
  }

  const sourceFile = asNonEmptyString(args.sourceFile);
  if (!sourceFile) return { success: false, output: '', error: 'sourceFile is required' };

  const testDir = asNonEmptyString(args.testDir) ?? 'test';
  const styleRaw = asNonEmptyString(args.style) ?? 'unit';
  const style = styleRaw === 'integration' ? 'integration' : 'unit';

  const projectRoot = pathMod.resolve(context.projectRoot);
  const sourcePath = resolveWithinRoot(projectRoot, sourceFile);
  if (!sourcePath) return { success: false, output: '', error: 'Path traversal not allowed' };

  try {
    const content = await fs.readFile(sourcePath, 'utf8');
    const baseName = pathMod.basename(sourceFile, pathMod.extname(sourceFile));
    const testFileName = `${baseName}.test.ts`;
    const testFilePathResolved = resolveWithinRoot(projectRoot, pathMod.join(testDir, testFileName));
    if (!testFilePathResolved) {
      return { success: false, output: '', error: 'Invalid testDir (path traversal)' };
    }

    const exports = extractExports(content);
    const allExports = [...exports.functions, ...exports.classes, ...exports.consts];

    const sourceJsPath = sourcePath.replace(/\.ts$/, '.js');
    const importPath = toImportPath(testFilePathResolved, sourceJsPath);

    const lines: string[] = [];
    lines.push(`import { describe, it, expect } from 'vitest';`);
    if (allExports.length > 0) {
      lines.push(`import { ${allExports.join(', ')} } from '${importPath}';`);
    }
    lines.push('');

    const suiteName = style === 'integration' ? `${baseName} - integration` : baseName;
    lines.push(`describe('${suiteName}', () => {`);

    if (allExports.length === 0) {
      lines.push(`  it('has no named exports (smoke)', () => {`);
      lines.push(`    expect(true).toBe(true);`);
      lines.push(`  });`);
      lines.push(`});`);
    } else {
      for (const fn of exports.functions) {
        lines.push(`  it('exports function ${fn}', () => {`);
        lines.push(`    expect(typeof ${fn}).toBe('function');`);
        lines.push(`  });`);
      }
      for (const cls of exports.classes) {
        lines.push(`  it('exports class ${cls}', () => {`);
        lines.push(`    expect(typeof ${cls}).toBe('function');`);
        lines.push(`  });`);
      }
      for (const c of exports.consts) {
        lines.push(`  it('exports ${c}', () => {`);
        lines.push(`    expect(${c}).toBeDefined();`);
        lines.push(`  });`);
      }
      lines.push(`});`);
    }

    lines.push('');
    const testContent = lines.join('\n');

    await fs.mkdir(pathMod.dirname(testFilePathResolved), { recursive: true });
    await fs.writeFile(testFilePathResolved, testContent, 'utf8');

    const relTestPath = pathMod.relative(projectRoot, testFilePathResolved).replace(/\\/g, '/');
    return {
      success: true,
      output: `Generated test file: ${relTestPath}\n  Functions: ${exports.functions.length}\n  Classes: ${exports.classes.length}\n  Constants: ${exports.consts.length}`,
      filesModified: [relTestPath]
    };
  } catch (err) {
    return { success: false, output: '', error: err instanceof Error ? err.message : String(err) };
  }
};
