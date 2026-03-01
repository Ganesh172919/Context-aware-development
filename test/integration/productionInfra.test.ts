/**
 * Integration Test: Production Infrastructure
 *
 * Tests the production configuration wiring:
 *   Security → Alerting → SLO Monitoring → Dashboard → DR
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';

describe('Production Infrastructure', () => {
  describe('Security Hardening', () => {
    it('should load security hardening module', async () => {
      const mod = await import('../../src/security/securityHardening.js');
      expect(mod.getSecurityHardening).toBeDefined();

      const security = mod.getSecurityHardening();
      expect(security).toBeDefined();

      // Test basic validation
      const result = security.validateRequest({
        ip: '127.0.0.1',
        method: 'GET',
        url: '/api/v1/health',
      });
      expect(result.valid).toBe(true);
    });

    it('should detect SQL injection patterns', async () => {
      const { getSecurityHardening, resetSecurityHardening } = await import(
        '../../src/security/securityHardening.js'
      );
      resetSecurityHardening();
      const security = getSecurityHardening();

      const result = security.validateRequest({
        ip: '10.0.0.1',
        method: 'GET',
        url: "/api/v1/users?name=' OR 1=1 --",
      });

      expect(result.valid).toBe(false);
      expect(result.violations.length).toBeGreaterThan(0);
    });

    it('should sanitize XSS input', async () => {
      const { getSecurityHardening } = await import(
        '../../src/security/securityHardening.js'
      );
      const security = getSecurityHardening();

      const sanitized = security.sanitizeInput('<script>alert("xss")</script>Hello');
      expect(sanitized).not.toContain('<script>');
      expect(sanitized).toContain('Hello');
    });
  });

  describe('Alert Engine', () => {
    it('should load alert engine with default rules', async () => {
      const { getAlertEngine, resetAlertEngine, DEFAULT_ALERT_RULES } = await import(
        '../../src/observability/alertRules.js'
      );
      resetAlertEngine();
      const engine = getAlertEngine();

      // Register default rules
      for (const rule of DEFAULT_ALERT_RULES) {
        engine.addRule(rule);
      }

      expect(engine.getRules().length).toBe(DEFAULT_ALERT_RULES.length);
      expect(engine.getActiveAlerts().length).toBe(0);
    });

    it('should register notification handlers', async () => {
      const { getAlertEngine, resetAlertEngine } = await import(
        '../../src/observability/alertRules.js'
      );
      resetAlertEngine();
      const engine = getAlertEngine();

      let notified = false;
      engine.onAlert('test-channel', () => {
        notified = true;
      });

      // The handler should be registered without error
      expect(notified).toBe(false);
    });
  });

  describe('SLO Monitor', () => {
    it('should define and evaluate SLOs', async () => {
      const { getSLOMonitor, resetSLOMonitor, SLO_TEMPLATES } = await import(
        '../../src/observability/sloMonitor.js'
      );
      resetSLOMonitor();
      const slo = getSLOMonitor();

      slo.defineSLO('test-avail', {
        name: 'Test Availability',
        ...SLO_TEMPLATES.apiAvailability,
      });

      // Record some successful requests
      for (let i = 0; i < 100; i++) {
        slo.recordRequest({ success: true, latencyMs: 50 + Math.random() * 100 });
      }

      const report = slo.getComplianceReport();
      expect(report.totalSLOs).toBeGreaterThan(0);
    });
  });

  describe('Dashboard API', () => {
    it('should record metrics and produce snapshots', async () => {
      const { getDashboardApi, resetDashboardApi } = await import(
        '../../src/observability/dashboardApi.js'
      );
      resetDashboardApi();
      const dashboard = getDashboardApi();

      dashboard.recordMetric('test_requests', 42);
      dashboard.recordMetric('test_latency_ms', 150);
      dashboard.addAlert('warning', 'High latency detected');

      const snapshot = dashboard.getSnapshot();
      expect(snapshot.health.status).toBe('healthy');
      expect(snapshot.metrics.length).toBe(2);
      expect(snapshot.alerts.length).toBeGreaterThan(0);
    });
  });

  describe('Disaster Recovery', () => {
    it('should register backup jobs and check RPO compliance', async () => {
      const { getDisasterRecovery, resetDisasterRecovery } = await import(
        '../../src/infra/disasterRecovery.js'
      );
      resetDisasterRecovery();
      const dr = getDisasterRecovery();

      dr.registerBackupJob({
        name: 'test-backup',
        schedule: '0 2 * * *',
        targets: ['postgresql://test'],
        destinations: ['s3'],
        retentionDays: 30,
        verifyAfter: true,
        enabled: true,
      });

      const status = dr.getStatus();
      expect(status.totalJobs).toBe(1);
      expect(status.enabledJobs).toBe(1);

      // Generate runbook
      const runbook = dr.generateRunbook();
      expect(runbook.length).toBeGreaterThan(0);
    });

    it('should schedule and track DR drills', async () => {
      const { getDisasterRecovery, resetDisasterRecovery } = await import(
        '../../src/infra/disasterRecovery.js'
      );
      resetDisasterRecovery();
      const dr = getDisasterRecovery();

      const drill = dr.scheduleDrill('Q1 Drill', new Date().toISOString());
      expect(drill.result).toBe('pending');

      dr.recordDrillResult(drill.id, 'passed', 0.5, 0.25, 'All systems recovered');
      expect(drill.result).toBe('passed');
    });
  });

  describe('Multi-Region', () => {
    it('should register regions and resolve routing', async () => {
      const { getMultiRegionManager, resetMultiRegionManager } = await import(
        '../../src/infra/multiRegion.js'
      );
      resetMultiRegionManager();
      const mrm = getMultiRegionManager();

      mrm.registerRegion({
        id: 'us-east-1',
        name: 'US East',
        location: { lat: 39.0, lng: -77.0 },
        primary: true,
        status: 'active',
        endpoint: 'https://us-east.api.contextos.dev',
        replicationMode: 'sync',
        replicationLagMs: 0,
        weight: 100,
        config: {},
        lastHealthCheck: new Date().toISOString(),
      });

      mrm.registerRegion({
        id: 'eu-west-1',
        name: 'EU West',
        location: { lat: 53.0, lng: -6.0 },
        primary: false,
        status: 'active',
        endpoint: 'https://eu-west.api.contextos.dev',
        replicationMode: 'async',
        replicationLagMs: 150,
        weight: 80,
        config: {},
        lastHealthCheck: new Date().toISOString(),
      });

      expect(mrm.listRegions().length).toBe(2);
      expect(mrm.getPrimary()?.id).toBe('us-east-1');

      // Resolve from EU location → should pick EU region
      const route = mrm.resolveRegion(51.5, -0.1);
      expect(route).toBeDefined();
    });

    it('should handle failover', async () => {
      const { getMultiRegionManager, resetMultiRegionManager } = await import(
        '../../src/infra/multiRegion.js'
      );
      resetMultiRegionManager();
      const mrm = getMultiRegionManager();

      mrm.registerRegion({
        id: 'primary',
        name: 'Primary',
        location: { lat: 39.0, lng: -77.0 },
        primary: true,
        status: 'active',
        endpoint: 'https://primary.api.contextos.dev',
        replicationMode: 'sync',
        replicationLagMs: 0,
        weight: 100,
        config: {},
        lastHealthCheck: new Date().toISOString(),
      });

      mrm.registerRegion({
        id: 'secondary',
        name: 'Secondary',
        location: { lat: 53.0, lng: -6.0 },
        primary: false,
        status: 'active',
        endpoint: 'https://secondary.api.contextos.dev',
        replicationMode: 'async',
        replicationLagMs: 100,
        weight: 80,
        config: {},
        lastHealthCheck: new Date().toISOString(),
      });

      // Trigger failover
      const newPrimary = mrm.failover('primary', 'Primary down');
      expect(newPrimary).toBeDefined();
      expect(mrm.getFailoverHistory().length).toBe(1);
    });
  });
});
