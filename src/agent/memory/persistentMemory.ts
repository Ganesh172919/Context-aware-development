/**
 * Persistent Memory — Long-term memory for agent learning.
 * Types: episodic, semantic, procedural, working.
 * Features: decay, consolidation, compression, similarity retrieval, associations.
 */

export type MemoryType = 'episodic' | 'semantic' | 'procedural' | 'working';

export interface MemoryEntry {
  id: string; type: MemoryType; content: string; tags: string[];
  importance: number; accessCount: number; lastAccessedAt: string;
  createdAt: string; expiresAt?: string; associations: string[];
  metadata: Record<string, unknown>; compressed: boolean;
}

export interface MemoryQuery {
  type?: MemoryType; tags?: string[]; minImportance?: number;
  maxAge?: number; limit?: number; content?: string;
}

let memId = 0;

export class PersistentMemoryStore {
  private entries = new Map<string, MemoryEntry>();
  private maxEntries: number;
  private decayRate: number;

  constructor(opts?: { maxEntries?: number; decayRate?: number }) {
    this.maxEntries = opts?.maxEntries ?? 10_000;
    this.decayRate = opts?.decayRate ?? 0.02;
  }

  store(type: MemoryType, content: string, opts?: {
    tags?: string[]; importance?: number; associations?: string[];
    metadata?: Record<string, unknown>; ttlMs?: number;
  }): MemoryEntry {
    const id = `mem_${(++memId).toString(36)}_${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    const entry: MemoryEntry = {
      id, type, content, tags: opts?.tags ?? [], importance: opts?.importance ?? 50,
      accessCount: 0, lastAccessedAt: now, createdAt: now,
      associations: opts?.associations ?? [], metadata: opts?.metadata ?? {}, compressed: false,
    };
    if (opts?.ttlMs !== undefined && opts.ttlMs > 0) {
      entry.expiresAt = new Date(Date.now() + opts.ttlMs).toISOString();
    }
    this.entries.set(id, entry);
    if (this.entries.size > this.maxEntries) this.evict();
    return entry;
  }

  get(id: string): MemoryEntry | undefined {
    const e = this.entries.get(id);
    if (e) { e.accessCount++; e.lastAccessedAt = new Date().toISOString(); }
    return e;
  }

  query(q: MemoryQuery): MemoryEntry[] {
    const now = new Date().toISOString();
    let r = [...this.entries.values()].filter(e => !e.expiresAt || e.expiresAt > now);
    if (q.type) r = r.filter(e => e.type === q.type);
    if (q.tags?.length) r = r.filter(e => q.tags!.some(t => e.tags.includes(t)));
    if (q.minImportance !== undefined) r = r.filter(e => e.importance >= q.minImportance!);
    if (q.content) {
      const qw = new Set(q.content.toLowerCase().split(/\s+/));
      r = r.map(e => {
        const ew = new Set(e.content.toLowerCase().split(/\s+/));
        return { e, sim: qw.size > 0 ? [...qw].filter(w => ew.has(w)).length / qw.size : 0 };
      }).filter(x => x.sim > 0.1).sort((a, b) => b.sim - a.sim).map(x => x.e);
    }
    r.sort((a, b) => b.importance * (1 + b.accessCount * 0.1) - a.importance * (1 + a.accessCount * 0.1));
    return r.slice(0, q.limit ?? 10);
  }

  setWorkingMemory(key: string, content: string): MemoryEntry {
    const ex = [...this.entries.values()].find((e) => {
      if (e.type !== 'working') return false;
      const metaKey = e.metadata.key;
      return typeof metaKey === 'string' && metaKey === key;
    });
    if (ex) { ex.content = content; ex.lastAccessedAt = new Date().toISOString(); return ex; }
    return this.store('working', content, { tags: ['wm'], importance: 90, metadata: { key }, ttlMs: 3600_000 });
  }

  getWorkingMemory(key: string): string | undefined {
    return [...this.entries.values()].find((e) => {
      if (e.type !== 'working') return false;
      const metaKey = e.metadata.key;
      return typeof metaKey === 'string' && metaKey === key;
    })?.content;
  }

  associate(id1: string, id2: string): void {
    const a = this.entries.get(id1), b = this.entries.get(id2);
    if (a && b) {
      if (!a.associations.includes(id2)) a.associations.push(id2);
      if (!b.associations.includes(id1)) b.associations.push(id1);
    }
  }

  consolidate(): { expired: number; compressed: number; promoted: number } {
    const now = Date.now();
    let expired = 0, compressed = 0, promoted = 0;
    for (const [id, e] of this.entries) {
      if (e.expiresAt && new Date(e.expiresAt).getTime() < now) { this.entries.delete(id); expired++; continue; }
      const days = (now - new Date(e.createdAt).getTime()) / 86_400_000;
      e.importance = Math.max(1, Math.round(e.importance * Math.pow(1 - this.decayRate, days) + Math.min(20, e.accessCount * 2)));
      if (e.importance < 20 && !e.compressed && e.content.length > 200) {
        e.content = e.content.slice(0, 150) + '...[compressed]'; e.compressed = true; compressed++;
      }
      if (e.type === 'working' && e.accessCount > 5) {
        e.type = 'semantic';
        delete e.expiresAt;
        promoted++;
      }
    }
    return { expired, compressed, promoted };
  }

  delete(id: string): boolean { return this.entries.delete(id); }
  clear(): void { this.entries.clear(); }

  getStats() {
    const byType: Record<MemoryType, number> = { episodic: 0, semantic: 0, procedural: 0, working: 0 };
    for (const e of this.entries.values()) byType[e.type]++;
    return { total: this.entries.size, byType, utilization: Math.round(this.entries.size / this.maxEntries * 10000) / 100 };
  }

  private evict(): void {
    const sorted = [...this.entries.entries()].sort((a, b) => a[1].importance - b[1].importance);
    for (let i = 0; i < Math.max(1, Math.floor(sorted.length * 0.1)); i++) {
      const row = sorted[i];
      if (!row) continue;
      this.entries.delete(row[0]);
    }
  }
}

let store: PersistentMemoryStore | null = null;
export function getPersistentMemory(): PersistentMemoryStore {
  if (!store) store = new PersistentMemoryStore();
  return store;
}
