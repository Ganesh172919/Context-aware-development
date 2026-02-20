/**
 * Tests for the published SDK surface.
 *
 * Ensures `src/cad-sdk/index.ts` re-exports the expected values/types so the
 * package remains stable for downstream integrations.
 */
import { describe, expect, it } from 'vitest';
import * as sdk from '../src/cad-sdk/index.js';

describe('cad-sdk public exports', () => {
  it('exposes core classes and functions from the index barrel', () => {
    expect(typeof sdk.ContextProvider).toBe('function');
    expect(typeof sdk.AgentRunner).toBe('function');
    expect(typeof sdk.PluginRuntime).toBe('function');
    expect(typeof sdk.ContextStore).toBe('function');
    expect(typeof sdk.GoalStore).toBe('function');
    expect(typeof sdk.DecisionHistoryStore).toBe('function');
    expect(typeof sdk.InvariantStore).toBe('function');
    expect(typeof sdk.ComponentStore).toBe('function');
    expect(typeof sdk.IterationStore).toBe('function');

    expect(typeof sdk.buildContextPackage).toBe('function');
    expect(typeof sdk.semanticSearchContextUnits).toBe('function');
    expect(typeof sdk.evaluateRetrievalSuite).toBe('function');
    expect(typeof sdk.tuneRetrievalProfile).toBe('function');
    expect(typeof sdk.generateContextSuggestionBatch).toBe('function');
    expect(typeof sdk.applyContextSuggestion).toBe('function');
    expect(typeof sdk.recordRetrievalFeedback).toBe('function');
    expect(typeof sdk.runContextDoctor).toBe('function');
    expect(typeof sdk.runGoalDoctor).toBe('function');
    expect(typeof sdk.buildCognitionGraph).toBe('function');
    expect(typeof sdk.fitAcceptanceModel).toBe('function');
    expect(typeof sdk.scoreAcceptancePrior).toBe('function');
    expect(typeof sdk.planTask).toBe('function');
    expect(typeof sdk.listLeases).toBe('function');
    expect(typeof sdk.acquireLease).toBe('function');
    expect(typeof sdk.releaseLeaseByResource).toBe('function');
    expect(typeof sdk.startTaskSession).toBe('function');
    expect(typeof sdk.checkpointTaskSession).toBe('function');
    expect(typeof sdk.closeTaskSession).toBe('function');
    expect(typeof sdk.listTaskSessions).toBe('function');
    expect(typeof sdk.recordProductivityEvent).toBe('function');
    expect(typeof sdk.formatContextUnitAsYaml).toBe('function');
    expect(typeof sdk.computeMetricsSummary).toBe('function');
    expect(typeof sdk.stableStringify).toBe('function');

    expect(typeof sdk.resolveProjectLayout).toBe('function');
    expect(typeof sdk.getContextIndexCacheStatus).toBe('function');
    expect(typeof sdk.warmRetrievalCorpusCache).toBe('function');
    expect(typeof sdk.clearContextCachesForKey).toBe('function');

    expect(sdk.CadBundleSchema).toBeTruthy();
    expect(sdk.CadBundleRuntimeSchema).toBeTruthy();
    expect(sdk.TaskSessionSchema).toBeTruthy();
    expect(sdk.ProductivityEventSchema).toBeTruthy();
    expect(sdk.LeaseSchema).toBeTruthy();
    expect(sdk.DEFAULT_RETRIEVAL_WEIGHTS.core_type).toBeGreaterThan(0);
  });
});
