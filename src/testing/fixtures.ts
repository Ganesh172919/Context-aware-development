/**
 * Test Fixture Factory
 *
 * Generates consistent test data for unit and integration tests:
 *  - Users with various subscription tiers
 *  - Context units with different types
 *  - API keys with scoped permissions
 *  - Agent runs with sample data
 *  - Plugin manifests
 *
 * Provides both deterministic (seeded) and random fixture generation.
 */
import type { SubscriptionTier } from '../core/config/configSchema.js';
import type { Role } from '../auth/rbac.js';
import type { ApiKeyScope } from '../auth/rbac.js';
import type { PluginManifest } from '../plugins/pluginManifest.js';

// ---------------------------------------------------------------------------
// User fixtures
// ---------------------------------------------------------------------------

export interface TestUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  tier: SubscriptionTier;
  teamId?: string;
}

let _userCounter = 0;

export function createTestUser(overrides?: Partial<TestUser>): TestUser {
  const n = ++_userCounter;
  return {
    id: `user_test_${n}`,
    email: `user${n}@test.local`,
    name: `Test User ${n}`,
    role: 'member',
    tier: 'free',
    ...overrides,
  };
}

export function createTestAdmin(overrides?: Partial<TestUser>): TestUser {
  return createTestUser({ role: 'admin', tier: 'team', ...overrides });
}

export function createTestOwner(overrides?: Partial<TestUser>): TestUser {
  return createTestUser({ role: 'owner', tier: 'enterprise', ...overrides });
}

export function createTestViewer(overrides?: Partial<TestUser>): TestUser {
  return createTestUser({ role: 'viewer', tier: 'free', ...overrides });
}

// ---------------------------------------------------------------------------
// Context unit fixtures
// ---------------------------------------------------------------------------

export interface TestContextUnit {
  id: string;
  name: string;
  type: string;
  content: string;
  tags: string[];
  createdAt: string;
}

let _contextCounter = 0;

export function createTestContextUnit(overrides?: Partial<TestContextUnit>): TestContextUnit {
  const n = ++_contextCounter;
  return {
    id: `ctx_test_${n}`,
    name: `test-context-${n}`,
    type: 'document',
    content: `This is test context unit #${n}`,
    tags: ['test', `tag-${n}`],
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// API key fixtures
// ---------------------------------------------------------------------------

export interface TestApiKey {
  id: string;
  userId: string;
  name: string;
  scope: ApiKeyScope;
  plainKey: string;
}

let _keyCounter = 0;

export function createTestApiKey(overrides?: Partial<TestApiKey>): TestApiKey {
  const n = ++_keyCounter;
  return {
    id: `key_test_${n}`,
    userId: `user_test_${n}`,
    name: `Test Key ${n}`,
    scope: 'read',
    plainKey: `cad_read_test${n}${'x'.repeat(20)}`,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Agent run fixtures
// ---------------------------------------------------------------------------

export interface TestAgentRun {
  id: string;
  userId: string;
  projectId: string;
  requirement: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  model: string;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  createdAt: string;
}

let _runCounter = 0;

export function createTestAgentRun(overrides?: Partial<TestAgentRun>): TestAgentRun {
  const n = ++_runCounter;
  return {
    id: `run_test_${n}`,
    userId: `user_test_1`,
    projectId: `proj_test_1`,
    requirement: `Test requirement #${n}`,
    status: 'completed',
    model: 'gpt-4o-mini',
    inputTokens: 500,
    outputTokens: 300,
    durationMs: 2500,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Plugin manifest fixtures
// ---------------------------------------------------------------------------

let _pluginCounter = 0;

export function createTestPluginManifest(overrides?: Partial<PluginManifest>): PluginManifest {
  const n = ++_pluginCounter;
  return {
    name: `test-plugin-${n}`,
    version: '1.0.0',
    author: { name: `Test Author ${n}`, email: `author${n}@test.local` },
    license: 'MIT',
    entrypoint: 'index.js',
    capabilities: [],
    permissions: {
      filePatterns: [],
      networkHosts: [],
      commands: [],
      envVars: [],
      scopes: ['context.read']
    },
    config: {},
    displayName: `Test Plugin ${n}`,
    description: `A test plugin for unit testing (#${n})`,
    keywords: ['test'],
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Subscription fixtures
// ---------------------------------------------------------------------------

export function createTestSubscription(tier: SubscriptionTier = 'pro') {
  const now = new Date();
  const periodEnd = new Date(now);
  periodEnd.setMonth(periodEnd.getMonth() + 1);

  return {
    id: `sub_test_${Date.now()}`,
    userId: `user_test_1`,
    tier,
    status: 'active' as const,
    currentPeriodStart: now.toISOString(),
    currentPeriodEnd: periodEnd.toISOString(),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/**
 * Reset all fixture counters (call in test beforeEach).
 */
export function resetFixtures(): void {
  _userCounter = 0;
  _contextCounter = 0;
  _keyCounter = 0;
  _runCounter = 0;
  _pluginCounter = 0;
}

/**
 * Generate N items using a factory function.
 */
export function createMany<T>(count: number, factory: (overrides?: Partial<T>) => T): T[] {
  return Array.from({ length: count }, () => factory());
}
