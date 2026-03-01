import { WorkflowEngine } from '../infra/workflow/workflowEngine.js';

export * from '../infra/workflow/workflowEngine.js';

let _engine: WorkflowEngine | null = null;

export function getWorkflowEngine(): WorkflowEngine {
  if (!_engine) _engine = new WorkflowEngine();
  return _engine;
}

export function resetWorkflowEngine(): void {
  _engine = null;
}

