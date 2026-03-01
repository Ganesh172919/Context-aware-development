/**
 * Output Quality Scorer
 *
 * Scores agent-generated code across multiple dimensions:
 *  - Correctness (syntax, imports, types)
 *  - Completeness (covers all requirements)
 *  - Style conformance (naming, formatting)
 *  - Complexity (cyclomatic, cognitive)
 *  - Documentation quality (comments, JSDoc)
 *
 * Returns a composite score 0-100 with per-dimension breakdown.
 */
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('quality-scorer');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface QualityScore {
  overall: number;          // 0-100
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  dimensions: {
    correctness: DimensionScore;
    completeness: DimensionScore;
    style: DimensionScore;
    complexity: DimensionScore;
    documentation: DimensionScore;
  };
  suggestions: string[];
}

export interface DimensionScore {
  score: number;            // 0-100
  weight: number;           // 0-1
  details: string;
}

// ---------------------------------------------------------------------------
// Scoring weights
// ---------------------------------------------------------------------------

const WEIGHTS = {
  correctness: 0.35,
  completeness: 0.25,
  style: 0.15,
  complexity: 0.10,
  documentation: 0.15,
};

// ---------------------------------------------------------------------------
// Individual dimension scorers
// ---------------------------------------------------------------------------

function scoreCorrectness(code: string): DimensionScore {
  let score = 100;
  const issues: string[] = [];

  // Check bracket balance
  const openBraces = (code.match(/{/g) || []).length;
  const closeBraces = (code.match(/}/g) || []).length;
  if (openBraces !== closeBraces) {
    score -= 30;
    issues.push('Unbalanced braces');
  }

  const openParens = (code.match(/\(/g) || []).length;
  const closeParens = (code.match(/\)/g) || []).length;
  if (openParens !== closeParens) {
    score -= 30;
    issues.push('Unbalanced parentheses');
  }

  // Check for common errors
  if (/\bvar\b/.test(code)) {
    score -= 5;
    issues.push('Uses var instead of let/const');
  }

  if (/==(?!=)/.test(code)) {
    score -= 5;
    issues.push('Uses == instead of ===');
  }

  // Check TypeScript specific
  if (/:\s*any\b/.test(code)) {
    score -= 10;
    issues.push('Uses explicit `any` type');
  }

  // @ts-ignore
  if (/@ts-ignore/.test(code)) {
    score -= 10;
    issues.push('Uses @ts-ignore');
  }

  return {
    score: Math.max(0, score),
    weight: WEIGHTS.correctness,
    details: issues.length > 0 ? issues.join('; ') : 'No correctness issues',
  };
}

function scoreCompleteness(
  code: string,
  requirements?: string[],
): DimensionScore {
  let score = 70; // Default to 70 if can't check requirements
  const issues: string[] = [];

  // Check code has exports (producing something)
  const hasExports = /export\s/.test(code);
  if (!hasExports) {
    score -= 20;
    issues.push('No exports found');
  }

  // Check for error handling
  const hasTryCatch = /try\s*{/.test(code);
  const hasThrow = /throw\s/.test(code);
  if (!hasTryCatch && !hasThrow) {
    score -= 10;
    issues.push('No error handling');
  }

  // Check for types in TypeScript
  const hasTypeDefs = /(?:interface|type|enum)\s+\w/.test(code);
  if (!hasTypeDefs && code.includes('function')) {
    score -= 5;
    issues.push('No type definitions');
  }

  // Check requirements coverage (if provided)
  if (requirements && requirements.length > 0) {
    const codeLower = code.toLowerCase();
    const covered = requirements.filter((r) => {
      const keywords = r.toLowerCase().split(/\s+/).filter((w) => w.length > 3);
      return keywords.some((kw) => codeLower.includes(kw));
    });
    const coverageRatio = covered.length / requirements.length;
    score = Math.round(coverageRatio * 100);
  }

  return {
    score: Math.max(0, Math.min(100, score)),
    weight: WEIGHTS.completeness,
    details: issues.length > 0 ? issues.join('; ') : 'Appears complete',
  };
}

function scoreStyle(code: string): DimensionScore {
  let score = 100;
  const issues: string[] = [];

  const lines = code.split('\n');

  // Long lines
  const longLines = lines.filter((l) => l.length > 120).length;
  if (longLines > 0) {
    score -= Math.min(20, longLines * 2);
    issues.push(`${longLines} lines exceed 120 chars`);
  }

  // Consistent indentation (should be 2 spaces)
  const tabIndented = lines.filter((l) => l.startsWith('\t')).length;
  if (tabIndented > 0) {
    score -= 10;
    issues.push('Uses tabs instead of spaces');
  }

  // camelCase function names
  const funcNames = code.match(/function\s+([a-zA-Z_]\w*)/g) || [];
  const snakeCaseFuncs = funcNames.filter((fn) => {
    const name = fn.replace('function ', '');
    return /_[a-z]/.test(name) && !name.startsWith('_');
  });
  if (snakeCaseFuncs.length > 0) {
    score -= 5;
    issues.push('Function names should use camelCase');
  }

  // PascalCase class names
  const classNames = code.match(/class\s+([a-zA-Z_]\w*)/g) || [];
  const nonPascalClasses = classNames.filter((cn) => {
    const name = cn.replace('class ', '').trim();
    const first = name[0] ?? '';
    return first.length > 0 && first !== first.toUpperCase();
  });
  if (nonPascalClasses.length > 0) {
    score -= 5;
    issues.push('Class names should use PascalCase');
  }

  // Trailing whitespace
  const trailingWS = lines.filter((l) => l !== l.trimEnd()).length;
  if (trailingWS > lines.length * 0.1) {
    score -= 5;
    issues.push('Trailing whitespace');
  }

  return {
    score: Math.max(0, score),
    weight: WEIGHTS.style,
    details: issues.length > 0 ? issues.join('; ') : 'Style is clean',
  };
}

function scoreComplexity(code: string): DimensionScore {
  let score = 100;
  const issues: string[] = [];

  // Count nesting depth
  let maxDepth = 0;
  let currentDepth = 0;
  for (const char of code) {
    if (char === '{') { currentDepth++; maxDepth = Math.max(maxDepth, currentDepth); }
    if (char === '}') currentDepth--;
  }

  if (maxDepth > 8) {
    score -= 20;
    issues.push(`Deep nesting (${maxDepth} levels)`);
  } else if (maxDepth > 5) {
    score -= 10;
    issues.push(`Moderate nesting (${maxDepth} levels)`);
  }

  // Count conditions
  const conditions = (code.match(/\b(if|else\s+if|switch|case|\?\s*:)\b/g) || []).length;
  const lines = code.split('\n').length;
  const complexityRatio = conditions / Math.max(1, lines);

  if (complexityRatio > 0.15) {
    score -= 20;
    issues.push('High conditional density');
  } else if (complexityRatio > 0.08) {
    score -= 10;
    issues.push('Moderate conditional density');
  }

  // Long functions (> 50 lines)
  const funcMatches = code.match(/(?:function\s+\w|=>\s*{|async\s+function)/g) || [];
  const funcCount = funcMatches.length;
  if (funcCount > 0 && lines / funcCount > 60) {
    score -= 15;
    issues.push('Functions are too long (> 60 lines avg)');
  }

  return {
    score: Math.max(0, score),
    weight: WEIGHTS.complexity,
    details: issues.length > 0 ? issues.join('; ') : 'Complexity is manageable',
  };
}

function scoreDocumentation(code: string): DimensionScore {
  let score = 100;
  const issues: string[] = [];

  // File-level comment / header
  const hasFileComment = code.trimStart().startsWith('/**') || code.trimStart().startsWith('//');
  if (!hasFileComment) {
    score -= 15;
    issues.push('No file-level documentation');
  }

  // JSDoc on exported functions
  const exportedFunctions = code.match(/export\s+(?:async\s+)?function\s+\w+/g) || [];
  const jsDocPreceded = code.match(/\*\/\s*\n\s*export\s+(?:async\s+)?function/g) || [];
  if (exportedFunctions.length > 0 && jsDocPreceded.length < exportedFunctions.length * 0.5) {
    score -= 20;
    issues.push(`Only ${jsDocPreceded.length}/${exportedFunctions.length} exported functions have JSDoc`);
  }

  // Check for inline comments
  const lines = code.split('\n');
  const codeLines = lines.filter((l) => l.trim().length > 0 && !l.trim().startsWith('//') && !l.trim().startsWith('*'));
  const commentLines = lines.filter((l) => l.trim().startsWith('//') || l.trim().startsWith('*'));
  const commentRatio = commentLines.length / Math.max(1, codeLines.length);

  if (commentRatio < 0.05) {
    score -= 15;
    issues.push('Very few comments');
  }

  return {
    score: Math.max(0, score),
    weight: WEIGHTS.documentation,
    details: issues.length > 0 ? issues.join('; ') : 'Well documented',
  };
}

// ---------------------------------------------------------------------------
// Grade mapping
// ---------------------------------------------------------------------------

function getGrade(score: number): QualityScore['grade'] {
  if (score >= 90) return 'A';
  if (score >= 80) return 'B';
  if (score >= 70) return 'C';
  if (score >= 60) return 'D';
  return 'F';
}

// ---------------------------------------------------------------------------
// Main scoring function
// ---------------------------------------------------------------------------

/**
 * Score the quality of generated code.
 */
export function scoreCodeQuality(
  code: string,
  options?: { requirements?: string[] },
): QualityScore {
  const dimensions = {
    correctness: scoreCorrectness(code),
    completeness: scoreCompleteness(code, options?.requirements),
    style: scoreStyle(code),
    complexity: scoreComplexity(code),
    documentation: scoreDocumentation(code),
  };

  const overall = Math.round(
    dimensions.correctness.score * dimensions.correctness.weight +
    dimensions.completeness.score * dimensions.completeness.weight +
    dimensions.style.score * dimensions.style.weight +
    dimensions.complexity.score * dimensions.complexity.weight +
    dimensions.documentation.score * dimensions.documentation.weight,
  );

  const suggestions: string[] = [];
  for (const [name, dim] of Object.entries(dimensions)) {
    if (dim.score < 70) {
      suggestions.push(`Improve ${name}: ${dim.details}`);
    }
  }

  return {
    overall,
    grade: getGrade(overall),
    dimensions,
    suggestions,
  };
}
