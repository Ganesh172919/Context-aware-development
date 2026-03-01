/**
 * Shared Context — Cross-team context sharing with access control.
 *
 * Enables teams to share context units with fine-grained permissions,
 * version tracking, and conflict resolution.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export type SharePermission = 'read' | 'write' | 'admin';

export interface SharedContextUnit {
  readonly id: string;
  readonly sourceTeamId: string;
  readonly sourceUserId: string;
  readonly contextType: string;
  readonly name: string;
  content: string;
  version: number;
  readonly createdAt: number;
  updatedAt: number;
  readonly shares: ContextShare[];
  readonly tags: string[];
  metadata: Record<string, unknown>;
}

export interface ContextShare {
  readonly targetTeamId: string;
  readonly permission: SharePermission;
  readonly sharedBy: string;
  readonly sharedAt: number;
  readonly expiresAt?: number;
}

export interface SharedContextConfig {
  readonly maxSharedUnitsPerTeam: number;
  readonly maxSharesPerUnit: number;
  readonly maxContentSizeBytes: number;
}

const DEFAULT_CONFIG: SharedContextConfig = {
  maxSharedUnitsPerTeam: 1000,
  maxSharesPerUnit: 50,
  maxContentSizeBytes: 1024 * 1024,
};

// ── Shared Context Manager ─────────────────────────────────────────────────

export class SharedContextManager {
  private readonly config: SharedContextConfig;
  private readonly units: Map<string, SharedContextUnit> = new Map();
  private unitCounter = 0;

  constructor(config: Partial<SharedContextConfig> = {}) { this.config = { ...DEFAULT_CONFIG, ...config }; }

  /** Create a shared context unit. */
  create(teamId: string, userId: string, contextType: string, name: string, content: string, tags: string[] = []): SharedContextUnit {
    if (Buffer.byteLength(content, 'utf8') > this.config.maxContentSizeBytes) {
      throw new Error(`Content exceeds max size of ${this.config.maxContentSizeBytes} bytes.`);
    }
    const teamUnits = Array.from(this.units.values()).filter((u) => u.sourceTeamId === teamId);
    if (teamUnits.length >= this.config.maxSharedUnitsPerTeam) {
      throw new Error(`Team '${teamId}' has reached the shared context limit.`);
    }

    const id = `sctx_${++this.unitCounter}_${Date.now().toString(36)}`;
    const now = Date.now();
    const unit: SharedContextUnit = {
      id, sourceTeamId: teamId, sourceUserId: userId, contextType, name,
      content, version: 1, createdAt: now, updatedAt: now, shares: [], tags, metadata: {},
    };
    this.units.set(id, unit);
    return unit;
  }

  /** Update a shared context unit. */
  update(unitId: string, userId: string, content: string): SharedContextUnit {
    const unit = this.units.get(unitId);
    if (!unit) throw new Error(`Shared context '${unitId}' not found.`);
    if (!this.hasWriteAccess(unitId, userId, unit.sourceTeamId)) {
      throw new Error('Write permission denied.');
    }
    unit.content = content;
    unit.version++;
    unit.updatedAt = Date.now();
    return unit;
  }

  /** Share a context unit with another team. */
  share(unitId: string, targetTeamId: string, permission: SharePermission, sharedBy: string, expiresAt?: number): void {
    const unit = this.units.get(unitId);
    if (!unit) throw new Error(`Shared context '${unitId}' not found.`);
    if (unit.shares.length >= this.config.maxSharesPerUnit) {
      throw new Error('Max shares per unit reached.');
    }
    if (unit.shares.some((s) => s.targetTeamId === targetTeamId)) {
      throw new Error(`Already shared with team '${targetTeamId}'.`);
    }
    const share = {
      targetTeamId,
      permission,
      sharedBy,
      sharedAt: Date.now(),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    };
    unit.shares.push(share);
  }

  /** Revoke sharing. */
  revokeShare(unitId: string, targetTeamId: string): void {
    const unit = this.units.get(unitId);
    if (!unit) throw new Error(`Shared context '${unitId}' not found.`);
    const idx = unit.shares.findIndex((s) => s.targetTeamId === targetTeamId);
    if (idx !== -1) unit.shares.splice(idx, 1);
  }

  /** Get a context unit if the user has access. */
  get(unitId: string, teamId: string): SharedContextUnit | undefined {
    const unit = this.units.get(unitId);
    if (!unit) return undefined;
    if (unit.sourceTeamId === teamId) return unit;
    if (unit.shares.some((s) => s.targetTeamId === teamId && (!s.expiresAt || s.expiresAt > Date.now()))) {
      return unit;
    }
    return undefined;
  }

  /** List all context units accessible to a team. */
  listForTeam(teamId: string): SharedContextUnit[] {
    return Array.from(this.units.values()).filter((u) =>
      u.sourceTeamId === teamId ||
      u.shares.some((s) => s.targetTeamId === teamId && (!s.expiresAt || s.expiresAt > Date.now())),
    );
  }

  /** Search shared contexts by tag. */
  searchByTags(teamId: string, tags: string[]): SharedContextUnit[] {
    return this.listForTeam(teamId).filter((u) => tags.some((t) => u.tags.includes(t)));
  }

  /** Delete a shared context unit. */
  delete(unitId: string): boolean { return this.units.delete(unitId); }

  /** Get statistics. */
  getStats(): { totalUnits: number; totalShares: number } {
    let totalShares = 0;
    for (const u of this.units.values()) totalShares += u.shares.length;
    return { totalUnits: this.units.size, totalShares };
  }

  private hasWriteAccess(unitId: string, userId: string, requestingTeamId: string): boolean {
    const unit = this.units.get(unitId);
    if (!unit) return false;
    if (unit.sourceTeamId === requestingTeamId) return true;
    return unit.shares.some((s) =>
      s.targetTeamId === requestingTeamId && (s.permission === 'write' || s.permission === 'admin'),
    );
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let instance: SharedContextManager | null = null;

export function getSharedContextManager(config?: Partial<SharedContextConfig>): SharedContextManager {
  if (!instance) { instance = new SharedContextManager(config); }
  return instance;
}
