import path from 'node:path';
import { parseContextUnitsFromFile, type ParsedContextUnit } from './io.js';
import type { ContextCompiledIndexUnit } from './indexRenderer.js';

export type MaterializeContextUnitsByIdOptions = {
  projectRoot: string;
  contextRoot: string;
  indexEntriesById: ReadonlyMap<string, ContextCompiledIndexUnit>;
  ids: string[];
};

function normalizeRequestedIds(ids: string[]): string[] {
  return [...new Set(ids.map((id) => id.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b)
  );
}

function resolveContextFilePath(options: {
  projectRoot: string;
  contextRoot: string;
  relativePath: string;
}): string {
  const absolute = path.isAbsolute(options.relativePath)
    ? options.relativePath
    : path.resolve(options.projectRoot, options.relativePath);
  const contextRoot = path.resolve(options.contextRoot);
  const relToContext = path.relative(contextRoot, absolute);
  if (relToContext.startsWith('..') || path.isAbsolute(relToContext)) {
    throw new Error(
      `Invalid context index entry path ${options.relativePath}; expected a file under ${contextRoot}`
    );
  }
  return absolute;
}

export async function materializeContextUnitsById(
  options: MaterializeContextUnitsByIdOptions
): Promise<Map<string, ParsedContextUnit>> {
  const ids = normalizeRequestedIds(options.ids);
  if (ids.length === 0) return new Map();

  const entryById = options.indexEntriesById;
  const idsByFile = new Map<string, string[]>();

  for (const id of ids) {
    const entry = entryById.get(id);
    if (!entry) {
      throw new Error(
        `Context unit not found in compiled index: ${id}. Rebuild with "cad ctx cache warm --index".`
      );
    }
    const filePath = resolveContextFilePath({
      projectRoot: options.projectRoot,
      contextRoot: options.contextRoot,
      relativePath: entry.meta.file
    });
    const list = idsByFile.get(filePath) ?? [];
    list.push(id);
    idsByFile.set(filePath, list);
  }

  const resolved = new Map<string, ParsedContextUnit>();

  for (const [filePath, fileIds] of [...idsByFile.entries()].sort((a, b) =>
    a[0].localeCompare(b[0])
  )) {
    const parsedUnits = await parseContextUnitsFromFile(filePath);
    for (const id of fileIds) {
      const entry = entryById.get(id);
      if (!entry) continue;
      const unit =
        parsedUnits.find(
          (candidate) => candidate.id === id && candidate.__meta.docIndex === entry.meta.docIndex
        ) ?? parsedUnits.find((candidate) => candidate.id === id);
      if (!unit) {
        throw new Error(
          `Context unit not found while materializing ${id} from ${entry.meta.file}. Rebuild with "cad ctx cache warm --index".`
        );
      }
      resolved.set(id, unit);
    }
  }

  return resolved;
}
