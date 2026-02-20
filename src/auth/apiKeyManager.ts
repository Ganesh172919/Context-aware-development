/**
 * API Key Manager
 *
 * Lifecycle management for API keys:
 *  - Create with scoped permissions (read / write / admin)
 *  - Hash before storage (SHA-256, never store plaintext)
 *  - Rotate (create new + revoke old)
 *  - Revoke (mark inactive)
 *  - List active keys per user
 *  - Validate incoming request keys
 *
 * Keys follow the format: cad_<scope>_<random32chars>
 * Only the first 8 chars of the key are stored as a prefix for identification.
 */
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { AuthError, ErrorCode, NotFoundError } from '../core/errors/appError.js';
import { createLogger } from '../core/logging/logger.js';
import type { ApiKeyScope } from './rbac.js';

const log = createLogger('api-key-manager');

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

export const ApiKeyRecordSchema = z.object({
  id: z.string(),
  userId: z.string(),
  name: z.string().min(1).max(100),
  prefix: z.string().length(12),
  hashedKey: z.string(),
  scope: z.enum(['read', 'write', 'admin']),
  status: z.enum(['active', 'revoked', 'expired']),
  createdAt: z.string().datetime(),
  lastUsedAt: z.string().datetime().optional(),
  expiresAt: z.string().datetime().optional(),
  revokedAt: z.string().datetime().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type ApiKeyRecord = z.infer<typeof ApiKeyRecordSchema>;

// ---------------------------------------------------------------------------
// Key generation
// ---------------------------------------------------------------------------

function generateApiKey(scope: ApiKeyScope): string {
  const random = randomBytes(24).toString('base64url');
  return `cad_${scope}_${random}`;
}

function hashApiKey(plainKey: string): string {
  return createHash('sha256').update(plainKey).digest('hex');
}

function keyPrefix(plainKey: string): string {
  return plainKey.slice(0, 12);
}

function generateKeyId(): string {
  return `key_${randomBytes(12).toString('hex')}`;
}

// ---------------------------------------------------------------------------
// In-memory store (replace with database in production)
// ---------------------------------------------------------------------------

export class ApiKeyManager {
  private keys: Map<string, ApiKeyRecord> = new Map();
  private hashIndex: Map<string, string> = new Map(); // hash → id

  /**
   * Create a new API key.
   * Returns the plaintext key (only shown once) and the stored record.
   */
  createKey(options: {
    userId: string;
    name: string;
    scope: ApiKeyScope;
    expiresInMs?: number;
    metadata?: Record<string, unknown>;
  }): { plainKey: string; record: ApiKeyRecord } {
    const plainKey = generateApiKey(options.scope);
    const hash = hashApiKey(plainKey);
    const now = new Date().toISOString();

    const record: ApiKeyRecord = {
      id: generateKeyId(),
      userId: options.userId,
      name: options.name,
      prefix: keyPrefix(plainKey),
      hashedKey: hash,
      scope: options.scope,
      status: 'active',
      createdAt: now,
      expiresAt: options.expiresInMs
        ? new Date(Date.now() + options.expiresInMs).toISOString()
        : undefined,
      metadata: options.metadata,
    };

    this.keys.set(record.id, record);
    this.hashIndex.set(hash, record.id);

    log.info('API key created', {
      keyId: record.id,
      userId: options.userId,
      scope: options.scope,
      prefix: record.prefix,
    });

    return { plainKey, record };
  }

  /**
   * Validate an incoming API key.
   * Returns the key record if valid, or throws AuthError.
   */
  validateKey(plainKey: string): ApiKeyRecord {
    const hash = hashApiKey(plainKey);
    const keyId = this.hashIndex.get(hash);

    if (!keyId) {
      throw new AuthError('Invalid API key', {
        code: ErrorCode.INVALID_API_KEY,
        httpStatus: 401,
      });
    }

    const record = this.keys.get(keyId);
    if (!record) {
      throw new AuthError('Invalid API key', {
        code: ErrorCode.INVALID_API_KEY,
        httpStatus: 401,
      });
    }

    if (record.status === 'revoked') {
      throw new AuthError('API key has been revoked', {
        code: ErrorCode.INVALID_API_KEY,
        httpStatus: 401,
      });
    }

    if (record.status === 'expired') {
      throw new AuthError('API key has expired', {
        code: ErrorCode.SESSION_EXPIRED,
        httpStatus: 401,
      });
    }

    if (record.expiresAt && new Date(record.expiresAt) < new Date()) {
      record.status = 'expired';
      throw new AuthError('API key has expired', {
        code: ErrorCode.SESSION_EXPIRED,
        httpStatus: 401,
      });
    }

    // Update last used timestamp
    record.lastUsedAt = new Date().toISOString();

    return record;
  }

  /**
   * Revoke an API key by ID.
   */
  revokeKey(keyId: string, userId: string): void {
    const record = this.keys.get(keyId);
    if (!record) {
      throw new NotFoundError('ApiKey', keyId);
    }

    if (record.userId !== userId) {
      throw new AuthError('Cannot revoke another user\'s API key', {
        code: ErrorCode.FORBIDDEN,
        httpStatus: 403,
      });
    }

    record.status = 'revoked';
    record.revokedAt = new Date().toISOString();

    log.info('API key revoked', { keyId, userId });
  }

  /**
   * Rotate a key: create a new one with the same scope, revoke the old one.
   */
  rotateKey(
    keyId: string,
    userId: string,
  ): { plainKey: string; record: ApiKeyRecord } {
    const oldRecord = this.keys.get(keyId);
    if (!oldRecord) {
      throw new NotFoundError('ApiKey', keyId);
    }

    if (oldRecord.userId !== userId) {
      throw new AuthError('Cannot rotate another user\'s API key', {
        code: ErrorCode.FORBIDDEN,
        httpStatus: 403,
      });
    }

    // Create replacement
    const result = this.createKey({
      userId,
      name: `${oldRecord.name} (rotated)`,
      scope: oldRecord.scope,
      metadata: { rotatedFrom: keyId, ...oldRecord.metadata },
    });

    // Revoke old
    this.revokeKey(keyId, userId);

    log.info('API key rotated', {
      oldKeyId: keyId,
      newKeyId: result.record.id,
      userId,
    });

    return result;
  }

  /**
   * List active keys for a user (never returns the hash).
   */
  listKeys(userId: string): Array<Omit<ApiKeyRecord, 'hashedKey'>> {
    const results: Array<Omit<ApiKeyRecord, 'hashedKey'>> = [];
    for (const record of this.keys.values()) {
      if (record.userId === userId) {
        const { hashedKey: _, ...safe } = record;
        results.push(safe);
      }
    }
    return results.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }

  /**
   * Get a single key record by ID (without hash).
   */
  getKey(keyId: string): Omit<ApiKeyRecord, 'hashedKey'> | undefined {
    const record = this.keys.get(keyId);
    if (!record) return undefined;
    const { hashedKey: _, ...safe } = record;
    return safe;
  }

  /**
   * Count active keys for a user.
   */
  countActiveKeys(userId: string): number {
    let count = 0;
    for (const record of this.keys.values()) {
      if (record.userId === userId && record.status === 'active') count++;
    }
    return count;
  }

  /**
   * Cleanup expired keys (call periodically).
   */
  cleanupExpired(): number {
    let cleaned = 0;
    const now = new Date();
    for (const record of this.keys.values()) {
      if (record.status === 'active' && record.expiresAt && new Date(record.expiresAt) < now) {
        record.status = 'expired';
        cleaned++;
      }
    }
    if (cleaned > 0) {
      log.info('Cleaned up expired API keys', { count: cleaned });
    }
    return cleaned;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ApiKeyManager | null = null;

export function getApiKeyManager(): ApiKeyManager {
  if (!_instance) {
    _instance = new ApiKeyManager();
  }
  return _instance;
}

export function resetApiKeyManager(): void {
  _instance = null;
}
