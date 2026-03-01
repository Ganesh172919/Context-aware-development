/**
 * Integration Test Runner — Cross-module integration test framework.
 *
 * Provides a structured way to test interactions between multiple
 * platform modules (billing + auth + agent + gateway) without
 * spinning up external services.
 *
 * Usage:
 *   const runner = new IntegrationTestRunner();
 *   runner.addSuite('billing-auth', billingAuthTests);
 *   const results = await runner.runAll();
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('integration-runner');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface IntegrationTest {
  name: string;
  description?: string | undefined;
  tags?: string[] | undefined;
  timeout?: number | undefined;
  setup?: (() => Promise<void>) | undefined;
  teardown?: (() => Promise<void>) | undefined;
  run: (ctx: TestContext) => Promise<void>;
}

export interface TestSuite {
  name: string;
  description?: string | undefined;
  tests: IntegrationTest[];
  suiteSetup?: (() => Promise<void>) | undefined;
  suiteTeardown?: (() => Promise<void>) | undefined;
}

export interface TestContext {
  suiteName: string;
  testName: string;
  /** Assert a value is truthy, throw with message if not. */
  assert: (condition: boolean, message: string) => void;
  /** Assert two values are deeply equal. */
  assertEqual: <T>(actual: T, expected: T, message?: string) => void;
  /** Assert a function throws an error. */
  assertThrows: (fn: () => unknown, messageSubstring?: string) => void;
  /** Assert an async function throws an error. */
  assertThrowsAsync: (fn: () => Promise<unknown>, messageSubstring?: string) => Promise<void>;
  /** Log info within the test. */
  log: (message: string, data?: Record<string, unknown>) => void;
}

export interface TestResult {
  suiteName: string;
  testName: string;
  status: 'passed' | 'failed' | 'skipped' | 'timeout';
  durationMs: number;
  error?: string;
  logs: string[];
}

export interface SuiteResult {
  name: string;
  passed: number;
  failed: number;
  skipped: number;
  durationMs: number;
  tests: TestResult[];
}

export interface RunResult {
  totalPassed: number;
  totalFailed: number;
  totalSkipped: number;
  totalDurationMs: number;
  suites: SuiteResult[];
  success: boolean;
}

// ---------------------------------------------------------------------------
// Integration Test Runner
// ---------------------------------------------------------------------------

export class IntegrationTestRunner {
  private suites: TestSuite[] = [];

  /**
   * Add a test suite.
   */
  addSuite(suite: TestSuite): void {
    this.suites.push(suite);
    log.info('Test suite added', { name: suite.name, testCount: suite.tests.length });
  }

  /**
   * Create a test suite builder for fluent API.
   */
  suite(name: string, description?: string): TestSuiteBuilder {
    return new TestSuiteBuilder(this, name, description);
  }

  /**
   * Run all registered test suites.
   */
  async runAll(options?: { filter?: string; tags?: string[] }): Promise<RunResult> {
    const startMs = Date.now();
    const suiteResults: SuiteResult[] = [];

    log.info('Starting integration test run', {
      suiteCount: this.suites.length,
      totalTests: this.suites.reduce((sum, s) => sum + s.tests.length, 0),
    });

    for (const suite of this.suites) {
      const result = await this.runSuite(suite, options);
      suiteResults.push(result);
    }

    const totalPassed = suiteResults.reduce((sum, s) => sum + s.passed, 0);
    const totalFailed = suiteResults.reduce((sum, s) => sum + s.failed, 0);
    const totalSkipped = suiteResults.reduce((sum, s) => sum + s.skipped, 0);

    const result: RunResult = {
      totalPassed,
      totalFailed,
      totalSkipped,
      totalDurationMs: Date.now() - startMs,
      suites: suiteResults,
      success: totalFailed === 0,
    };

    log.info('Integration test run complete', {
      passed: totalPassed,
      failed: totalFailed,
      skipped: totalSkipped,
      durationMs: result.totalDurationMs,
    });

    return result;
  }

  /**
   * Run a single suite.
   */
  async runSuite(suite: TestSuite, options?: { filter?: string; tags?: string[] }): Promise<SuiteResult> {
    const suiteStart = Date.now();
    const testResults: TestResult[] = [];
    let passed = 0;
    let failed = 0;
    let skipped = 0;

    // Suite-level setup
    if (suite.suiteSetup) {
      try {
        await suite.suiteSetup();
      } catch (err) {
        log.error('Suite setup failed', { suite: suite.name, error: String(err) });
        return {
          name: suite.name,
          passed: 0,
          failed: suite.tests.length,
          skipped: 0,
          durationMs: Date.now() - suiteStart,
          tests: suite.tests.map(t => ({
            suiteName: suite.name,
            testName: t.name,
            status: 'failed' as const,
            durationMs: 0,
            error: `Suite setup failed: ${err instanceof Error ? err.message : String(err)}`,
            logs: [],
          })),
        };
      }
    }

    for (const test of suite.tests) {
      // Filter by name or tags
      if (options?.filter && !test.name.includes(options.filter)) {
        skipped++;
        testResults.push({
          suiteName: suite.name,
          testName: test.name,
          status: 'skipped',
          durationMs: 0,
          logs: [],
        });
        continue;
      }

      if (options?.tags?.length && !options.tags.some(t => test.tags?.includes(t))) {
        skipped++;
        testResults.push({
          suiteName: suite.name,
          testName: test.name,
          status: 'skipped',
          durationMs: 0,
          logs: [],
        });
        continue;
      }

      const result = await this.runTest(suite.name, test);
      testResults.push(result);

      if (result.status === 'passed') passed++;
      else if (result.status === 'failed' || result.status === 'timeout') failed++;
      else skipped++;
    }

    // Suite-level teardown
    if (suite.suiteTeardown) {
      try {
        await suite.suiteTeardown();
      } catch (err) {
        log.error('Suite teardown failed', { suite: suite.name, error: String(err) });
      }
    }

    return {
      name: suite.name,
      passed,
      failed,
      skipped,
      durationMs: Date.now() - suiteStart,
      tests: testResults,
    };
  }

  // -----------------------------------------------------------------------
  // Internal
  // -----------------------------------------------------------------------

  private async runTest(suiteName: string, test: IntegrationTest): Promise<TestResult> {
    const testLogs: string[] = [];
    const timeout = test.timeout ?? 30_000;
    const startMs = Date.now();

    const ctx: TestContext = {
      suiteName,
      testName: test.name,
      assert: (condition, message) => {
        if (!condition) throw new Error(`Assertion failed: ${message}`);
      },
      assertEqual: (actual, expected, message) => {
        const actualStr = JSON.stringify(actual);
        const expectedStr = JSON.stringify(expected);
        if (actualStr !== expectedStr) {
          throw new Error(
            `${message ?? 'Values not equal'}: expected ${expectedStr}, got ${actualStr}`,
          );
        }
      },
      assertThrows: (fn, messageSubstring) => {
        try {
          fn();
          throw new Error('Expected function to throw');
        } catch (err) {
          if (err instanceof Error && err.message === 'Expected function to throw') throw err;
          if (messageSubstring && err instanceof Error && !err.message.includes(messageSubstring)) {
            throw new Error(`Expected error message to contain "${messageSubstring}", got: "${err.message}"`);
          }
        }
      },
      assertThrowsAsync: async (fn, messageSubstring) => {
        try {
          await fn();
          throw new Error('Expected async function to throw');
        } catch (err) {
          if (err instanceof Error && err.message === 'Expected async function to throw') throw err;
          if (messageSubstring && err instanceof Error && !err.message.includes(messageSubstring)) {
            throw new Error(`Expected error message to contain "${messageSubstring}", got: "${err.message}"`);
          }
        }
      },
      log: (message, data) => {
        const entry = data ? `${message} ${JSON.stringify(data)}` : message;
        testLogs.push(entry);
      },
    };

    try {
      // Test-level setup
      if (test.setup) await test.setup();

      // Run with timeout
      await Promise.race([
        test.run(ctx),
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error('Test timeout')), timeout),
        ),
      ]);

      // Test-level teardown
      if (test.teardown) await test.teardown();

      return {
        suiteName,
        testName: test.name,
        status: 'passed',
        durationMs: Date.now() - startMs,
        logs: testLogs,
      };
    } catch (err) {
      // Ensure teardown runs even on failure
      if (test.teardown) {
        try { await test.teardown(); } catch {}
      }

      const isTimeout = err instanceof Error && err.message === 'Test timeout';
      return {
        suiteName,
        testName: test.name,
        status: isTimeout ? 'timeout' : 'failed',
        durationMs: Date.now() - startMs,
        error: err instanceof Error ? err.message : String(err),
        logs: testLogs,
      };
    }
  }
}

// ---------------------------------------------------------------------------
// Fluent builder
// ---------------------------------------------------------------------------

export class TestSuiteBuilder {
  private _suite: TestSuite;
  private runner: IntegrationTestRunner;

  constructor(runner: IntegrationTestRunner, name: string, description?: string) {
    this.runner = runner;
    this._suite = { name, description, tests: [] };
  }

  setup(fn: () => Promise<void>): this {
    this._suite.suiteSetup = fn;
    return this;
  }

  teardown(fn: () => Promise<void>): this {
    this._suite.suiteTeardown = fn;
    return this;
  }

  test(name: string, run: (ctx: TestContext) => Promise<void>, options?: {
    description?: string;
    tags?: string[];
    timeout?: number;
    setup?: () => Promise<void>;
    teardown?: () => Promise<void>;
  }): this {
    this._suite.tests.push({
      name,
      run,
      description: options?.description,
      tags: options?.tags,
      timeout: options?.timeout,
      setup: options?.setup,
      teardown: options?.teardown,
    });
    return this;
  }

  build(): TestSuite {
    this.runner.addSuite(this._suite);
    return this._suite;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: IntegrationTestRunner | null = null;

export function getIntegrationTestRunner(): IntegrationTestRunner {
  if (!_instance) {
    _instance = new IntegrationTestRunner();
  }
  return _instance;
}

export function resetIntegrationTestRunner(): void {
  _instance = null;
}
