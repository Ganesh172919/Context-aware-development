/**
 * Hallucination Detector — Verifies AI agent output against actual codebase
 * state to detect fabricated imports, non-existent APIs, phantom files, and
 * incorrect type signatures.
 *
 * Detection categories:
 *   1. Phantom imports — referencing modules that don't exist
 *   2. Fabricated APIs — calling functions/methods not in the codebase
 *   3. Type mismatches — using wrong types or inventing types
 *   4. Non-existent files — modifying files that don't exist
 *   5. Stale references — using outdated API signatures
 *
 * @module agent/evaluation/hallucinationDetector
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('hallucination-detector');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CodebaseContext {
  /** Known module paths in the project */
  knownModules: Set<string>;
  /** Known exported symbols (module → exported names) */
  knownExports: Map<string, Set<string>>;
  /** Known file paths in the project */
  knownFiles: Set<string>;
  /** Known type names */
  knownTypes: Set<string>;
  /** Project root directory */
  projectRoot: string;
}

export interface Hallucination {
  type: 'phantom_import' | 'fabricated_api' | 'type_mismatch' | 'phantom_file' | 'stale_reference';
  severity: 'error' | 'warning' | 'info';
  message: string;
  location?: {
    file?: string;
    line?: number;
    column?: number;
  };
  suggestion?: string;
}

export interface HallucinationReport {
  /** Total number of hallucinations detected */
  total: number;
  /** Hallucinations by severity */
  errors: number;
  warnings: number;
  info: number;
  /** Confidence score that the output is hallucination-free (0–100) */
  confidenceScore: number;
  /** Whether the output passes hallucination checks */
  passes: boolean;
  /** Threshold used */
  threshold: number;
  /** All detected hallucinations */
  hallucinations: Hallucination[];
  /** Analysis metadata */
  metadata: {
    analysisTimeMs: number;
    linesAnalyzed: number;
    importsChecked: number;
    apisChecked: number;
  };
}

export interface ImportValidation {
  totalImports: number;
  validImports: number;
  invalidImports: Array<{
    module: string;
    line: number;
    suggestion?: string;
  }>;
}

export interface DetectorConfig {
  /** Confidence threshold to pass (0–100, default: 80) */
  confidenceThreshold?: number;
  /** Check import validity */
  checkImports?: boolean;
  /** Check API call validity */
  checkAPIs?: boolean;
  /** Check type references */
  checkTypes?: boolean;
  /** Check file references */
  checkFiles?: boolean;
}

// ---------------------------------------------------------------------------
// Import Analysis
// ---------------------------------------------------------------------------

interface ParsedImport {
  module: string;
  names: string[];
  line: number;
  isRelative: boolean;
  isPackage: boolean;
}

function parseImports(code: string): ParsedImport[] {
  const imports: ParsedImport[] = [];
  const lines = code.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';

    // Match: import { X, Y } from 'module';
    const namedMatch = line.match(
      /import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/,
    );
    if (namedMatch) {
      const namesRaw = namedMatch[1] ?? '';
      const module = namedMatch[2] ?? '';
      if (module.length === 0) continue;
      const names = namesRaw
        .split(',')
        .map((n) => (n.trim().split(/\s+as\s+/)[0] ?? '').trim())
        .filter((n) => n.length > 0);
      imports.push({
        module,
        names,
        line: i + 1,
        isRelative: module.startsWith('.'),
        isPackage: !module.startsWith('.') && !module.startsWith('/'),
      });
      continue;
    }

    // Match: import X from 'module';
    const defaultMatch = line.match(
      /import\s+(\w+)\s+from\s+['"]([^'"]+)['"]/,
    );
    if (defaultMatch) {
      const name = defaultMatch[1] ?? '';
      const module = defaultMatch[2] ?? '';
      if (name.length === 0 || module.length === 0) continue;
      imports.push({
        module,
        names: [name],
        line: i + 1,
        isRelative: module.startsWith('.'),
        isPackage: !module.startsWith('.'),
      });
      continue;
    }

    // Match: import type { X } from 'module';
    const typeMatch = line.match(
      /import\s+type\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/,
    );
    if (typeMatch) {
      const namesRaw = typeMatch[1] ?? '';
      const module = typeMatch[2] ?? '';
      if (module.length === 0) continue;
      const names = namesRaw
        .split(',')
        .map((n) => (n.trim().split(/\s+as\s+/)[0] ?? '').trim())
        .filter((n) => n.length > 0);
      imports.push({
        module,
        names,
        line: i + 1,
        isRelative: module.startsWith('.'),
        isPackage: !module.startsWith('.'),
      });
    }
  }

  return imports;
}

// ---------------------------------------------------------------------------
// Hallucination Detector
// ---------------------------------------------------------------------------

export class HallucinationDetector {
  private config: Required<DetectorConfig>;

  constructor(config?: DetectorConfig) {
    this.config = {
      confidenceThreshold: 80,
      checkImports: true,
      checkAPIs: true,
      checkTypes: true,
      checkFiles: true,
      ...config,
    };
  }

  /**
   * Analyze generated code for hallucinations.
   */
  async detect(
    generatedCode: string,
    context: CodebaseContext,
  ): Promise<HallucinationReport> {
    const start = Date.now();
    const hallucinations: Hallucination[] = [];
    const lines = generatedCode.split('\n');
    const parsedImports = parseImports(generatedCode);

    // 1. Check imports
    let importsChecked = 0;
    if (this.config.checkImports) {
      for (const imp of parsedImports) {
        importsChecked++;

        if (imp.isRelative) {
          // Check if relative import target exists
          const resolvedPath = this.resolveRelativeImport(imp.module, context);
          if (!context.knownModules.has(resolvedPath) && !context.knownFiles.has(resolvedPath)) {
            const suggestion = this.suggestModule(imp.module, context);
            hallucinations.push({
              type: 'phantom_import',
              severity: 'error',
              message: `Import '${imp.module}' does not resolve to a known module`,
              location: { line: imp.line },
              ...(suggestion ? { suggestion } : {}),
            });
          }
        }

        // Check named imports exist in the module's exports
        if (context.knownExports.has(imp.module)) {
          const moduleExports = context.knownExports.get(imp.module)!;
          for (const name of imp.names) {
            if (!moduleExports.has(name)) {
              const suggestion = this.suggestExport(name, context);
              hallucinations.push({
                type: 'fabricated_api',
                severity: 'warning',
                message: `'${name}' is not exported from '${imp.module}'`,
                location: { line: imp.line },
                ...(suggestion ? { suggestion } : {}),
              });
            }
          }
        }
      }
    }

    // 2. Check for fabricated API calls
    let apisChecked = 0;
    if (this.config.checkAPIs) {
      // Look for method calls on imported objects
      const methodCallPattern = /(\w+)\.([\w]+)\s*\(/g;
      let match;
      while ((match = methodCallPattern.exec(generatedCode)) !== null) {
        apisChecked++;
        const obj = match[1];
        const method = match[2];
        if (!obj || !method) continue;
        // Find which line this is on
        const position = generatedCode.substring(0, match.index).split('\n').length;

        // If the object is an imported name, check if the method exists
        const importOrigin = parsedImports.find((imp) => imp.names.includes(obj));
        if (importOrigin && context.knownExports.has(importOrigin.module)) {
          const exports = context.knownExports.get(importOrigin.module)!;
          if (!exports.has(method) && !exports.has(obj)) {
            hallucinations.push({
              type: 'fabricated_api',
              severity: 'warning',
              message: `Method '${obj}.${method}()' may not exist on the imported object`,
              location: { line: position },
            });
          }
        }
      }
    }

    // 3. Check type references
    if (this.config.checkTypes && context.knownTypes.size > 0) {
      const typeRefPattern = /:\s*([\w]+)(?:\s*[<>|\[\]])/g;
      let typeMatch;
      while ((typeMatch = typeRefPattern.exec(generatedCode)) !== null) {
        const typeName = typeMatch[1];
        if (!typeName) continue;
        // Skip built-in types
        const builtinTypes = new Set([
          'string', 'number', 'boolean', 'void', 'null', 'undefined',
          'any', 'unknown', 'never', 'object', 'Array', 'Map', 'Set',
          'Promise', 'Record', 'Partial', 'Required', 'Pick', 'Omit',
          'Readonly', 'Error', 'Date', 'RegExp', 'Buffer',
        ]);
        if (!builtinTypes.has(typeName) && !context.knownTypes.has(typeName)) {
          const position = generatedCode.substring(0, typeMatch.index).split('\n').length;
          hallucinations.push({
            type: 'type_mismatch',
            severity: 'info',
            message: `Type '${typeName}' is not recognized in the project`,
            location: { line: position },
          });
        }
      }
    }

    // 4. Check file references
    if (this.config.checkFiles) {
      const fileRefPattern = /['"]([./][\w/\-.]+\.(ts|js|tsx|jsx|json|yml|yaml))['"]/g;
      let fileMatch;
      while ((fileMatch = fileRefPattern.exec(generatedCode)) !== null) {
        const filePath = fileMatch[1];
        if (!filePath) continue;
        if (!context.knownFiles.has(filePath) && filePath.startsWith('./')) {
          hallucinations.push({
            type: 'phantom_file',
            severity: 'info',
            message: `Referenced file '${filePath}' may not exist in the project`,
          });
        }
      }
    }

    // Calculate confidence score
    const totalChecks = importsChecked + apisChecked;
    const errorCount = hallucinations.filter((h) => h.severity === 'error').length;
    const warningCount = hallucinations.filter((h) => h.severity === 'warning').length;
    const infoCount = hallucinations.filter((h) => h.severity === 'info').length;

    let confidenceScore = 100;
    confidenceScore -= errorCount * 15;
    confidenceScore -= warningCount * 5;
    confidenceScore -= infoCount * 1;
    confidenceScore = Math.max(0, Math.min(100, confidenceScore));

    const result: HallucinationReport = {
      total: hallucinations.length,
      errors: errorCount,
      warnings: warningCount,
      info: infoCount,
      confidenceScore,
      passes: confidenceScore >= this.config.confidenceThreshold,
      threshold: this.config.confidenceThreshold,
      hallucinations,
      metadata: {
        analysisTimeMs: Date.now() - start,
        linesAnalyzed: lines.length,
        importsChecked,
        apisChecked,
      },
    };

    log.info('Hallucination detection complete', {
      confidence: confidenceScore,
      passes: result.passes,
      total: hallucinations.length,
      errors: errorCount,
      warnings: warningCount,
    });

    return result;
  }

  /**
   * Validate just the imports in generated code.
   */
  async validateImports(
    code: string,
    context: CodebaseContext,
  ): Promise<ImportValidation> {
    const imports = parseImports(code);
    const invalidImports: ImportValidation['invalidImports'] = [];

    for (const imp of imports) {
      if (imp.isRelative) {
        const resolved = this.resolveRelativeImport(imp.module, context);
        if (!context.knownModules.has(resolved)) {
          const suggestion = this.suggestModule(imp.module, context);
          invalidImports.push({
            module: imp.module,
            line: imp.line,
            ...(suggestion ? { suggestion } : {}),
          });
        }
      }
    }

    return {
      totalImports: imports.length,
      validImports: imports.length - invalidImports.length,
      invalidImports,
    };
  }

  // ---- Private Helpers ----------------------------------------------------

  private resolveRelativeImport(module: string, context: CodebaseContext): string {
    // Remove file extensions for matching
    let resolved = module.replace(/\.(ts|js|tsx|jsx)$/, '');
    // Normalize path separators
    resolved = resolved.replace(/\\/g, '/');
    return resolved;
  }

  private suggestModule(module: string, context: CodebaseContext): string | undefined {
    const baseName = module.split('/').pop()?.replace(/\.(ts|js)$/, '') ?? '';
    for (const known of context.knownModules) {
      if (known.includes(baseName)) {
        return `Did you mean '${known}'?`;
      }
    }
    return undefined;
  }

  private suggestExport(name: string, context: CodebaseContext): string | undefined {
    const nameLower = name.toLowerCase();
    for (const [module, exports] of context.knownExports) {
      for (const exp of exports) {
        if (exp.toLowerCase() === nameLower) {
          return `Did you mean '${exp}' from '${module}'?`;
        }
      }
    }
    return undefined;
  }
}
