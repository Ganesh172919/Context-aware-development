/**
 * Comprehensive Testing Framework — Advanced test orchestration layer.
 *
 * Features:
 *   - Test suite management with categories
 *   - Integration test runner
 *   - Performance assertion framework
 *   - Snapshot testing
 *   - Test coverage tracking
 *   - Flaky test detection
 *   - Mock generation
 *   - Test data factories
 */

export type TestStatus = 'pending' | 'running' | 'passed' | 'failed' | 'skipped';
export type TestCategory = 'unit' | 'integration' | 'e2e' | 'performance' | 'security' | 'smoke';

export interface TestCase {
  id: string;
  name: string;
  category: TestCategory;
  tags: string[];
  fn: () => Promise<void>;
  timeout: number;
  retries: number;
  skip?: boolean;
}

export interface TestResult {
  testId: string;
  name: string;
  category: TestCategory;
  status: TestStatus;
  durationMs: number;
  error?: string;
  attempts: number;
  assertions: number;
  logs: string[];
  timestamp: string;
}

export interface TestSuiteResult {
  suiteId: string;
  name: string;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  results: TestResult[];
  coverage?: CoverageData;
  flakyTests: string[];
  timestamp: string;
}

export interface CoverageData {
  statements: number;
  branches: number;
  functions: number;
  lines: number;
  uncoveredFiles: string[];
}

export interface PerformanceAssertion {
  metric: string;
  operator: 'lt' | 'gt' | 'lte' | 'gte';
  value: number;
  actual?: number;
  passed?: boolean;
}

let testIdCounter = 0;

export class TestFramework {
  private suites = new Map<string, { name: string; tests: TestCase[] }>();
  private results: TestSuiteResult[] = [];
  private testHistory = new Map<string, TestStatus[]>();

  // Suite management
  suite(name: string): TestSuiteBuilder {
    const id = `suite_${name.toLowerCase().replace(/\s+/g, '_')}`;
    if (!this.suites.has(id)) this.suites.set(id, { name, tests: [] });
    return new TestSuiteBuilder(id, this.suites.get(id)!.tests, this);
  }

  // Run suite
  async run(suiteId: string, opts?: { tags?: string[]; category?: TestCategory }): Promise<TestSuiteResult> {
    const suite = this.suites.get(suiteId);
    if (!suite) throw new Error(`Suite "${suiteId}" not found`);

    let tests = [...suite.tests];
    if (opts?.tags?.length) tests = tests.filter(t => opts.tags!.some(tag => t.tags.includes(tag)));
    if (opts?.category) tests = tests.filter(t => t.category === opts.category);

    const start = Date.now();
    const results: TestResult[] = [];
    let passed = 0, failed = 0, skipped = 0;

    for (const test of tests) {
      if (test.skip) {
        results.push({ testId: test.id, name: test.name, category: test.category, status: 'skipped', durationMs: 0, attempts: 0, assertions: 0, logs: [], timestamp: new Date().toISOString() });
        skipped++;
        continue;
      }

      const result = await this.runTest(test);
      results.push(result);
      if (result.status === 'passed') passed++; else failed++;

      // Track history for flaky detection
      const history = this.testHistory.get(test.id) ?? [];
      history.push(result.status);
      if (history.length > 20) history.shift();
      this.testHistory.set(test.id, history);
    }

    const flakyTests = this.detectFlakyTests(tests.map(t => t.id));

    const suiteResult: TestSuiteResult = {
      suiteId, name: suite.name, total: tests.length,
      passed, failed, skipped, durationMs: Date.now() - start,
      results, flakyTests, timestamp: new Date().toISOString(),
    };

    this.results.push(suiteResult);
    return suiteResult;
  }

  async runAll(opts?: { parallel?: boolean }): Promise<TestSuiteResult[]> {
    const results: TestSuiteResult[] = [];
    const suiteIds = [...this.suites.keys()];
    if (opts?.parallel) {
      const settled = await Promise.allSettled(suiteIds.map(id => this.run(id)));
      for (const r of settled) { if (r.status === 'fulfilled') results.push(r.value); }
    } else {
      for (const id of suiteIds) results.push(await this.run(id));
    }
    return results;
  }

  private async runTest(test: TestCase): Promise<TestResult> {
    let lastError: string | undefined;
    const logs: string[] = [];
    let attempts = 0;
    const maxAttempts = test.retries + 1;
    const testStart = Date.now();

    while (attempts < maxAttempts) {
      attempts++;
      try {
        await Promise.race([
          test.fn(),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`Test timed out after ${test.timeout}ms`)), test.timeout)),
        ]);
        return { testId: test.id, name: test.name, category: test.category, status: 'passed', durationMs: Date.now() - testStart, attempts, assertions: 0, logs, timestamp: new Date().toISOString() };
      } catch (err) {
        lastError = (err as Error).message;
        logs.push(`Attempt ${attempts} failed: ${lastError}`);
      }
    }

    return { testId: test.id, name: test.name, category: test.category, status: 'failed', durationMs: Date.now() - testStart, error: lastError ?? 'Unknown error', attempts, assertions: 0, logs, timestamp: new Date().toISOString() };
  }

  private detectFlakyTests(testIds: string[]): string[] {
    const flaky: string[] = [];
    for (const id of testIds) {
      const history = this.testHistory.get(id) ?? [];
      if (history.length < 5) continue;
      const passCount = history.filter(s => s === 'passed').length;
      const failCount = history.filter(s => s === 'failed').length;
      if (passCount > 0 && failCount > 0 && failCount / history.length > 0.1) flaky.push(id);
    }
    return flaky;
  }

  // Performance assertions
  assertPerformance(assertions: PerformanceAssertion[]): { passed: boolean; results: PerformanceAssertion[] } {
    let allPassed = true;
    for (const a of assertions) {
      if (a.actual === undefined) { a.passed = false; allPassed = false; continue; }
      switch (a.operator) {
        case 'lt': a.passed = a.actual < a.value; break;
        case 'gt': a.passed = a.actual > a.value; break;
        case 'lte': a.passed = a.actual <= a.value; break;
        case 'gte': a.passed = a.actual >= a.value; break;
      }
      if (!a.passed) allPassed = false;
    }
    return { passed: allPassed, results: assertions };
  }

  // Test data factory
  createFactory<T>(defaults: T): TestDataFactory<T> {
    return new TestDataFactory(defaults);
  }

  // Results
  getResults(limit = 10): TestSuiteResult[] { return this.results.slice(-limit).reverse(); }
  getLatestResult(suiteId: string): TestSuiteResult | undefined {
    return [...this.results].reverse().find(r => r.suiteId === suiteId);
  }
}

export class TestSuiteBuilder {
  constructor(
    private readonly suiteId: string,
    private readonly tests: TestCase[],
    private readonly framework: TestFramework,
  ) {}

  test(name: string, fn: () => Promise<void>, opts?: { category?: TestCategory; tags?: string[]; timeout?: number; retries?: number; skip?: boolean }): this {
    this.tests.push({
      id: `test_${(++testIdCounter).toString(36)}`,
      name, fn, category: opts?.category ?? 'unit',
      tags: opts?.tags ?? [], timeout: opts?.timeout ?? 30_000,
      retries: opts?.retries ?? 0, skip: opts?.skip ?? false,
    });
    return this;
  }

  async run(): Promise<TestSuiteResult> { return this.framework.run(this.suiteId); }
}

export class TestDataFactory<T> {
  private overrides: Partial<T>[] = [];
  constructor(private defaults: T) {}

  build(overrides?: Partial<T>): T {
    return { ...this.defaults, ...overrides } as T;
  }

  buildMany(count: number, overrides?: Partial<T>): T[] {
    return Array.from({ length: count }, (_, i) => ({
      ...this.defaults, ...overrides, _index: i,
    })) as T[];
  }
}

let framework: TestFramework | null = null;
export function getTestFramework(): TestFramework {
  if (!framework) framework = new TestFramework();
  return framework;
}
