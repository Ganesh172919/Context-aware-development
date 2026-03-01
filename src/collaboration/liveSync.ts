/**
 * Live Sync — Real-time collaborative editing via CRDT-based conflict resolution.
 *
 * Implements a state-based CRDT for concurrent context editing across
 * multiple team members with automatic conflict resolution.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface SyncOperation {
  readonly id: string;
  readonly documentId: string;
  readonly userId: string;
  readonly type: 'insert' | 'delete' | 'update';
  readonly path: string;
  readonly value?: unknown;
  readonly timestamp: number;
  readonly vectorClock: Record<string, number>;
}

export interface SyncDocument {
  readonly id: string;
  state: Record<string, unknown>;
  vectorClock: Record<string, number>;
  readonly participants: Set<string>;
  readonly history: SyncOperation[];
  readonly createdAt: number;
  updatedAt: number;
  readonly maxHistory: number;
}

export type SyncEventHandler = (docId: string, operation: SyncOperation, state: Record<string, unknown>) => void;

export interface LiveSyncConfig {
  readonly maxDocuments: number;
  readonly maxParticipantsPerDoc: number;
  readonly maxHistoryPerDoc: number;
  readonly mergeConflictStrategy: 'last-write-wins' | 'first-write-wins';
}

const DEFAULT_CONFIG: LiveSyncConfig = {
  maxDocuments: 10000,
  maxParticipantsPerDoc: 100,
  maxHistoryPerDoc: 1000,
  mergeConflictStrategy: 'last-write-wins',
};

// ── Live Sync Engine ───────────────────────────────────────────────────────

export class LiveSyncEngine {
  private readonly config: LiveSyncConfig;
  private readonly documents: Map<string, SyncDocument> = new Map();
  private readonly handlers: SyncEventHandler[] = [];
  private opCounter = 0;

  constructor(config: Partial<LiveSyncConfig> = {}) { this.config = { ...DEFAULT_CONFIG, ...config }; }

  /** Create a sync document. */
  createDocument(docId: string, initialState: Record<string, unknown> = {}): SyncDocument {
    if (this.documents.size >= this.config.maxDocuments) throw new Error('Max documents reached.');
    if (this.documents.has(docId)) throw new Error(`Document '${docId}' already exists.`);

    const doc: SyncDocument = {
      id: docId, state: { ...initialState }, vectorClock: {},
      participants: new Set(), history: [], createdAt: Date.now(), updatedAt: Date.now(),
      maxHistory: this.config.maxHistoryPerDoc,
    };
    this.documents.set(docId, doc);
    return doc;
  }

  /** Join a document for collaborative editing. */
  joinDocument(docId: string, userId: string): SyncDocument {
    const doc = this.documents.get(docId);
    if (!doc) throw new Error(`Document '${docId}' not found.`);
    if (doc.participants.size >= this.config.maxParticipantsPerDoc) throw new Error('Max participants reached.');
    doc.participants.add(userId);
    if (!doc.vectorClock[userId]) doc.vectorClock[userId] = 0;
    return doc;
  }

  /** Leave a document. */
  leaveDocument(docId: string, userId: string): void {
    const doc = this.documents.get(docId);
    if (doc) doc.participants.delete(userId);
  }

  /** Apply an operation to a document. */
  applyOperation(docId: string, userId: string, type: SyncOperation['type'], path: string, value?: unknown): SyncOperation {
    const doc = this.documents.get(docId);
    if (!doc) throw new Error(`Document '${docId}' not found.`);
    if (!doc.participants.has(userId)) throw new Error(`User '${userId}' has not joined this document.`);

    // Increment vector clock
    doc.vectorClock[userId] = (doc.vectorClock[userId] ?? 0) + 1;

    const op: SyncOperation = {
      id: `op_${++this.opCounter}`, documentId: docId, userId, type, path,
      value, timestamp: Date.now(), vectorClock: { ...doc.vectorClock },
    };

    // Apply to state
    switch (type) {
      case 'insert':
      case 'update':
        this.setNestedValue(doc.state, path, value);
        break;
      case 'delete':
        this.deleteNestedValue(doc.state, path);
        break;
    }

    doc.updatedAt = Date.now();
    doc.history.push(op);
    if (doc.history.length > doc.maxHistory) doc.history.shift();

    // Notify handlers
    for (const handler of this.handlers) {
      try { handler(docId, op, doc.state); } catch { /* ignore */ }
    }

    return op;
  }

  /** Merge a remote operation (from another node/client). */
  mergeRemoteOperation(op: SyncOperation): boolean {
    const doc = this.documents.get(op.documentId);
    if (!doc) return false;

    // Check causality using vector clocks
    if (this.isCausallyConcurrent(doc.vectorClock, op.vectorClock)) {
      // Conflict resolution
      if (this.config.mergeConflictStrategy === 'last-write-wins') {
        const lastLocal = doc.history.filter((h) => h.path === op.path).pop();
        if (lastLocal && lastLocal.timestamp >= op.timestamp) return false; // Local wins
      }
    }

    // Merge vector clocks
    for (const [key, val] of Object.entries(op.vectorClock)) {
      doc.vectorClock[key] = Math.max(doc.vectorClock[key] ?? 0, val);
    }

    // Apply operation
    switch (op.type) {
      case 'insert':
      case 'update':
        this.setNestedValue(doc.state, op.path, op.value);
        break;
      case 'delete':
        this.deleteNestedValue(doc.state, op.path);
        break;
    }

    doc.updatedAt = Date.now();
    doc.history.push(op);
    if (doc.history.length > doc.maxHistory) doc.history.shift();

    for (const handler of this.handlers) {
      try { handler(op.documentId, op, doc.state); } catch { /* ignore */ }
    }
    return true;
  }

  /** Get the current state of a document. */
  getDocument(docId: string): SyncDocument | undefined { return this.documents.get(docId); }

  /** Get document state. */
  getState(docId: string): Record<string, unknown> | undefined { return this.documents.get(docId)?.state; }

  /** Get participants of a document. */
  getParticipants(docId: string): string[] {
    const doc = this.documents.get(docId);
    return doc ? Array.from(doc.participants) : [];
  }

  /** Get operation history. */
  getHistory(docId: string, limit = 50): ReadonlyArray<SyncOperation> {
    return this.documents.get(docId)?.history.slice(-limit) ?? [];
  }

  /** Delete a document. */
  deleteDocument(docId: string): boolean { return this.documents.delete(docId); }

  /** Register an event handler for sync operations. */
  onSync(handler: SyncEventHandler): void { this.handlers.push(handler); }

  /** Get statistics. */
  getStats(): { documents: number; totalParticipants: number; totalOperations: number } {
    let totalParticipants = 0, totalOps = 0;
    for (const doc of this.documents.values()) {
      totalParticipants += doc.participants.size;
      totalOps += doc.history.length;
    }
    return { documents: this.documents.size, totalParticipants, totalOperations: totalOps };
  }

  // ── Private Helpers ──────────────────────────────────────────────────

  private setNestedValue(obj: Record<string, unknown>, path: string, value: unknown): void {
    const parts = path.split('.');
    let current: Record<string, unknown> = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (key === undefined) continue;
      if (typeof current[key] !== 'object' || current[key] === null) {
        current[key] = {};
      }
      current = current[key] as Record<string, unknown>;
    }
    const lastKey = parts[parts.length - 1];
    if (lastKey !== undefined) current[lastKey] = value;
  }

  private deleteNestedValue(obj: Record<string, unknown>, path: string): void {
    const parts = path.split('.');
    let current: Record<string, unknown> = obj;
    for (let i = 0; i < parts.length - 1; i++) {
      const key = parts[i];
      if (key === undefined) continue;
      if (typeof current[key] !== 'object') return;
      current = current[key] as Record<string, unknown>;
    }
    const lastKey = parts[parts.length - 1];
    if (lastKey !== undefined) delete current[lastKey];
  }

  private isCausallyConcurrent(local: Record<string, number>, remote: Record<string, number>): boolean {
    let localAhead = false, remoteAhead = false;
    const allKeys = new Set([...Object.keys(local), ...Object.keys(remote)]);
    for (const key of allKeys) {
      const l = local[key] ?? 0;
      const r = remote[key] ?? 0;
      if (l > r) localAhead = true;
      if (r > l) remoteAhead = true;
    }
    return localAhead && remoteAhead;
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let instance: LiveSyncEngine | null = null;

export function getLiveSyncEngine(config?: Partial<LiveSyncConfig>): LiveSyncEngine {
  if (!instance) { instance = new LiveSyncEngine(config); }
  return instance;
}
