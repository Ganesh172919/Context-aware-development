/**
 * Platform Module Index — Re-exports all 40+ SaaS platform modules.
 */

// ── Core Engine Layer ──
export { ServiceContainer, getServiceContainer } from './core/container/serviceContainer.js';
export { EventBus, getEventBus } from './core/events/eventBus.js';
export { PipelineEngine } from './core/pipeline/pipelineEngine.js';
export { TenantIsolationEngine, getTenantEngine } from './core/tenant/tenantIsolation.js';
export { ConfigurationVault, getConfigVault } from './core/config/configVault.js';
export { RateGovernor, getRateGovernor } from './core/rateLimit/rateGovernor.js';

// ── Authentication & Authorization ──
export { AuthenticationEngine, getAuthEngine } from './auth/authenticationEngine.js';
export { RBACEngine, getRBACEngine } from './auth/rbacEngine.js';

// ── Revenue & Billing ──

// ── AI Agent Intelligence ──
export { AgentIntelligenceAmplifier, getIntelligenceAmplifier } from './agent/intelligence/amplifier.js';
export { PersistentMemoryStore, getPersistentMemory } from './agent/memory/persistentMemory.js';
export { AgentTaskOrchestrator, getTaskOrchestrator } from './agent/orchestrator/taskOrchestrator.js';

// ── Admin & Control Plane ──

// ── API & Developer Platform ──
export { WebhookEventSystem, getWebhookSystem } from './api/webhooks/webhookEventSystem.js';
export { DeveloperPortal, getDeveloperPortal } from './api/portal/developerPortal.js';
export { getPlatformRoutes, getRouteCategories } from './api/routes/platformRoutes.js';
export { EnterpriseApiGateway, getEnterpriseGateway } from './api/gateway/enterpriseGateway.js';

// ── Growth & Analytics ──

// ── Background Jobs ──

// ── Security ──

// ── Feature Flags ──

// ── Observability ──

// ── Testing ──
export { TestFramework, getTestFramework } from './testing/testFramework.js';
export { PerformanceBenchmarkEngine, getBenchmarkEngine } from './testing/performanceBenchmark.js';

// ── Workflow ──

// ── Infrastructure ──
export { AdvancedCircuitBreaker, CircuitBreakerManager, getCircuitBreakerManager } from './infra/advancedCircuitBreaker.js';
export { DistributedCache, getDistributedCache } from './infra/distributedCache.js';

// ── Notifications ──

// ── Plugins ──

// ── SDK ──
export { SdkClientGenerator, getSdkGenerator } from './sdk/sdkGenerator.js';

// ── Platform Bootstrap ──
export { bootstrapPlatform, shutdownPlatform } from './platform/bootstrap.js';

// ══════════════════════════════════════════════════════════════
// ── Extended Production Modules (Phase 2) ──
// ══════════════════════════════════════════════════════════════

// ── Core Infrastructure Layer ──
export { ServiceMesh, getServiceMesh } from './core/serviceMesh/serviceMesh.js';
export { CommandBus, getCommandBus } from './core/cqrs/commandBus.js';
export { SagaOrchestrator, getSagaOrchestrator } from './core/saga/sagaOrchestrator.js';
export { MultiTenantIsolationEngine, getMultiTenantEngine } from './core/tenant/multiTenantIsolation.js';

// ── Revenue & Analytics Intelligence ──

// ── Security Intelligence ──

// ── Real-Time Communication ──

// ── AI Agent Intelligence (Extended) ──
export { TaskPlanningEngine, getTaskPlanningEngine } from './agent/planner/taskPlanningEngine.js';
export { PromptOptimizationEngine, getPromptOptimizer } from './agent/intelligence/promptOptimizer.js';
export { CodeGenerationEngine, getCodeGenerationEngine } from './agent/codegen/codeGenerationEngine.js';

// ── Database & Infrastructure ──
export { MigrationEngine, getMigrationEngine } from './infra/database/migrationEngine.js';
export { DistributedCacheEngine, getDistributedCache as getDistributedCacheEngine } from './infra/cache/distributedCache.js';

// ── API Marketplace ──

// ── Notification Orchestrator ──

// ── Observability & Profiling ──

// ── Integration Testing ──
export { IntegrationTestRunner, getTestRunner } from './testing/integrationTestRunner.js';

// ── Workflow Automation ──

// ── Gateway & Rate Limiting ──
export { AdvancedRateLimiter, getAdvancedRateLimiter } from './gateway/advancedRateLimiter.js';

// ── Plugin System ──

// ── Admin Dashboard ──

// ── Developer SDK ──
export { DeveloperSDK, createSDK } from './sdk/developerSdk.js';

// ── Full-Text Search ──

// ── Telemetry & Observability ──

// ── Deployment Pipeline ──

// ── Health Checks ──

// ── GraphQL API ──
export { GraphQLSchemaEngine, getGraphQLEngine } from './api/graphql/graphqlEngine.js';

// ── Data Pipeline ──
export { DataPipelineEngine, getDataPipeline } from './data/dataPipeline.js';

// ── Audit & Compliance ──

// ── Feature Flags ──

// ── Job Queue ──

// ══════════════════════════════════════════════════════════════
// ── Phase 3 — SaaS Transformation Modules ──
// ══════════════════════════════════════════════════════════════

// ── Core Engine (Health) ──
export { HealthManager, getHealthManager } from './core/healthManager/healthManager.js';

// ── AI Agent System ──
export { ModelRouter, getModelRouter } from './agent/modelRouter/modelRouter.js';
export { PromptCompiler, getPromptCompiler as getPromptCompilerEngine } from './agent/promptCompiler/promptCompiler.js';
export { AgentMetrics, getAgentMetrics } from './agent/agentMetrics/agentMetrics.js';

// ── Gateway Layer ──
export { GraphQLEngine, getGraphQLEngine as getGraphQLEngineV2 } from './gateway/graphqlEngine.js';
export { WebSocketGateway, getWebSocketGateway } from './gateway/websocketGateway.js';

// ── Security Layer ──

// ── Observability Layer ──

// ── Collaboration Layer ──
export { TeamManager, getTeamManager } from './collaboration/teamManager.js';
export { SharedContextManager, getSharedContextManager } from './collaboration/sharedContext.js';
export { LiveSyncEngine, getLiveSyncEngine } from './collaboration/liveSync.js';

// ── Onboarding & Growth ──

// ── Notifications ──

// ── Migrations & Seeding ──

// ══════════════════════════════════════════════════════════════
// ── Phase 4 — Full SaaS Transformation Modules ──
// ══════════════════════════════════════════════════════════════

// ── Domain Services Layer ──
export { TenantService, getTenantService, resetTenantService } from './services/tenantService.js';
export { ProjectService, getProjectService, resetProjectService } from './services/projectService.js';
export { UserProfileService, getUserProfileService, resetUserProfileService } from './services/userProfileService.js';
export { AgentExecutionService, getAgentExecutionService, resetAgentExecutionService } from './services/agentExecutionService.js';
export { SubscriptionService, getSubscriptionService, resetSubscriptionService } from './services/subscriptionService.js';
export { AuditService, getAuditService, resetAuditService } from './services/auditService.js';

// ── AI Agent Intelligence Expansion ──
export { AgentSandbox, getAgentSandbox, resetAgentSandbox } from './agent/execution/agentSandbox.js';
export { ExecutionPersistence, getExecutionPersistence, resetExecutionPersistence } from './agent/execution/executionPersistence.js';
export { CodeTemplateEngine, getCodeTemplateEngine, resetCodeTemplateEngine } from './agent/codegen/codeTemplateEngine.js';
export { LearningLoop, getLearningLoop, resetLearningLoop } from './agent/learning/learningLoop.js';

// ── Revenue & Monetization ──

// ── Platform Infrastructure ──
export { DistributedLockManager, getDistributedLockManager, resetDistributedLockManager } from './infra/coordination/distributedLock.js';
export { ConfigHotReload, getConfigHotReload, resetConfigHotReload } from './infra/config/configHotReload.js';
export { GrpcGateway, getGrpcGateway, resetGrpcGateway } from './gateway/grpcGateway.js';

// ── Security & Compliance ──

// ══════════════════════════════════════════════════════════════
// ── Phase 5 — Massive SaaS Expansion & Agent Architecture ──
// ══════════════════════════════════════════════════════════════

// ── Monetization & Revenue ──

// ── Single AI Agent Code Generation ──

// ── Infrastructure & Extensibility ──
export { BenchmarkEngine, benchmarkEngine } from './testing/benchmarkSuite.js';

// ══════════════════════════════════════════════════════════════
// ── Phase 6 — Massive Scalability & Growth Engines ──
// ══════════════════════════════════════════════════════════════

// ── Background & Edge Performance ──

// ── Validation & Integrity ──

// ── Data Analytics & Viral Growth ──

// ══════════════════════════════════════════════════════════════
// ── Phase 7 — Enterprise Infrastructure & Edge Security ──
// ══════════════════════════════════════════════════════════════

// ── Configuration & Database ──
export { DistributedConfigManager, configManager as distributedConfigManager } from './config/distributedConfigManager.js';

// ── Security & Edge Intelligence ──
