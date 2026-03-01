import { createLogger } from '../core/logging/logger.js';
import { getAuditLogger } from './auditLog.js';
import { getStorageProvider } from '../infra/storage/storageProvider.js';

const log = createLogger('compliance-automation');

export interface ComplianceStatus {
  auditPendingEvents: number;
  storageRoot: string;
  computedAt: string;
}

export class ComplianceAutomation {
  getStatus(): ComplianceStatus {
    const audit = getAuditLogger();
    const storage = getStorageProvider();
    return {
      auditPendingEvents: audit.pendingEvents,
      storageRoot: storage.rootDir,
      computedAt: new Date().toISOString(),
    };
  }

  async runAuditFlush(): Promise<{ flushed: number }> {
    const flushed = await getAuditLogger().flush();
    log.info('compliance.audit_flushed', { flushed });
    return { flushed };
  }
}

let _instance: ComplianceAutomation | null = null;

export function getComplianceAutomation(): ComplianceAutomation {
  if (!_instance) _instance = new ComplianceAutomation();
  return _instance;
}

export function resetComplianceAutomation(): void {
  _instance = null;
}
