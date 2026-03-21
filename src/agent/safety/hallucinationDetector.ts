/**
 * Hallucination Detector
 *
 * Validates AI agent outputs against known facts, existing APIs, and
 * structural constraints to detect and reject potentially hallucinated content.
 *
 * Features:
 *   - Cross-reference generated code against existing codebase signatures
 *   - Validate import paths against real file system
 *   - Check function/class names against known symbols
 *   - Confidence scoring with configurable rejection thresholds
 *   - Context-store fact verification
 *   - Pattern-based hallucination heuristics
 *   - Detailed violation reports
 *
 * Usage:
 *   const detector = new HallucinationDetector({ threshold: 0.7 });
 *   const result = await detector.validate(generatedCode, context);
 *   if (!result.passed) {
 *     console.error('Hallucination detected:', result.violations);
 *   }
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('hallucination-detector');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface HallucinationViolation {
  /** Type of violation detected. */
  type:
    | 'phantom_import'
    | 'phantom_function'
    | 'phantom_class'
    | 'phantom_module'
    | 'inconsistent_api'
    | 'fabricated_data'
    | 'invalid_reference'
    | 'contradictory_logic';
  /** Severity: low, medium, high, critical. */
  severity: 'low' | 'medium' | 'high' | 'critical';
  /** Description of the violation. */
  message: string;
  /** Line number where violation was detected (if applicable). */
  line?: number;
  /** The problematic code snippet. */
  snippet?: string;
  /** Suggested fix or alternative. */
  suggestion?: string;
}

export interface HallucinationReport {
  /** Overall pass/fail. */
  passed: boolean;
  /** Confidence score (0.0 = definitely hallucinated, 1.0 = definitely valid). */
  confidence: number;
  /** List of detected violations. */
  violations: HallucinationViolation[];
  /** Total checks performed. */
  checksPerformed: number;
  /** Checks that passed. */
  checksPassed: number;
  /** Duration of validation in ms. */
  durationMs: number;
}

export interface ValidationContext {
  /** Known file paths in the project. */
  knownFiles?: string[];
  /** Known exported symbols (functions, classes, constants). */
  knownSymbols?: string[];
  /** Known module/package names. */
  knownModules?: string[];
  /** Existing API signatures: { name: string; params: string[] }. */
  knownApis?: Array<{ name: string; params: string[]; returnType?: string }>;
  /** Context units for fact verification. */
  contextFacts?: string[];
  /** Project language. */
  language?: 'typescript' | 'javascript' | 'python' | 'go' | 'rust';
}

export interface HallucinationDetectorOptions {
  /** Confidence threshold below which output is rejected. Default: 0.6. */
  threshold?: number;
  /** Enable import path validation. Default: true. */
  checkImports?: boolean;
  /** Enable symbol reference validation. Default: true. */
  checkSymbols?: boolean;
  /** Enable API consistency checks. Default: true. */
  checkApiConsistency?: boolean;
  /** Enable pattern-based heuristics. Default: true. */
  checkPatterns?: boolean;
  /** Maximum violations before early termination. Default: 50. */
  maxViolations?: number;
}

// ---------------------------------------------------------------------------
// Pattern-based heuristics
// ---------------------------------------------------------------------------

/** Common hallucination patterns in generated code. */
const HALLUCINATION_PATTERNS: Array<{
  regex: RegExp;
  type: HallucinationViolation['type'];
  severity: HallucinationViolation['severity'];
  message: string;
}> = [
  {
    regex: /(?:TODO|FIXME|HACK):\s*(?:implement|fill in|add logic|replace with actual)/i,
    type: 'fabricated_data',
    severity: 'high',
    message: 'Placeholder code detected — implementation is incomplete'
  },
  {
    regex: /\b(?:example\.com|foo\.bar|test\.test|placeholder\.io)\b/,
    type: 'fabricated_data',
    severity: 'medium',
    message: 'Placeholder URL/domain detected in code'
  },
  {
    regex: /(?:api_key|secret|password|token)\s*[:=]\s*['"][A-Za-z0-9]{8,}['"]/,
    type: 'fabricated_data',
    severity: 'critical',
    message: 'Hardcoded credential detected — likely fabricated'
  },
  {
    regex: /(?:version|v)\s*[:=]\s*['"](?:99\.|100\.|\d{3,}\.)/,
    type: 'fabricated_data',
    severity: 'low',
    message: 'Suspicious version number detected'
  },
  {
    regex: /\bthrow\s+new\s+Error\s*\(\s*['"]Not?\s*implemented['"]\s*\)/i,
    type: 'fabricated_data',
    severity: 'high',
    message: 'Stub implementation detected — function throws "not implemented"'
  },
  {
    regex: /\/\/\s*\.\.\.\s*(?:rest of|remaining|other|more)\s/i,
    type: 'fabricated_data',
    severity: 'high',
    message: 'Truncated code comment detected — content may be missing'
  }
];

// ---------------------------------------------------------------------------
// Import extraction helpers
// ---------------------------------------------------------------------------

function extractImports(code: string, language: string): string[] {
  const imports: string[] = [];

  if (language === 'typescript' || language === 'javascript') {
    // ES imports: import { x } from 'module'
    const esImportRegex = /import\s+(?:.*?\s+from\s+)?['"]([^'"]+)['"]/g;
    let match: RegExpExecArray | null;
    while ((match = esImportRegex.exec(code)) !== null) {
      if (match[1]) imports.push(match[1]);
    }
    // require calls
    const requireRegex = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
    while ((match = requireRegex.exec(code)) !== null) {
      if (match[1]) imports.push(match[1]);
    }
  } else if (language === 'python') {
    const pyImportRegex = /(?:from\s+(\S+)\s+import|import\s+(\S+))/g;
    let match: RegExpExecArray | null;
    while ((match = pyImportRegex.exec(code)) !== null) {
      imports.push((match[1] ?? match[2])!);
    }
  }

  return imports;
}

function extractReferencedSymbols(code: string): string[] {
  // Extract function calls and class instantiations
  const symbols: Set<string> = new Set();

  // Function calls: functionName(
  const fnRegex = /\b([A-Za-z_$][A-Za-z0-9_$]*)\s*\(/g;
  let match: RegExpExecArray | null;
  while ((match = fnRegex.exec(code)) !== null) {
    const name = match[1]!;
    // Filter out language keywords and common builtins
    if (!isKeywordOrBuiltin(name)) {
      symbols.add(name);
    }
  }

  // new ClassName
  const classRegex = /new\s+([A-Z][A-Za-z0-9_$]*)/g;
  while ((match = classRegex.exec(code)) !== null) {
    if (match[1]) symbols.add(match[1]);
  }

  return [...symbols];
}

function isKeywordOrBuiltin(name: string): boolean {
  const keywords = new Set([
    'if',
    'else',
    'for',
    'while',
    'do',
    'switch',
    'case',
    'break',
    'continue',
    'return',
    'throw',
    'try',
    'catch',
    'finally',
    'new',
    'delete',
    'typeof',
    'instanceof',
    'void',
    'this',
    'super',
    'class',
    'extends',
    'function',
    'const',
    'let',
    'var',
    'import',
    'export',
    'default',
    'from',
    'async',
    'await',
    'yield',
    'require',
    'module',
    'console',
    'process',
    'Buffer',
    'Promise',
    'Array',
    'Object',
    'String',
    'Number',
    'Boolean',
    'Date',
    'Map',
    'Set',
    'WeakMap',
    'WeakSet',
    'Symbol',
    'Error',
    'TypeError',
    'RangeError',
    'JSON',
    'Math',
    'parseInt',
    'parseFloat',
    'isNaN',
    'setTimeout',
    'setInterval',
    'clearTimeout',
    'clearInterval',
    'RegExp',
    'Proxy',
    'Reflect',
    'URL',
    'fetch',
    'describe',
    'it',
    'test',
    'expect',
    'beforeEach',
    'afterEach',
    'beforeAll',
    'afterAll'
  ]);
  return keywords.has(name);
}

// ---------------------------------------------------------------------------
// HallucinationDetector implementation
// ---------------------------------------------------------------------------

export class HallucinationDetector {
  private readonly threshold: number;
  private readonly checkImports: boolean;
  private readonly checkSymbols: boolean;
  private readonly checkApiConsistency: boolean;
  private readonly checkPatterns: boolean;
  private readonly maxViolations: number;

  constructor(options: HallucinationDetectorOptions = {}) {
    this.threshold = options.threshold ?? 0.6;
    this.checkImports = options.checkImports ?? true;
    this.checkSymbols = options.checkSymbols ?? true;
    this.checkApiConsistency = options.checkApiConsistency ?? true;
    this.checkPatterns = options.checkPatterns ?? true;
    this.maxViolations = options.maxViolations ?? 50;
  }

  /**
   * Validate generated code for hallucinations.
   */
  async validate(code: string, context: ValidationContext = {}): Promise<HallucinationReport> {
    const startMs = performance.now();
    const violations: HallucinationViolation[] = [];
    let checksPerformed = 0;
    let checksPassed = 0;
    const language = context.language ?? 'typescript';

    // 1. Pattern-based heuristic checks
    if (this.checkPatterns) {
      const lines = code.split('\n');
      for (const pattern of HALLUCINATION_PATTERNS) {
        checksPerformed++;
        let found = false;
        for (let i = 0; i < lines.length; i++) {
          if (pattern.regex.test(lines[i]!)) {
            violations.push({
              ...pattern,
              line: i + 1,
              snippet: lines[i]!.trim()
            });
            found = true;
          }
        }
        if (!found) checksPassed++;
        if (violations.length >= this.maxViolations) break;
      }
    }

    // 2. Import path validation
    if (this.checkImports && context.knownFiles && violations.length < this.maxViolations) {
      const imports = extractImports(code, language);
      const knownFiles = new Set(context.knownFiles);

      for (const importPath of imports) {
        checksPerformed++;
        // Skip node_modules / npm packages (start with non-relative path)
        if (!importPath.startsWith('.') && !importPath.startsWith('/')) {
          checksPassed++;
          continue;
        }

        // Check if the import path resolves to a known file
        const normalizedImport = importPath.replace(/\.(js|ts|mjs|cjs)$/, '');
        const matchFound = [...knownFiles].some(
          (f) => f.includes(normalizedImport) || f.includes(importPath)
        );

        if (matchFound) {
          checksPassed++;
        } else {
          violations.push({
            type: 'phantom_import',
            severity: 'high',
            message: `Import path '${importPath}' does not match any known file`,
            snippet: importPath,
            suggestion: 'Verify the import path exists in the project'
          });
        }
      }
    }

    // 3. Symbol reference validation
    if (this.checkSymbols && context.knownSymbols && violations.length < this.maxViolations) {
      const referenced = extractReferencedSymbols(code);
      const knownSymbols = new Set(context.knownSymbols);

      for (const symbol of referenced) {
        checksPerformed++;
        if (knownSymbols.has(symbol)) {
          checksPassed++;
        } else {
          // Not all unknown symbols are hallucinations — could be locally defined
          // Only flag if it looks like an external reference
          const definedLocally =
            code.includes(`function ${symbol}`) ||
            code.includes(`class ${symbol}`) ||
            code.includes(`const ${symbol}`) ||
            code.includes(`let ${symbol}`) ||
            code.includes(`var ${symbol}`);

          if (!definedLocally) {
            violations.push({
              type: 'phantom_function',
              severity: 'medium',
              message: `Referenced symbol '${symbol}' not found in known symbols or local definitions`,
              snippet: symbol,
              suggestion: `Check if '${symbol}' is defined or imported correctly`
            });
          } else {
            checksPassed++;
          }
        }
      }
    }

    // 4. API consistency checks
    if (this.checkApiConsistency && context.knownApis && violations.length < this.maxViolations) {
      for (const api of context.knownApis) {
        checksPerformed++;
        // Check if code calls this API with wrong number of arguments
        const callRegex = new RegExp(
          `\\b${api.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\(([^)]*)\\)`,
          'g'
        );
        let callMatch: RegExpExecArray | null;
        while ((callMatch = callRegex.exec(code)) !== null) {
          const args = callMatch[1]!.split(',').filter((a) => a.trim().length > 0);
          if (args.length !== api.params.length && api.params.length > 0) {
            violations.push({
              type: 'inconsistent_api',
              severity: 'high',
              message: `API '${api.name}' called with ${args.length} args, expected ${api.params.length}`,
              snippet: callMatch[0],
              suggestion: `Expected params: ${api.params.join(', ')}`
            });
          } else {
            checksPassed++;
          }
        }
      }
    }

    // 5. Fact verification against context store
    if (context.contextFacts && violations.length < this.maxViolations) {
      checksPerformed++;
      // Check for contradictions with known facts
      const codeComments = code.match(/\/\/.*|\/\*[\s\S]*?\*\/|#.*/g) ?? [];
      const commentText = codeComments.join(' ').toLowerCase();

      for (const fact of context.contextFacts) {
        const factLower = fact.toLowerCase();
        // Simple contradiction detection: look for negation of facts
        if (
          commentText.includes(`not ${factLower}`) ||
          commentText.includes(`don't ${factLower}`) ||
          commentText.includes(`never ${factLower}`)
        ) {
          violations.push({
            type: 'contradictory_logic',
            severity: 'high',
            message: `Code comments may contradict known fact: "${fact}"`,
            suggestion: 'Verify code logic aligns with project constraints'
          });
        }
      }
      if (!violations.some((v) => v.type === 'contradictory_logic')) {
        checksPassed++;
      }
    }

    // Calculate confidence score
    const confidence =
      checksPerformed === 0 ? 1.0 : Math.max(0, Math.min(1, checksPassed / checksPerformed));

    const passed =
      confidence >= this.threshold && !violations.some((v) => v.severity === 'critical');
    const durationMs = Math.round(performance.now() - startMs);

    const report: HallucinationReport = {
      passed,
      confidence,
      violations,
      checksPerformed,
      checksPassed,
      durationMs
    };

    log.debug('Hallucination check complete', {
      passed,
      confidence: confidence.toFixed(3),
      violations: violations.length,
      checksPerformed,
      durationMs
    });

    return report;
  }

  /**
   * Quick check: returns true if code passes hallucination checks.
   */
  async quickCheck(code: string, context?: ValidationContext): Promise<boolean> {
    const report = await this.validate(code, context);
    return report.passed;
  }
}
