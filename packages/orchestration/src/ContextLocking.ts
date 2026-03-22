export class ContextLocking {
  private locks = new Map<string, { agentId: string; expiresAt: number }>();

  public acquireLock(contextId: string, agentId: string, ttlMs: number = 5000): boolean {
    const now = Date.now();
    const currentLock = this.locks.get(contextId);

    if (currentLock && currentLock.expiresAt > now && currentLock.agentId !== agentId) {
      return false;
    }

    this.locks.set(contextId, { agentId, expiresAt: now + ttlMs });
    return true;
  }

  public releaseLock(contextId: string, agentId: string): boolean {
    const currentLock = this.locks.get(contextId);
    if (!currentLock) return true;

    if (currentLock.agentId === agentId) {
      this.locks.delete(contextId);
      return true;
    }

    return false;
  }

  public isLocked(contextId: string): boolean {
    const currentLock = this.locks.get(contextId);
    if (!currentLock) return false;
    return currentLock.expiresAt > Date.now();
  }
}
