/**
 * Distributed Lock — Fencing tokens, leader election, deadlock detection.
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('distributed-lock');

export interface LockRecord {
  key: string;
  ownerId: string;
  fencingToken: number;
  acquiredAt: string;
  expiresAt: string;
  renewCount: number;
  metadata: Record<string, string>;
}

export interface LockOptions {
  ttlMs: number;
  waitTimeoutMs?: number;
  retryIntervalMs?: number;
  metadata?: Record<string, string>;
}

export interface LeaderElection {
  id: string;
  electionKey: string;
  leaderId: string;
  term: number;
  electedAt: string;
  lastHeartbeat: string;
  heartbeatIntervalMs: number;
  followers: string[];
}

export interface LockMetrics {
  totalAcquired: number;
  totalReleased: number;
  totalExpired: number;
  totalContended: number;
  activeLocks: number;
  avgHoldTimeMs: number;
  activeElections: number;
}

export class DistributedLockManager {
  private readonly locks = new Map<string, LockRecord>();
  private readonly waitQueues = new Map<string, { ownerId: string; resolve: (acquired: boolean) => void }[]>();
  private readonly elections = new Map<string, LeaderElection>();
  private fencingCounter = 0;
  private totalAcquired = 0;
  private totalReleased = 0;
  private totalExpired = 0;
  private totalContended = 0;
  private holdTimes: number[] = [];

  async acquireLock(key: string, ownerId: string, options: LockOptions): Promise<{ acquired: boolean; fencingToken?: number; lock?: LockRecord }> {
    this.cleanExpiredLocks();
    const existing = this.locks.get(key);
    if (!existing) return this.grantLock(key, ownerId, options);
    if (existing.ownerId === ownerId) {
      existing.expiresAt = new Date(Date.now() + options.ttlMs).toISOString();
      existing.renewCount++;
      return { acquired: true, fencingToken: existing.fencingToken, lock: existing };
    }
    this.totalContended++;
    if (!options.waitTimeoutMs) return { acquired: false };
    return this.waitForLock(key, ownerId, options);
  }

  releaseLock(key: string, ownerId: string): boolean {
    const lock = this.locks.get(key);
    if (!lock || lock.ownerId !== ownerId) return false;
    this.holdTimes.push(Date.now() - new Date(lock.acquiredAt).getTime());
    if (this.holdTimes.length > 10_000) this.holdTimes.splice(0, this.holdTimes.length - 10_000);
    this.locks.delete(key);
    this.totalReleased++;
    this.notifyNextWaiter(key);
    return true;
  }

  renewLock(key: string, ownerId: string, extensionMs: number): boolean {
    const lock = this.locks.get(key);
    if (!lock || lock.ownerId !== ownerId) return false;
    lock.expiresAt = new Date(Date.now() + extensionMs).toISOString();
    lock.renewCount++;
    return true;
  }

  validateFencingToken(key: string, token: number): boolean {
    const lock = this.locks.get(key);
    return lock ? lock.fencingToken === token : false;
  }

  async electLeader(electionKey: string, candidateId: string, heartbeatIntervalMs = 5000): Promise<{ isLeader: boolean; election: LeaderElection }> {
    const existing = this.elections.get(electionKey);
    if (existing) {
      const staleMs = Date.now() - new Date(existing.lastHeartbeat).getTime();
      if (staleMs <= existing.heartbeatIntervalMs * 3) {
        if (existing.leaderId === candidateId) {
          existing.lastHeartbeat = new Date().toISOString();
          return { isLeader: true, election: existing };
        }
        if (!existing.followers.includes(candidateId)) existing.followers.push(candidateId);
        return { isLeader: false, election: existing };
      }
    }
    const election: LeaderElection = {
      id: `elect_${randomUUID().slice(0, 8)}`, electionKey, leaderId: candidateId,
      term: (existing?.term ?? 0) + 1, electedAt: new Date().toISOString(),
      lastHeartbeat: new Date().toISOString(), heartbeatIntervalMs,
      followers: existing?.followers.filter(f => f !== candidateId) ?? [],
    };
    this.elections.set(electionKey, election);
    log.info('Leader elected', { electionKey, leaderId: candidateId, term: election.term });
    return { isLeader: true, election };
  }

  resignLeader(electionKey: string, leaderId: string): boolean {
    const e = this.elections.get(electionKey);
    if (!e || e.leaderId !== leaderId) return false;
    this.elections.delete(electionKey);
    return true;
  }

  heartbeatLeader(electionKey: string, leaderId: string): boolean {
    const e = this.elections.get(electionKey);
    if (!e || e.leaderId !== leaderId) return false;
    e.lastHeartbeat = new Date().toISOString();
    return true;
  }

  detectDeadlocks(): { detected: boolean; cycles: string[][] } {
    const graph = new Map<string, Set<string>>();
    for (const [key, waiters] of this.waitQueues) {
      const holder = this.locks.get(key);
      if (!holder) continue;
      for (const w of waiters) {
        let edges = graph.get(w.ownerId);
        if (!edges) { edges = new Set(); graph.set(w.ownerId, edges); }
        edges.add(holder.ownerId);
      }
    }
    const cycles: string[][] = [];
    const visited = new Set<string>();
    const inStack = new Set<string>();
    const dfs = (node: string, path: string[]): void => {
      if (inStack.has(node)) { const s = path.indexOf(node); if (s >= 0) cycles.push(path.slice(s).concat(node)); return; }
      if (visited.has(node)) return;
      visited.add(node); inStack.add(node);
      for (const n of graph.get(node) ?? []) dfs(n, [...path, node]);
      inStack.delete(node);
    };
    for (const node of graph.keys()) dfs(node, []);
    return { detected: cycles.length > 0, cycles };
  }

  getMetrics(): LockMetrics {
    this.cleanExpiredLocks();
    return {
      totalAcquired: this.totalAcquired, totalReleased: this.totalReleased,
      totalExpired: this.totalExpired, totalContended: this.totalContended,
      activeLocks: this.locks.size,
      avgHoldTimeMs: this.holdTimes.length > 0 ? Math.round(this.holdTimes.reduce((a, b) => a + b, 0) / this.holdTimes.length) : 0,
      activeElections: this.elections.size,
    };
  }

  private grantLock(key: string, ownerId: string, options: LockOptions): { acquired: boolean; fencingToken: number; lock: LockRecord } {
    const fencingToken = ++this.fencingCounter;
    const lock: LockRecord = { key, ownerId, fencingToken, acquiredAt: new Date().toISOString(), expiresAt: new Date(Date.now() + options.ttlMs).toISOString(), renewCount: 0, metadata: options.metadata ?? {} };
    this.locks.set(key, lock);
    this.totalAcquired++;
    return { acquired: true, fencingToken, lock };
  }

  private waitForLock(key: string, ownerId: string, options: LockOptions): Promise<{ acquired: boolean; fencingToken?: number; lock?: LockRecord }> {
    return new Promise((resolve) => {
      let queue = this.waitQueues.get(key);
      if (!queue) { queue = []; this.waitQueues.set(key, queue); }
      const timeout = setTimeout(() => { const q = this.waitQueues.get(key); if (q) { const i = q.findIndex(w => w.ownerId === ownerId); if (i >= 0) q.splice(i, 1); } resolve({ acquired: false }); }, options.waitTimeoutMs ?? 5000);
      queue.push({ ownerId, resolve: (acquired: boolean) => { clearTimeout(timeout); if (acquired) resolve(this.grantLock(key, ownerId, options)); else resolve({ acquired: false }); } });
    });
  }

  private notifyNextWaiter(key: string): void { const q = this.waitQueues.get(key); if (q?.length) q.shift()!.resolve(true); }
  private cleanExpiredLocks(): void { const now = new Date().toISOString(); for (const [key, lock] of this.locks) { if (lock.expiresAt <= now) { this.locks.delete(key); this.totalExpired++; this.notifyNextWaiter(key); } } }
}

let _instance: DistributedLockManager | null = null;
export function getDistributedLockManager(): DistributedLockManager { if (!_instance) _instance = new DistributedLockManager(); return _instance; }
export function resetDistributedLockManager(): void { _instance = null; }
