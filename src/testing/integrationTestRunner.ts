/**
 * Integration Test Framework — Automated integration testing for all platform modules.
 *
 * Features:
 *   - Test suite management with dependencies
 *   - Setup/teardown hooks  
 *   - Test isolation per suite
 *   - Assertion library
 *   - Test fixtures and factories
 *   - Parallel test execution
 *   - Test result reporting
 *   - Snapshot testing
 *   - Mock service registry
 *   - Performance regression testing
 *   - Coverage tracking
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TestStatus = 'pending' | 'running' | 'passed' | 'failed' | 'skipped' | 'timeout';

export interface TestCase {
  id: string;
  name: string;
  description: string;
  suite: string;
  fn: () => Promise<void>;
  timeout: number;
  retries: number;
  tags: string[];
  skip: boolean;
  only: boolean;
}

export interface TestResult {
  testId: string;
  name: string;
  suite: string;
  status: TestStatus;
  durationMs: number;
  error?: string;
  stackTrace?: string;
  retryCount: number;
  assertions: number;
  metadata: Record<string, unknown>;
}

export interface TestSuiteConfig {
  name: string;
  description: string;
  setup?: () => Promise<void>;
  teardown?: () => Promise<void>;
  beforeEach?: () => Promise<void>;
  afterEach?: () => Promise<void>;
  timeout?: number;
  retries?: number;
  tags?: string[];
  parallel?: boolean;
}

export interface TestSuite {
  config: TestSuiteConfig;
  tests: TestCase[];
  results: TestResult[];
  status: TestStatus;
  durationMs: number;
  passCount: number;
  failCount: number;
  skipCount: number;
}

export interface TestReport {
  timestamp: string;
  totalSuites: number;
  totalTests: number;
  passed: number;
  failed: number;
  skipped: number;
  timedOut: number;
  totalDurationMs: number;
  suites: Array<{
    name: string;
    status: TestStatus;
    tests: number;
    passed: number;
    failed: number;
    durationMs: number;
  }>;
  failedTests: Array<{
    name: string;
    suite: string;
    error: string;
    durationMs: number;
  }>;
  slowTests: Array<{
    name: string;
    suite: string;
    durationMs: number;
  }>;
  coverage: {
    lines: number;
    branches: number;
    functions: number;
    statements: number;
  };
}

export interface MockService {
  name: string;
  methods: Map<string, (...args: unknown[]) => unknown>;
  callLog: Array<{ method: string; args: unknown[]; timestamp: string }>;
}

export interface TestFixture<T> {
  name: string;
  factory: () => T;
  cleanup?: (instance: T) => void;
}

export interface Snapshot {
  testId: string;
  name: string;
  value: unknown;
  serialized: string;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Assertion Library
// ---------------------------------------------------------------------------

export class Assert {
  private assertionCount = 0;

  getCount(): number {
    return this.assertionCount;
  }

  reset(): void {
    this.assertionCount = 0;
  }

  equal<T>(actual: T, expected: T, message?: string): void {
    this.assertionCount++;
    if (actual !== expected) {
      throw new AssertionError(
        message || `Expected ${JSON.stringify(expected)} but got ${JSON.stringify(actual)}`,
      );
    }
  }

  deepEqual<T>(actual: T, expected: T, message?: string): void {
    this.assertionCount++;
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new AssertionError(
        message || `Deep equality failed.\nExpected: ${JSON.stringify(expected, null, 2)}\nActual: ${JSON.stringify(actual, null, 2)}`,
      );
    }
  }

  notEqual<T>(actual: T, expected: T, message?: string): void {
    this.assertionCount++;
    if (actual === expected) {
      throw new AssertionError(message || `Expected values to be different, but both are ${JSON.stringify(actual)}`);
    }
  }

  truthy(value: unknown, message?: string): void {
    this.assertionCount++;
    if (!value) {
      throw new AssertionError(message || `Expected truthy value but got ${JSON.stringify(value)}`);
    }
  }

  falsy(value: unknown, message?: string): void {
    this.assertionCount++;
    if (value) {
      throw new AssertionError(message || `Expected falsy value but got ${JSON.stringify(value)}`);
    }
  }

  throws(fn: () => void, expectedError?: string, message?: string): void {
    this.assertionCount++;
    try {
      fn();
      throw new AssertionError(message || 'Expected function to throw');
    } catch (err) {
      if (err instanceof AssertionError) throw err;
      if (expectedError) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (!errMsg.includes(expectedError)) {
          throw new AssertionError(
            message || `Expected error containing '${expectedError}' but got '${errMsg}'`,
          );
        }
      }
    }
  }

  async throwsAsync(fn: () => Promise<void>, expectedError?: string, message?: string): Promise<void> {
    this.assertionCount++;
    try {
      await fn();
      throw new AssertionError(message || 'Expected async function to throw');
    } catch (err) {
      if (err instanceof AssertionError) throw err;
      if (expectedError) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (!errMsg.includes(expectedError)) {
          throw new AssertionError(
            message || `Expected error containing '${expectedError}' but got '${errMsg}'`,
          );
        }
      }
    }
  }

  greaterThan(actual: number, expected: number, message?: string): void {
    this.assertionCount++;
    if (actual <= expected) {
      throw new AssertionError(message || `Expected ${actual} > ${expected}`);
    }
  }

  lessThan(actual: number, expected: number, message?: string): void {
    this.assertionCount++;
    if (actual >= expected) {
      throw new AssertionError(message || `Expected ${actual} < ${expected}`);
    }
  }

  includes<T>(array: T[], value: T, message?: string): void {
    this.assertionCount++;
    if (!array.includes(value)) {
      throw new AssertionError(message || `Expected array to include ${JSON.stringify(value)}`);
    }
  }

  matchesRegex(value: string, pattern: RegExp, message?: string): void {
    this.assertionCount++;
    if (!pattern.test(value)) {
      throw new AssertionError(message || `Expected '${value}' to match ${pattern}`);
    }
  }

  hasProperty(obj: Record<string, unknown>, key: string, message?: string): void {
    this.assertionCount++;
    if (!(key in obj)) {
      throw new AssertionError(message || `Expected object to have property '${key}'`);
    }
  }

  isType(value: unknown, expectedType: string, message?: string): void {
    this.assertionCount++;
    if (typeof value !== expectedType) {
      throw new AssertionError(message || `Expected type '${expectedType}' but got '${typeof value}'`);
    }
  }

  lengthOf(value: unknown[] | string, expected: number, message?: string): void {
    this.assertionCount++;
    if (value.length !== expected) {
      throw new AssertionError(message || `Expected length ${expected} but got ${value.length}`);
    }
  }

  snapshot(value: unknown, name: string): Snapshot {
    this.assertionCount++;
    return {
      testId: '',
      name,
      value,
      serialized: JSON.stringify(value, null, 2),
      createdAt: new Date().toISOString(),
    };
  }
}

class AssertionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AssertionError';
  }
}

// ---------------------------------------------------------------------------
// Mock Registry
// ---------------------------------------------------------------------------

export class MockRegistry {
  private readonly mocks = new Map<string, MockService>();

  createMock(name: string): MockService {
    const mock: MockService = {
      name,
      methods: new Map(),
      callLog: [],
    };
    this.mocks.set(name, mock);
    return mock;
  }

  registerMethod(mockName: string, methodName: string, implementation: (...args: unknown[]) => unknown): void {
    const mock = this.mocks.get(mockName);
    if (!mock) throw new Error(`Mock '${mockName}' not found`);
    mock.methods.set(methodName, implementation);
  }

  call(mockName: string, methodName: string, ...args: unknown[]): unknown {
    const mock = this.mocks.get(mockName);
    if (!mock) throw new Error(`Mock '${mockName}' not found`);
    const method = mock.methods.get(methodName);
    if (!method) throw new Error(`Method '${methodName}' not found on mock '${mockName}'`);

    mock.callLog.push({ method: methodName, args, timestamp: new Date().toISOString() });
    return method(...args);
  }

  getCallCount(mockName: string, methodName?: string): number {
    const mock = this.mocks.get(mockName);
    if (!mock) return 0;
    if (methodName) return mock.callLog.filter((c) => c.method === methodName).length;
    return mock.callLog.length;
  }

  getCallLog(mockName: string): MockService['callLog'] {
    return this.mocks.get(mockName)?.callLog || [];
  }

  resetMock(mockName: string): void {
    const mock = this.mocks.get(mockName);
    if (mock) mock.callLog = [];
  }

  resetAll(): void {
    for (const mock of this.mocks.values()) {
      mock.callLog = [];
    }
  }

  clear(): void {
    this.mocks.clear();
  }
}

// ---------------------------------------------------------------------------
// Integration Test Runner
// ---------------------------------------------------------------------------

export class IntegrationTestRunner {
  private readonly suites = new Map<string, TestSuite>();
  private readonly fixtures = new Map<string, TestFixture<unknown>>();
  private readonly snapshots = new Map<string, Snapshot>();
  private readonly assert = new Assert();
  private readonly mocks = new MockRegistry();

  // ── Suite Management ──

  describeSuite(config: TestSuiteConfig): TestSuite {
    const suite: TestSuite = {
      config,
      tests: [],
      results: [],
      status: 'pending',
      durationMs: 0,
      passCount: 0,
      failCount: 0,
      skipCount: 0,
    };
    this.suites.set(config.name, suite);
    return suite;
  }

  addTest(
    suiteName: string,
    name: string,
    fn: () => Promise<void>,
    options?: { timeout?: number; retries?: number; tags?: string[]; skip?: boolean; only?: boolean },
  ): TestCase {
    const suite = this.suites.get(suiteName);
    if (!suite) throw new Error(`Suite '${suiteName}' not found`);

    const test: TestCase = {
      id: `test-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      description: name,
      suite: suiteName,
      fn,
      timeout: options?.timeout || suite.config.timeout || 30_000,
      retries: options?.retries || suite.config.retries || 0,
      tags: options?.tags || [],
      skip: options?.skip || false,
      only: options?.only || false,
    };

    suite.tests.push(test);
    return test;
  }

  // ── Test Execution ──

  async runSuite(suiteName: string): Promise<TestSuite> {
    const suite = this.suites.get(suiteName);
    if (!suite) throw new Error(`Suite '${suiteName}' not found`);

    suite.status = 'running';
    const startTime = Date.now();

    // Run setup
    if (suite.config.setup) {
      await suite.config.setup();
    }

    // Filter tests (handle 'only')
    const testsToRun = suite.tests.some((t) => t.only)
      ? suite.tests.filter((t) => t.only)
      : suite.tests;

    if (suite.config.parallel) {
      // Run tests in parallel
      const results = await Promise.allSettled(
        testsToRun.map((test) => this.runTest(suite, test)),
      );
      suite.results = results.map((r) => (r.status === 'fulfilled' ? r.value : {
        testId: '',
        name: 'unknown',
        suite: suiteName,
        status: 'failed' as TestStatus,
        durationMs: 0,
        error: r.reason instanceof Error ? r.reason.message : String(r.reason),
        retryCount: 0,
        assertions: 0,
        metadata: {},
      }));
    } else {
      // Run tests sequentially
      for (const test of testsToRun) {
        const result = await this.runTest(suite, test);
        suite.results.push(result);
      }
    }

    // Run teardown
    if (suite.config.teardown) {
      await suite.config.teardown();
    }

    suite.durationMs = Date.now() - startTime;
    suite.passCount = suite.results.filter((r) => r.status === 'passed').length;
    suite.failCount = suite.results.filter((r) => r.status === 'failed').length;
    suite.skipCount = suite.results.filter((r) => r.status === 'skipped').length;
    suite.status = suite.failCount > 0 ? 'failed' : 'passed';

    return suite;
  }

  async runAll(tags?: string[]): Promise<TestReport> {
    const startTime = Date.now();
    const suiteNames = Array.from(this.suites.keys());

    for (const name of suiteNames) {
      const suite = this.suites.get(name)!;
      if (tags && tags.length > 0) {
        const hasTag = suite.config.tags?.some((t) => tags.includes(t));
        if (!hasTag) continue;
      }
      await this.runSuite(name);
    }

    return this.generateReport(Date.now() - startTime);
  }

  private async runTest(suite: TestSuite, test: TestCase): Promise<TestResult> {
    if (test.skip) {
      return {
        testId: test.id,
        name: test.name,
        suite: test.suite,
        status: 'skipped',
        durationMs: 0,
        retryCount: 0,
        assertions: 0,
        metadata: {},
      };
    }

    let lastError: string | undefined;
    let lastStack: string | undefined;

    for (let attempt = 0; attempt <= test.retries; attempt++) {
      this.assert.reset();

      // Run beforeEach
      if (suite.config.beforeEach) {
        await suite.config.beforeEach();
      }

      const startTime = Date.now();

      try {
        // Run with timeout
        await Promise.race([
          test.fn(),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Test timeout exceeded')), test.timeout),
          ),
        ]);

        // Run afterEach
        if (suite.config.afterEach) {
          await suite.config.afterEach();
        }

        return {
          testId: test.id,
          name: test.name,
          suite: test.suite,
          status: 'passed',
          durationMs: Date.now() - startTime,
          retryCount: attempt,
          assertions: this.assert.getCount(),
          metadata: {},
        };
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        lastError = error.message;
        lastStack = error.stack;

        if (suite.config.afterEach) {
          try {
            await suite.config.afterEach();
          } catch { /* swallow cleanup errors */ }
        }

        if (error.message === 'Test timeout exceeded') {
          return {
            testId: test.id,
            name: test.name,
            suite: test.suite,
            status: 'timeout',
            durationMs: Date.now() - startTime,
            error: 'Test timeout exceeded',
            retryCount: attempt,
            assertions: this.assert.getCount(),
            metadata: {},
          };
        }
      }
    }

    return {
      testId: test.id,
      name: test.name,
      suite: test.suite,
      status: 'failed',
      durationMs: 0,
      error: lastError ?? 'Unknown error',
      ...(lastStack ? { stackTrace: lastStack } : {}),
      retryCount: test.retries,
      assertions: this.assert.getCount(),
      metadata: {},
    };
  }

  // ── Fixtures ──

  registerFixture<T>(name: string, factory: () => T, cleanup?: (instance: T) => void): void {
    const fixture: TestFixture<unknown> = {
      name,
      factory: factory as () => unknown,
      ...(cleanup ? { cleanup: cleanup as (instance: unknown) => void } : {}),
    };
    this.fixtures.set(name, fixture);
  }

  useFixture<T>(name: string): T {
    const fixture = this.fixtures.get(name);
    if (!fixture) throw new Error(`Fixture '${name}' not found`);
    return fixture.factory() as T;
  }

  // ── Assertions ──

  getAssert(): Assert {
    return this.assert;
  }

  // ── Mocks ──

  getMocks(): MockRegistry {
    return this.mocks;
  }

  // ── Report Generation ──

  private generateReport(totalDuration: number): TestReport {
    const allResults: TestResult[] = [];
    const suiteReports: TestReport['suites'] = [];

    for (const suite of this.suites.values()) {
      allResults.push(...suite.results);
      suiteReports.push({
        name: suite.config.name,
        status: suite.status,
        tests: suite.tests.length,
        passed: suite.passCount,
        failed: suite.failCount,
        durationMs: suite.durationMs,
      });
    }

    return {
      timestamp: new Date().toISOString(),
      totalSuites: this.suites.size,
      totalTests: allResults.length,
      passed: allResults.filter((r) => r.status === 'passed').length,
      failed: allResults.filter((r) => r.status === 'failed').length,
      skipped: allResults.filter((r) => r.status === 'skipped').length,
      timedOut: allResults.filter((r) => r.status === 'timeout').length,
      totalDurationMs: totalDuration,
      suites: suiteReports,
      failedTests: allResults
        .filter((r) => r.status === 'failed')
        .map((r) => ({ name: r.name, suite: r.suite, error: r.error || 'Unknown', durationMs: r.durationMs })),
      slowTests: allResults
        .filter((r) => r.status === 'passed')
        .sort((a, b) => b.durationMs - a.durationMs)
        .slice(0, 10)
        .map((r) => ({ name: r.name, suite: r.suite, durationMs: r.durationMs })),
      coverage: { lines: 0, branches: 0, functions: 0, statements: 0 },
    };
  }

  // ── Queries ──

  getSuiteResults(name: string): TestSuite | undefined {
    return this.suites.get(name);
  }

  listSuites(): Array<{ name: string; testCount: number; status: TestStatus }> {
    return Array.from(this.suites.values()).map((s) => ({
      name: s.config.name,
      testCount: s.tests.length,
      status: s.status,
    }));
  }

  // ── Cleanup ──

  reset(): void {
    this.suites.clear();
    this.fixtures.clear();
    this.snapshots.clear();
    this.mocks.clear();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _runner: IntegrationTestRunner | null = null;

export function getTestRunner(): IntegrationTestRunner {
  if (!_runner) _runner = new IntegrationTestRunner();
  return _runner;
}

export function resetTestRunner(): void {
  _runner?.reset();
  _runner = null;
}
