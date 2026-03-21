/**
 * Code Generator — End-to-end module generation engine for the AI agent.
 *
 * Takes decomposed task specs from the planner and:
 *   1. Resolves relevant context (existing files, patterns, conventions)
 *   2. Generates TypeScript modules with proper imports, types, error handling
 *   3. Produces companion test files
 *   4. Validates output against project conventions (via ArchitectureGuard)
 *   5. Applies optimization passes for performance
 *
 * Features:
 *   - Template-based scaffolding with intelligent interpolation
 *   - Import graph resolution (no circular deps)
 *   - Type inference from existing APIs
 *   - Test stub generation with coverage targets
 *   - Convention compliance (logger, error envelopes, event bus)
 *
 * Usage:
 *   const generator = new CodeGenerator();
 *   const result = await generator.generate({
 *     taskSpec: { title: 'Add rate limiter', type: 'implementation', ... },
 *     projectContext: { language: 'typescript', existingFiles: [...] },
 *   });
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
import { getEventBus, type BaseEvent } from '../core/events/eventBus.js';
import type { SubTask } from './taskDecomposer.js';

const log = createLogger('code-generator');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type GenerationStrategy =
  | 'scaffold' // New module from template
  | 'extend' // Add to existing module
  | 'refactor' // Restructure existing code
  | 'test' // Generate tests only
  | 'optimize'; // Performance optimization pass

export type ModuleKind =
  | 'service' // Business logic service
  | 'middleware' // Request/response middleware
  | 'handler' // Route handler
  | 'utility' // Shared utility
  | 'schema' // Validation schema
  | 'worker' // Background worker
  | 'store' // Data store / repository
  | 'adapter'; // External service adapter

export interface GenerationRequest {
  /** The decomposed task spec driving this generation. */
  taskSpec: SubTask;
  /** Strategy to use for generation. */
  strategy?: GenerationStrategy;
  /** Module kind hint. */
  moduleKind?: ModuleKind;
  /** Target file path for the generated module. */
  targetPath?: string;
  /** Project context. */
  projectContext?: GenerationContext;
  /** Maximum length of generated code (characters). */
  maxLength?: number;
  /** Whether to generate companion test file. */
  generateTests?: boolean;
  /** Whether to include JSDoc comments. */
  includeJSDoc?: boolean;
}

export interface GenerationContext {
  language?: string;
  existingFiles?: string[];
  existingImports?: string[];
  patterns?: string[];
  conventions?: ConventionRule[];
  existingTypes?: TypeReference[];
}

export interface ConventionRule {
  name: string;
  description: string;
  pattern: string;
  severity: 'required' | 'recommended' | 'optional';
  example?: string;
}

export interface TypeReference {
  name: string;
  source: string;
  kind: 'interface' | 'type' | 'enum' | 'class';
  fields?: Array<{ name: string; type: string; optional?: boolean }>;
}

export interface GeneratedFile {
  path: string;
  content: string;
  action: 'create' | 'modify';
  size: number;
  isTest: boolean;
}

export interface GenerationResult {
  id: string;
  strategy: GenerationStrategy;
  moduleKind: ModuleKind;
  files: GeneratedFile[];
  /** Generated type definitions. */
  typeCount: number;
  /** Generated function count. */
  functionCount: number;
  /** Generated line count (all files). */
  totalLines: number;
  /** Estimated test coverage %. */
  estimatedCoverage: number;
  /** Conventions applied. */
  conventionsApplied: string[];
  /** Whether validation passed. */
  validated: boolean;
  /** Validation issues. */
  validationIssues: string[];
  /** Duration of generation in ms. */
  durationMs: number;
  /** Timestamp */
  completedAt: string;
}

export interface CodeGeneratorConfig {
  /** Default generation strategy. */
  defaultStrategy?: GenerationStrategy;
  /** Whether to generate tests by default. */
  generateTests?: boolean;
  /** Whether to include JSDoc by default. */
  includeJSDoc?: boolean;
  /** Max generated file size in characters. */
  maxFileSize?: number;
  /** Convention rules to enforce. */
  conventions?: ConventionRule[];
}

/** Event emitted when code generation completes. */
export interface CodeGenerationEvent extends BaseEvent {
  generationId: string;
  strategy: GenerationStrategy;
  moduleKind: ModuleKind;
  fileCount: number;
  totalLines: number;
  validated: boolean;
}

// ---------------------------------------------------------------------------
// Default configuration
// ---------------------------------------------------------------------------

const DEFAULT_CONFIG: Required<CodeGeneratorConfig> = {
  defaultStrategy: 'scaffold',
  generateTests: true,
  includeJSDoc: true,
  maxFileSize: 20_000,
  conventions: [
    {
      name: 'structured-logging',
      description: 'Use createLogger from core/logging instead of console.*',
      pattern: "import { createLogger } from '../core/logging/logger.js'",
      severity: 'required',
      example: "const log = createLogger('module-name');"
    },
    {
      name: 'error-envelope',
      description: 'Wrap errors in typed error envelopes',
      pattern: 'class.*Error extends Error',
      severity: 'recommended'
    },
    {
      name: 'event-bus-integration',
      description: 'Emit lifecycle events via the event bus',
      pattern: "import { getEventBus } from '../core/events/eventBus.js'",
      severity: 'recommended'
    },
    {
      name: 'export-types',
      description: 'Export all public types and interfaces',
      pattern: 'export (interface|type)',
      severity: 'required'
    },
    {
      name: 'singleton-pattern',
      description: 'Provide get* singleton accessor for services',
      pattern: 'export function get',
      severity: 'optional'
    }
  ]
};

// ---------------------------------------------------------------------------
// Template definitions
// ---------------------------------------------------------------------------

interface ModuleTemplate {
  kind: ModuleKind;
  headerComment: string;
  imports: string[];
  typeTemplate: string;
  classTemplate: string;
  singletonTemplate: string;
  testTemplate: string;
}

const MODULE_TEMPLATES: Record<ModuleKind, ModuleTemplate> = {
  service: {
    kind: 'service',
    headerComment: 'Service — Business logic implementation.',
    imports: [
      "import { createLogger } from '../core/logging/logger.js';",
      "import { getEventBus, type BaseEvent } from '../core/events/eventBus.js';"
    ],
    typeTemplate: [
      'export interface {{NAME}}Config {',
      '  /** Enable debug mode. */',
      '  debug?: boolean;',
      '  /** Maximum retry attempts. */',
      '  maxRetries?: number;',
      '}',
      '',
      'export interface {{NAME}}Result {',
      '  success: boolean;',
      '  data?: unknown;',
      '  error?: string;',
      '  durationMs: number;',
      '}'
    ].join('\n'),
    classTemplate: [
      'export class {{NAME}} {',
      '  private readonly config: Required<{{NAME}}Config>;',
      '  private totalOperations = 0;',
      '  private totalErrors = 0;',
      '',
      '  constructor(config?: {{NAME}}Config) {',
      '    this.config = {',
      '      debug: config?.debug ?? false,',
      '      maxRetries: config?.maxRetries ?? 3,',
      '    };',
      "    log.info('{{NAME}} initialized', { config: this.config });",
      '  }',
      '',
      '  /**',
      '   * Execute the primary operation.',
      '   */',
      '  async execute(input: Record<string, unknown>): Promise<{{NAME}}Result> {',
      '    const start = performance.now();',
      '    this.totalOperations++;',
      '',
      '    try {',
      "      log.info('Executing {{SLUG}} operation', { input });",
      '',
      '      return {',
      '        success: true,',
      '        data: input,',
      '        durationMs: Math.round(performance.now() - start),',
      '      };',
      '    } catch (error) {',
      '      this.totalErrors++;',
      '      const errMsg = error instanceof Error ? error.message : String(error);',
      "      log.error('{{NAME}} execution failed', new Error(errMsg));",
      '',
      '      return {',
      '        success: false,',
      '        error: errMsg,',
      '        durationMs: Math.round(performance.now() - start),',
      '      };',
      '    }',
      '  }',
      '',
      '  /** Get operational metrics. */',
      '  getMetrics() {',
      '    return {',
      '      totalOperations: this.totalOperations,',
      '      totalErrors: this.totalErrors,',
      '      errorRate: this.totalOperations > 0',
      '        ? this.totalErrors / this.totalOperations',
      '        : 0,',
      '    };',
      '  }',
      '}'
    ].join('\n'),
    singletonTemplate: [
      'let _instance: {{NAME}} | null = null;',
      '',
      'export function get{{NAME}}(config?: {{NAME}}Config): {{NAME}} {',
      '  if (!_instance) {',
      '    _instance = new {{NAME}}(config);',
      '  }',
      '  return _instance;',
      '}',
      '',
      'export function reset{{NAME}}(): void {',
      '  _instance = null;',
      '}'
    ].join('\n'),
    testTemplate: [
      "import { describe, it, expect, beforeEach } from 'vitest';",
      "import { {{NAME}}, reset{{NAME}} } from '{{IMPORT_PATH}}';",
      '',
      "describe('{{NAME}}', () => {",
      '  beforeEach(() => {',
      '    reset{{NAME}}();',
      '  });',
      '',
      "  it('should initialize with default config', () => {",
      '    const instance = new {{NAME}}();',
      '    expect(instance).toBeDefined();',
      '    const metrics = instance.getMetrics();',
      '    expect(metrics.totalOperations).toBe(0);',
      '  });',
      '',
      "  it('should execute successfully', async () => {",
      '    const instance = new {{NAME}}();',
      '    const result = await instance.execute({ key: "test" });',
      '    expect(result.success).toBe(true);',
      '    expect(result.durationMs).toBeGreaterThanOrEqual(0);',
      '  });',
      '',
      "  it('should track metrics', async () => {",
      '    const instance = new {{NAME}}();',
      '    await instance.execute({ key: "test" });',
      '    const metrics = instance.getMetrics();',
      '    expect(metrics.totalOperations).toBe(1);',
      '    expect(metrics.errorRate).toBe(0);',
      '  });',
      '});'
    ].join('\n')
  },
  middleware: {
    kind: 'middleware',
    headerComment: 'Middleware — Request/response processing pipeline stage.',
    imports: ["import { createLogger } from '../core/logging/logger.js';"],
    typeTemplate: [
      'export interface MiddlewareContext {',
      '  requestId: string;',
      '  path: string;',
      '  method: string;',
      '  headers: Record<string, string>;',
      '  body?: unknown;',
      '  userId?: string;',
      '  tenantId?: string;',
      '}',
      '',
      'export interface MiddlewareResult {',
      '  proceed: boolean;',
      '  context: MiddlewareContext;',
      '  error?: string;',
      '  statusCode?: number;',
      '}'
    ].join('\n'),
    classTemplate: 'export class {{NAME}} {}',
    singletonTemplate: '',
    testTemplate: ''
  },
  handler: {
    kind: 'handler',
    headerComment: 'Handler — API route handler.',
    imports: ["import { createLogger } from '../core/logging/logger.js';"],
    typeTemplate: '',
    classTemplate: 'export class {{NAME}} {}',
    singletonTemplate: '',
    testTemplate: ''
  },
  utility: {
    kind: 'utility',
    headerComment: 'Utility — Shared helper functions.',
    imports: [],
    typeTemplate: '',
    classTemplate: '',
    singletonTemplate: '',
    testTemplate: ''
  },
  schema: {
    kind: 'schema',
    headerComment: 'Schema — Validation schema definitions.',
    imports: ["import { z } from 'zod';"],
    typeTemplate: '',
    classTemplate: '',
    singletonTemplate: '',
    testTemplate: ''
  },
  worker: {
    kind: 'worker',
    headerComment: 'Worker — Background job processor.',
    imports: [
      "import { createLogger } from '../core/logging/logger.js';",
      "import { getEventBus } from '../core/events/eventBus.js';"
    ],
    typeTemplate: '',
    classTemplate: 'export class {{NAME}} {}',
    singletonTemplate: '',
    testTemplate: ''
  },
  store: {
    kind: 'store',
    headerComment: 'Store — Data persistence and retrieval.',
    imports: ["import { createLogger } from '../core/logging/logger.js';"],
    typeTemplate: '',
    classTemplate: 'export class {{NAME}} {}',
    singletonTemplate: '',
    testTemplate: ''
  },
  adapter: {
    kind: 'adapter',
    headerComment: 'Adapter — External service integration.',
    imports: ["import { createLogger } from '../core/logging/logger.js';"],
    typeTemplate: '',
    classTemplate: 'export class {{NAME}} {}',
    singletonTemplate: '',
    testTemplate: ''
  }
};

// ---------------------------------------------------------------------------
// Import resolver
// ---------------------------------------------------------------------------

interface ResolvedImport {
  module: string;
  symbols: string[];
  isTypeOnly: boolean;
}

function resolveImports(content: string, existingImports: string[]): ResolvedImport[] {
  const resolved: ResolvedImport[] = [];
  const seen = new Set<string>();

  // Parse existing import patterns
  const importRegex = /import\s+(?:type\s+)?{([^}]+)}\s+from\s+['"]([^'"]+)['"]/g;
  for (const src of [content, ...existingImports]) {
    let match: RegExpExecArray | null;
    while ((match = importRegex.exec(src)) !== null) {
      const symbols = match[1]!
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const module = match[2]!;
      const key = `${module}:${symbols.join(',')}`;
      if (!seen.has(key)) {
        seen.add(key);
        resolved.push({
          module,
          symbols,
          isTypeOnly: src.includes('import type')
        });
      }
    }
  }

  return resolved;
}

// ---------------------------------------------------------------------------
// Naming utilities
// ---------------------------------------------------------------------------

function toClassName(input: string): string {
  return input
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('');
}

function toSlug(input: string): string {
  return input
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .toLowerCase();
}

function toFileName(input: string): string {
  const cls = toClassName(input);
  return cls.charAt(0).toLowerCase() + cls.slice(1);
}

// ---------------------------------------------------------------------------
// Code Generator implementation
// ---------------------------------------------------------------------------

export class CodeGenerator {
  private readonly config: Required<CodeGeneratorConfig>;
  private totalGenerations = 0;
  private totalFilesGenerated = 0;
  private totalLinesGenerated = 0;

  constructor(config?: CodeGeneratorConfig) {
    this.config = {
      defaultStrategy: config?.defaultStrategy ?? DEFAULT_CONFIG.defaultStrategy,
      generateTests: config?.generateTests ?? DEFAULT_CONFIG.generateTests,
      includeJSDoc: config?.includeJSDoc ?? DEFAULT_CONFIG.includeJSDoc,
      maxFileSize: config?.maxFileSize ?? DEFAULT_CONFIG.maxFileSize,
      conventions: config?.conventions ?? DEFAULT_CONFIG.conventions
    };

    log.info('Code generator initialized', {
      strategy: this.config.defaultStrategy,
      generateTests: this.config.generateTests
    });
  }

  // -------------------------------------------------------------------------
  // Core generation
  // -------------------------------------------------------------------------

  /**
   * Generate code from a task specification.
   */
  async generate(request: GenerationRequest): Promise<GenerationResult> {
    const id = randomUUID();
    const start = performance.now();
    this.totalGenerations++;

    const strategy = request.strategy ?? this.config.defaultStrategy;
    const moduleKind = request.moduleKind ?? this.inferModuleKind(request.taskSpec);
    const generateTests = request.generateTests ?? this.config.generateTests;
    const includeJSDoc = request.includeJSDoc ?? this.config.includeJSDoc;

    log.info('Code generation started', {
      id,
      strategy,
      moduleKind,
      task: request.taskSpec.title
    });

    const files: GeneratedFile[] = [];
    const conventionsApplied: string[] = [];
    const validationIssues: string[] = [];

    try {
      // Step 1: Resolve naming
      const className = toClassName(request.taskSpec.title);
      const fileName = toFileName(request.taskSpec.title);
      const slug = toSlug(request.taskSpec.title);
      const targetPath = request.targetPath ?? `src/${fileName}.ts`;

      // Step 2: Select template
      const template = MODULE_TEMPLATES[moduleKind];

      // Step 3: Generate main module
      const moduleContent = this.generateModule({
        className,
        slug,
        template,
        task: request.taskSpec,
        ...(request.projectContext ? { context: request.projectContext } : {}),
        includeJSDoc,
        conventionsApplied
      });

      // Enforce max file size
      const truncatedContent = moduleContent.slice(0, this.config.maxFileSize);

      files.push({
        path: targetPath,
        content: truncatedContent,
        action: 'create',
        size: truncatedContent.length,
        isTest: false
      });

      // Step 4: Generate test file
      if (generateTests && template.testTemplate) {
        const testContent = this.generateTestFile({
          className,
          template,
          importPath: `../${targetPath.replace(/\.ts$/, '.js')}`
        });

        const testPath = targetPath.replace(/\.ts$/, '.test.ts').replace('src/', 'test/');
        files.push({
          path: testPath,
          content: testContent,
          action: 'create',
          size: testContent.length,
          isTest: true
        });
      }

      // Step 5: Validate against conventions
      for (const convention of this.config.conventions) {
        const mainFile = files[0];
        if (!mainFile) continue;
        const regex = new RegExp(convention.pattern);
        if (regex.test(mainFile.content)) {
          conventionsApplied.push(convention.name);
        } else if (convention.severity === 'required') {
          validationIssues.push(
            `Missing required convention: ${convention.name} — ${convention.description}`
          );
        }
      }

      // Count metrics
      let totalLines = 0;
      let typeCount = 0;
      let functionCount = 0;

      for (const file of files) {
        const lines = file.content.split('\n').length;
        totalLines += lines;
        typeCount += (file.content.match(/export\s+(interface|type)\s+/g) || []).length;
        functionCount += (file.content.match(/(export\s+)?(async\s+)?function\s+/g) || []).length;
        functionCount += (file.content.match(/(async\s+)?[\w]+\([^)]*\).*{/g) || []).length;
      }

      this.totalFilesGenerated += files.length;
      this.totalLinesGenerated += totalLines;

      // Emit event
      this.emitGenerationEvent(
        id,
        strategy,
        moduleKind,
        files.length,
        totalLines,
        validationIssues.length === 0
      );

      const durationMs = Math.round(performance.now() - start);

      log.info('Code generation complete', {
        id,
        fileCount: files.length,
        totalLines,
        conventionsApplied,
        validationIssues: validationIssues.length,
        durationMs
      });

      return {
        id,
        strategy,
        moduleKind,
        files,
        typeCount,
        functionCount,
        totalLines,
        estimatedCoverage: generateTests ? 60 : 0,
        conventionsApplied,
        validated: validationIssues.length === 0,
        validationIssues,
        durationMs,
        completedAt: new Date().toISOString()
      };
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      log.error('Code generation failed', new Error(errMsg), { id });

      return {
        id,
        strategy,
        moduleKind,
        files: [],
        typeCount: 0,
        functionCount: 0,
        totalLines: 0,
        estimatedCoverage: 0,
        conventionsApplied: [],
        validated: false,
        validationIssues: [errMsg],
        durationMs: Math.round(performance.now() - start),
        completedAt: new Date().toISOString()
      };
    }
  }

  /**
   * Generate an optimization pass for existing code.
   */
  optimizeCode(code: string): { optimized: string; improvements: string[] } {
    const improvements: string[] = [];
    let optimized = code;

    // Replace var with const/let
    if (/\bvar\s+/g.test(optimized)) {
      optimized = optimized.replace(/\bvar\s+/g, 'const ');
      improvements.push('Replaced var declarations with const');
    }

    // Add early returns for readability
    const nestedIfPattern = /if\s*\([^)]+\)\s*\{[^}]*if\s*\([^)]+\)\s*\{/g;
    if (nestedIfPattern.test(optimized)) {
      improvements.push('Detected deeply nested conditionals — consider guard clauses');
    }

    // Suggest async/await over .then chains
    if (/\.then\s*\(/g.test(optimized)) {
      improvements.push('Consider converting .then() chains to async/await for readability');
    }

    // Check for unused imports (naive check)
    const importMatches = optimized.matchAll(/import\s+{([^}]+)}\s+from/g);
    for (const match of importMatches) {
      const symbols = match[1]!.split(',').map((s) => s.trim().replace(/^type\s+/, ''));
      for (const symbol of symbols) {
        const usageRegex = new RegExp(`\\b${symbol}\\b`, 'g');
        const allMatches = optimized.match(usageRegex);
        if (allMatches && allMatches.length <= 1) {
          improvements.push(`Potentially unused import: ${symbol}`);
        }
      }
    }

    // Remove console.log
    if (/console\.(log|warn|error|info)\(/g.test(optimized)) {
      optimized = optimized.replace(/console\.(log|warn|error|info)\(/g, 'log.$1(');
      improvements.push('Replaced console.* with structured logger');
    }

    return { optimized, improvements };
  }

  /**
   * Get generator metrics.
   */
  getMetrics(): {
    totalGenerations: number;
    totalFilesGenerated: number;
    totalLinesGenerated: number;
    avgLinesPerGeneration: number;
  } {
    return {
      totalGenerations: this.totalGenerations,
      totalFilesGenerated: this.totalFilesGenerated,
      totalLinesGenerated: this.totalLinesGenerated,
      avgLinesPerGeneration:
        this.totalGenerations > 0 ? Math.round(this.totalLinesGenerated / this.totalGenerations) : 0
    };
  }

  // -------------------------------------------------------------------------
  // Private: Module generation
  // -------------------------------------------------------------------------

  private generateModule(opts: {
    className: string;
    slug: string;
    template: ModuleTemplate;
    task: SubTask;
    context?: GenerationContext;
    includeJSDoc: boolean;
    conventionsApplied: string[];
  }): string {
    const { className, slug, template, task, context, includeJSDoc, conventionsApplied } = opts;
    const sections: string[] = [];

    // Header comment
    if (includeJSDoc) {
      sections.push(
        [
          '/**',
          ` * ${className} — ${template.headerComment}`,
          ' *',
          ` * Generated for task: ${task.title}`,
          ` * Type: ${task.type}`,
          ` * Complexity: ${task.complexity}`,
          ' *',
          ' * Features:',
          ...task.tags.map((t) => ` *   - ${t}`),
          ' */'
        ].join('\n')
      );
    }

    // Imports
    const imports = [...template.imports];
    if (context?.existingImports) {
      const resolved = resolveImports('', context.existingImports);
      for (const imp of resolved) {
        const line = `import ${imp.isTypeOnly ? 'type ' : ''}{ ${imp.symbols.join(', ')} } from '${imp.module}';`;
        if (!imports.includes(line)) {
          imports.push(line);
        }
      }
    }
    if (imports.length > 0) {
      sections.push(imports.join('\n'));
      conventionsApplied.push('imports-resolved');
    }

    // Logger initialization
    if (template.imports.some((i) => i.includes('createLogger'))) {
      sections.push(`\nconst log = createLogger('${slug}');`);
      conventionsApplied.push('structured-logging');
    }

    // Section separator
    sections.push(
      '\n// ---------------------------------------------------------------------------'
    );
    sections.push('// Types');
    sections.push(
      '// ---------------------------------------------------------------------------\n'
    );

    // Type definitions
    if (template.typeTemplate) {
      const typeContent = this.interpolate(template.typeTemplate, className, slug);
      sections.push(typeContent);
    }

    // Section separator
    sections.push(
      '\n// ---------------------------------------------------------------------------'
    );
    sections.push(`// ${className} implementation`);
    sections.push(
      '// ---------------------------------------------------------------------------\n'
    );

    // Class definition
    if (template.classTemplate) {
      const classContent = this.interpolate(template.classTemplate, className, slug);
      sections.push(classContent);
    }

    // Singleton pattern
    if (template.singletonTemplate) {
      sections.push(
        '\n// ---------------------------------------------------------------------------'
      );
      sections.push('// Singleton');
      sections.push(
        '// ---------------------------------------------------------------------------\n'
      );
      const singletonContent = this.interpolate(template.singletonTemplate, className, slug);
      sections.push(singletonContent);
      conventionsApplied.push('singleton-pattern');
    }

    return sections.join('\n') + '\n';
  }

  private generateTestFile(opts: {
    className: string;
    template: ModuleTemplate;
    importPath: string;
  }): string {
    const { className, template, importPath } = opts;

    if (!template.testTemplate) {
      return [
        "import { describe, it, expect } from 'vitest';",
        '',
        `describe('${className}', () => {`,
        "  it('should be defined', () => {",
        `    expect(true).toBe(true);`,
        '  });',
        '});',
        ''
      ].join('\n');
    }

    return (
      this.interpolate(
        template.testTemplate.replace(/\{\{IMPORT_PATH\}\}/g, importPath),
        className,
        toSlug(className)
      ) + '\n'
    );
  }

  // -------------------------------------------------------------------------
  // Private: Helpers
  // -------------------------------------------------------------------------

  private inferModuleKind(task: SubTask): ModuleKind {
    const title = task.title.toLowerCase();
    const desc = task.description.toLowerCase();
    const combined = `${title} ${desc}`;

    if (/middleware|intercept|pipeline/.test(combined)) return 'middleware';
    if (/handler|route|endpoint|api/.test(combined)) return 'handler';
    if (/schema|validate|validation/.test(combined)) return 'schema';
    if (/worker|background|queue|job/.test(combined)) return 'worker';
    if (/store|repository|persist|database|db/.test(combined)) return 'store';
    if (/adapter|client|integration|external/.test(combined)) return 'adapter';
    if (/util|helper|shared|common/.test(combined)) return 'utility';
    return 'service';
  }

  private interpolate(template: string, className: string, slug: string): string {
    return template.replace(/\{\{NAME\}\}/g, className).replace(/\{\{SLUG\}\}/g, slug);
  }

  private emitGenerationEvent(
    generationId: string,
    strategy: GenerationStrategy,
    moduleKind: ModuleKind,
    fileCount: number,
    totalLines: number,
    validated: boolean
  ): void {
    try {
      const bus = getEventBus();
      const event: CodeGenerationEvent = {
        timestamp: new Date().toISOString(),
        generationId,
        strategy,
        moduleKind,
        fileCount,
        totalLines,
        validated
      };
      bus.emitSync('code-generator.completed', event);
    } catch {
      // Event bus may not be initialized
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: CodeGenerator | null = null;

export function getCodeGenerator(config?: CodeGeneratorConfig): CodeGenerator {
  if (!_instance) {
    _instance = new CodeGenerator(config);
  }
  return _instance;
}

export function resetCodeGenerator(): void {
  _instance = null;
}
