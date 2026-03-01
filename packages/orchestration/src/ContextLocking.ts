export class ContextLocking {
  private locks = new Map<string, { agentId: string; expiresAt: number }>();

  /**
   * Attempt to lock a specific context unit to prevent concurrent modifications.
   */
  public acquireLock(contextId: string, agentId: string, ttlMs: number = 5000): boolean {
    const now = Date.now();
    const currentLock = this.locks.get(contextId);

    if (currentLock && currentLock.expiresAt > now && currentLock.agentId !== agentId) {
      // Locked by someone else and not expired
      return false;
    }

    // Acquire or renew lock
    this.locks.set(contextId, { agentId, expiresAt: now + ttlMs });
    return true;
  }

  /**
   * Release an acquired lock.
   */
  public releaseLock(contextId: string, agentId: string): boolean {
    const currentLock = this.locks.get(contextId);
    if (!currentLock) return true; // Already unlocked

    if (currentLock.agentId === agentId) {
      this.locks.delete(contextId);
      return true;
    }

    // Attempted to release someone else's lock
    return false;
  }

  /**
   * Check if a context is currently locked.
   */
  public isLocked(contextId: string): boolean {
    const currentLock = this.locks.get(contextId);
    if (!currentLock) return false;
    return currentLock.expiresAt > Date.now();
  }
}
