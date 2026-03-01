import { createLogger } from '../core/logging/logger.js';
import { getJobProcessor, type JobRecord } from './jobProcessor.js';
import { getUsageMeter } from '../billing/usageMeter.js';
import { getAuditLogger } from '../security/auditLog.js';

const log = createLogger('worker-orchestrator');

export class WorkerOrchestrator {
  private started = false;

  constructor() {
    const processor = getJobProcessor();

    // Minimal built-in maintenance handlers.
    processor.registerHandler('maintenance.retention_prune', async (_job: JobRecord) => {
      const removed = getUsageMeter().cleanup();
      return { removed };
    });

    processor.registerHandler('audit.flush', async (_job: JobRecord) => {
      const flushed = await getAuditLogger().flush();
      return { flushed };
    });
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    log.info('worker.started');
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    getJobProcessor().stop();
    log.info('worker.stopped');
  }

  get isRunning(): boolean {
    return this.started;
  }

  submit(type: string, payload: unknown, options?: { runAt?: string; priority?: 'low' | 'normal' | 'high' }): JobRecord {
    return getJobProcessor().submit({
      type,
      payload,
      ...(options?.runAt !== undefined ? { runAt: options.runAt } : {}),
      ...(options?.priority !== undefined ? { priority: options.priority } : {}),
    });
  }
}

let _instance: WorkerOrchestrator | null = null;

export function getWorkerOrchestrator(): WorkerOrchestrator {
  if (!_instance) _instance = new WorkerOrchestrator();
  return _instance;
}

export function resetWorkerOrchestrator(): void {
  if (_instance) _instance.stop();
  _instance = null;
}

