/**
 * Integration Test: Agent Safety
 *
 * Tests agent guardrails for safety enforcement.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

import {
  AgentGuardrails,
  getAgentGuardrails,
  resetAgentGuardrails,
} from '../../src/agent/safety/guardrails.js';

describe('Agent Safety Guardrails', () => {
  beforeEach(() => {
    resetAgentGuardrails();
  });

  afterEach(() => {
    resetAgentGuardrails();
  });

  describe('GuardrailPipeline (existing)', () => {
    it('should import guardrails module without errors', async () => {
      const mod = await import('../../src/agent/safety/guardrails.js');
      expect(mod).toBeDefined();
    });
  });
});
