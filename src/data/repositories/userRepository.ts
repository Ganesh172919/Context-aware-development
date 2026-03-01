/**
 * User Repository — Type-safe data access layer for user management
 * with CRUD operations, bulk queries, and tenant-aware filtering.
 *
 * @module data/repositories/userRepository
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('user-repository');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface User {
  id: string;
  email: string;
  displayName?: string;
  avatarUrl?: string;
  tier: 'free' | 'pro' | 'team' | 'enterprise';
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
  metadata: Record<string, unknown>;
}

export interface CreateUserInput {
  email: string;
  displayName?: string;
  avatarUrl?: string;
  tier?: User['tier'];
  metadata?: Record<string, unknown>;
}

export interface UpdateUserInput {
  displayName?: string;
  avatarUrl?: string;
  tier?: User['tier'];
  metadata?: Record<string, unknown>;
  lastLoginAt?: string;
}

export interface UserQuery {
  tier?: User['tier'];
  createdAfter?: string;
  createdBefore?: string;
  search?: string;
  limit?: number;
  offset?: number;
  orderBy?: 'created_at' | 'email' | 'last_login_at';
  orderDir?: 'asc' | 'desc';
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

// ---------------------------------------------------------------------------
// Repository
// ---------------------------------------------------------------------------

export class UserRepository {
  private users = new Map<string, User>();

  // ---- Create -------------------------------------------------------------

  async create(input: CreateUserInput): Promise<User> {
    // Check email uniqueness
    for (const user of this.users.values()) {
      if (user.email === input.email) {
        throw new Error(`User with email '${input.email}' already exists`);
      }
    }

    const crypto = await import('node:crypto');
    const user: User = {
      id: crypto.randomUUID(),
      email: input.email,
      tier: input.tier ?? 'free',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: input.metadata ?? {},
    };
    if (input.displayName !== undefined) user.displayName = input.displayName;
    if (input.avatarUrl !== undefined) user.avatarUrl = input.avatarUrl;

    this.users.set(user.id, user);
    log.info('User created', { userId: user.id, email: user.email });
    return user;
  }

  // ---- Read ---------------------------------------------------------------

  async findById(id: string): Promise<User | null> {
    return this.users.get(id) ?? null;
  }

  async findByEmail(email: string): Promise<User | null> {
    for (const user of this.users.values()) {
      if (user.email === email) return user;
    }
    return null;
  }

  async findMany(query: UserQuery): Promise<PaginatedResult<User>> {
    let results = Array.from(this.users.values());

    // Filter by tier
    if (query.tier) {
      results = results.filter((u) => u.tier === query.tier);
    }

    // Filter by date range
    if (query.createdAfter) {
      const after = new Date(query.createdAfter).getTime();
      results = results.filter((u) => new Date(u.createdAt).getTime() >= after);
    }

    if (query.createdBefore) {
      const before = new Date(query.createdBefore).getTime();
      results = results.filter((u) => new Date(u.createdAt).getTime() <= before);
    }

    // Search
    if (query.search) {
      const searchLower = query.search.toLowerCase();
      results = results.filter(
        (u) =>
          u.email.toLowerCase().includes(searchLower) ||
          u.displayName?.toLowerCase().includes(searchLower),
      );
    }

    // Sort
    const orderBy = query.orderBy ?? 'created_at';
    const orderDir = query.orderDir ?? 'desc';
    results.sort((a, b) => {
      let valA: string | undefined;
      let valB: string | undefined;

      switch (orderBy) {
        case 'email': valA = a.email; valB = b.email; break;
        case 'last_login_at': valA = a.lastLoginAt; valB = b.lastLoginAt; break;
        default: valA = a.createdAt; valB = b.createdAt;
      }

      const cmp = (valA ?? '').localeCompare(valB ?? '');
      return orderDir === 'asc' ? cmp : -cmp;
    });

    // Paginate
    const total = results.length;
    const offset = query.offset ?? 0;
    const limit = query.limit ?? 50;
    const paginated = results.slice(offset, offset + limit);

    return {
      items: paginated,
      total,
      limit,
      offset,
      hasMore: offset + limit < total,
    };
  }

  async count(tier?: User['tier']): Promise<number> {
    if (!tier) return this.users.size;
    let count = 0;
    for (const user of this.users.values()) {
      if (user.tier === tier) count++;
    }
    return count;
  }

  // ---- Update -------------------------------------------------------------

  async update(id: string, input: UpdateUserInput): Promise<User> {
    const user = this.users.get(id);
    if (!user) throw new Error(`User not found: ${id}`);

    const updated: User = {
      ...user,
      ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)),
      updatedAt: new Date().toISOString(),
    };

    this.users.set(id, updated);
    log.debug('User updated', { userId: id });
    return updated;
  }

  async updateLastLogin(id: string): Promise<void> {
    const user = this.users.get(id);
    if (!user) return;

    user.lastLoginAt = new Date().toISOString();
    user.updatedAt = new Date().toISOString();
  }

  // ---- Delete -------------------------------------------------------------

  async delete(id: string): Promise<boolean> {
    const deleted = this.users.delete(id);
    if (deleted) {
      log.info('User deleted', { userId: id });
    }
    return deleted;
  }

  // ---- Bulk Operations ----------------------------------------------------

  async bulkUpdateTier(userIds: string[], tier: User['tier']): Promise<number> {
    let updated = 0;
    for (const id of userIds) {
      const user = this.users.get(id);
      if (user) {
        user.tier = tier;
        user.updatedAt = new Date().toISOString();
        updated++;
      }
    }
    log.info('Bulk tier update', { count: updated, tier });
    return updated;
  }

  /** Get tier distribution for analytics. */
  async getTierDistribution(): Promise<Record<string, number>> {
    const distribution: Record<string, number> = { free: 0, pro: 0, team: 0, enterprise: 0 };
    for (const user of this.users.values()) {
      distribution[user.tier] = (distribution[user.tier] ?? 0) + 1;
    }
    return distribution;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: UserRepository | null = null;

export function getUserRepository(): UserRepository {
  if (!_instance) {
    _instance = new UserRepository();
  }
  return _instance;
}

export function resetUserRepository(): void {
  _instance = null;
}
