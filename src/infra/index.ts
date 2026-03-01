/**
 * Infrastructure module barrel export.
 *
 * Re-exports all infrastructure primitives for convenient imports:
 *   import { CircuitBreaker, retry, getCacheManager, DbPoolManager } from './infra';
 */

// Circuit Breaker
export {
  CircuitBreaker,
  CircuitBreakerRegistry,
  CircuitOpenError,
  getCircuitBreakerRegistry,
  resetCircuitBreakerRegistry,
  type CircuitBreakerConfig,
  type CircuitBreakerMetrics,
  type CircuitState,
  type CircuitStateChangedEvent,
} from './circuitBreaker.js';

// Retry Policy
export {
  retry,
  isTransientError,
  isRetryableHttpStatus,
  RetryExhaustedError,
  RetryBudgetExhaustedError,
  RetryAbortedError,
  RETRY_FAST,
  RETRY_STANDARD,
  RETRY_AGGRESSIVE,
  RETRY_NONE,
  type RetryConfig,
  type RetryResult,
  type RetryStrategy,
} from './retryPolicy.js';

// Cache Manager
export {
  CacheManager,
  getCacheManager,
  resetCacheManager,
  type CacheEntry,
  type CacheManagerConfig,
  type CacheSetOptions,
  type CacheStats,
} from './cacheManager.js';

// Multi-Tenant
export {
  TenantStore,
  getTenantStore,
  resetTenantStore,
  getCurrentTenant,
  getCurrentTenantContext,
  getCurrentRequestId,
  runInTenantContext,
  TIER_LIMITS,
  type Tenant,
  type TenantContext,
  type TenantLimits,
  type TenantStatus,
  type TenantTier,
  type CreateTenantOptions,
} from './multiTenant.js';

// DB Pool Manager
export {
  DbPoolManager,
  getDbPoolManager,
  resetDbPoolManager,
} from './dbPoolManager.js';

// Edge Layer — exports builder classes and standalone functions
export {
  EdgeResponseBuilder,
  ServerTimingBuilder,
  generateETag,
  isConditionalHit,
  getCORSHeaders,
  type EdgeConfig,
  type CachePolicy,
  type SecurityLevel,
} from './edgeLayer.js';

// Multi-Region
export {
  MultiRegionManager,
  getMultiRegionManager,
  resetMultiRegionManager,
} from './multiRegion.js';

