import { ContextLocking } from './ContextLocking.js';

export interface AgentTask {
  id: string;
  type: 'planning' | 'coding' | 'review';
  payload: unknown;
  assignedAgentId?: string;
  status: 'pending' | 'in_progress' | 'completed' | 'failed';
}

export class AgentDispatcher {
  private tasks: AgentTask[] = [];
  private locking = new ContextLocking();

  /**
   * Dispatch a new task to the queue
   */
  public dispatchTask(task: Omit<AgentTask, 'id' | 'status'>): string {
    const id = `task-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const fullTask: AgentTask = { ...task, id, status: 'pending' };
    this.tasks.push(fullTask);
    return id;
  }

  /**
   * Get the next available task for a specific agent role
   */
  public getNextTask(agentType: AgentTask['type'], agentId: string): AgentTask | undefined {
    const task = this.tasks.find((t) => t.status === 'pending' && t.type === agentType);
    if (task) {
      task.status = 'in_progress';
      task.assignedAgentId = agentId;
      return task;
    }
    return undefined;
  }

  /**
   * Complete a task
   */
  public completeTask(taskId: string, agentId: string): boolean {
    const task = this.tasks.find((t) => t.id === taskId);
    if (task && task.assignedAgentId === agentId) {
      task.status = 'completed';
      return true;
    }
    return false;
  }

  /**
   * Fail a task
   */
  public failTask(taskId: string, agentId: string): boolean {
    const task = this.tasks.find((t) => t.id === taskId);
    if (task && task.assignedAgentId === agentId) {
      task.status = 'failed';
      return true;
    }
    return false;
  }

  /**
   * Get the shared locking manager for this dispatcher's agents
   */
  public getLockingManager(): ContextLocking {
    return this.locking;
  }
}
