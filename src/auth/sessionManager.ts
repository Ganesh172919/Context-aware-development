/**
 * Session Manager
 *
 * Manages user sessions for the cloud web application:
 *  - JWT-based session tokens
 *  - Session creation, validation, refresh, and revocation
 *  - Concurrent session limits per tier
 *  - Activity tracking
 *  - Automatic expiry cleanup
 */
import { randomBytes, createHmac } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
import { AuthError, ErrorCode } from '../core/errors/appError.js';

const log = createLogger('session-manager');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Session {
  id: string;
  userId: string;
  token: string;
  refreshToken: string;
  createdAt: string;
  expiresAt: string;
  lastActivityAt: string;
  ip?: string;
  userAgent?: string;
  revoked: boolean;
}

export interface SessionConfig {
  tokenTtlMs: number;
  refreshTokenTtlMs: number;
  maxConcurrentSessions: number;
  cleanupIntervalMs: number;
  secret: string;
}

const DEFAULT_CONFIG: SessionConfig = {
  tokenTtlMs: 3_600_000,             // 1 hour
  refreshTokenTtlMs: 604_800_000,    // 7 days
  maxConcurrentSessions: 5,
  cleanupIntervalMs: 300_000,        // 5 minutes
  secret: 'change-me-in-production',
};

// ---------------------------------------------------------------------------
// Session Manager
// ---------------------------------------------------------------------------

export class SessionManager {
  private sessions: Map<string, Session> = new Map();
  private userSessions: Map<string, Set<string>> = new Map();
  private config: SessionConfig;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(config?: Partial<SessionConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /**
   * Start automatic session cleanup.
   */
  start(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => this.cleanup(), this.config.cleanupIntervalMs);
    if (this.cleanupTimer.unref) this.cleanupTimer.unref();
  }

  /**
   * Stop cleanup timer.
   */
  stop(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }

  /**
   * Create a new session for a user.
   */
  createSession(
    userId: string,
    metadata?: { ip?: string; userAgent?: string },
  ): Session {
    // Enforce concurrent session limit
    const existing = this.userSessions.get(userId) ?? new Set();
    if (existing.size >= this.config.maxConcurrentSessions) {
      // Revoke oldest session
      const oldestId = existing.values().next().value;
      if (oldestId) this.revokeSession(oldestId);
    }

    const now = new Date();
    const session: Session = {
      id: randomBytes(16).toString('hex'),
      userId,
      token: this.generateToken(userId),
      refreshToken: randomBytes(32).toString('hex'),
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + this.config.tokenTtlMs).toISOString(),
      lastActivityAt: now.toISOString(),
      revoked: false,
    };
    if (metadata?.ip !== undefined) session.ip = metadata.ip;
    if (metadata?.userAgent !== undefined) session.userAgent = metadata.userAgent;

    this.sessions.set(session.id, session);

    // Track user → sessions mapping
    if (!this.userSessions.has(userId)) {
      this.userSessions.set(userId, new Set());
    }
    this.userSessions.get(userId)!.add(session.id);

    log.info('Session created', { sessionId: session.id, userId });
    return session;
  }

  /**
   * Validate a session token. Returns the session if valid.
   */
  validateToken(token: string): Session | null {
    for (const session of this.sessions.values()) {
      if (session.token === token && !session.revoked) {
        // Check expiry
        if (new Date(session.expiresAt) < new Date()) {
          log.debug('Session expired', { sessionId: session.id });
          return null;
        }

        // Update activity timestamp
        session.lastActivityAt = new Date().toISOString();
        return session;
      }
    }
    return null;
  }

  /**
   * Refresh a session using the refresh token.
   */
  refreshSession(refreshToken: string): Session | null {
    for (const session of this.sessions.values()) {
      if (session.refreshToken === refreshToken && !session.revoked) {
        // Check refresh token hasn't expired
        const refreshExpiry = new Date(session.createdAt).getTime() + this.config.refreshTokenTtlMs;
        if (Date.now() > refreshExpiry) {
          log.debug('Refresh token expired', { sessionId: session.id });
          return null;
        }

        // Generate new tokens
        session.token = this.generateToken(session.userId);
        session.refreshToken = randomBytes(32).toString('hex');
        session.expiresAt = new Date(Date.now() + this.config.tokenTtlMs).toISOString();
        session.lastActivityAt = new Date().toISOString();

        log.debug('Session refreshed', { sessionId: session.id });
        return session;
      }
    }
    return null;
  }

  /**
   * Revoke a specific session.
   */
  revokeSession(sessionId: string): boolean {
    const session = this.sessions.get(sessionId);
    if (!session) return false;

    session.revoked = true;
    this.sessions.delete(sessionId);

    const userSet = this.userSessions.get(session.userId);
    if (userSet) {
      userSet.delete(sessionId);
      if (userSet.size === 0) this.userSessions.delete(session.userId);
    }

    log.info('Session revoked', { sessionId, userId: session.userId });
    return true;
  }

  /**
   * Revoke all sessions for a user (e.g., password change, security lockout).
   */
  revokeAllUserSessions(userId: string): number {
    const sessionIds = this.userSessions.get(userId);
    if (!sessionIds) return 0;

    let count = 0;
    for (const sessionId of sessionIds) {
      const session = this.sessions.get(sessionId);
      if (session) {
        session.revoked = true;
        this.sessions.delete(sessionId);
        count++;
      }
    }

    this.userSessions.delete(userId);
    log.info('All user sessions revoked', { userId, count });
    return count;
  }

  /**
   * Get session by ID.
   */
  getSession(sessionId: string): Session | undefined {
    return this.sessions.get(sessionId);
  }

  /**
   * List active sessions for a user.
   */
  getUserSessions(userId: string): Session[] {
    const sessionIds = this.userSessions.get(userId);
    if (!sessionIds) return [];

    return Array.from(sessionIds)
      .map((id) => this.sessions.get(id))
      .filter((s): s is Session => s !== undefined && !s.revoked);
  }

  /**
   * Get total active session count.
   */
  get activeCount(): number {
    return this.sessions.size;
  }

  // -----------------------------------------------------------------------
  // Internal
  // -----------------------------------------------------------------------

  private generateToken(userId: string): string {
    const payload = `${userId}.${Date.now()}.${randomBytes(8).toString('hex')}`;
    const signature = createHmac('sha256', this.config.secret).update(payload).digest('hex');
    return `${Buffer.from(payload).toString('base64url')}.${signature}`;
  }

  private cleanup(): void {
    const now = new Date();
    let cleaned = 0;

    for (const [id, session] of this.sessions) {
      if (session.revoked || new Date(session.expiresAt) < now) {
        this.sessions.delete(id);

        const userSet = this.userSessions.get(session.userId);
        if (userSet) {
          userSet.delete(id);
          if (userSet.size === 0) this.userSessions.delete(session.userId);
        }

        cleaned++;
      }
    }

    if (cleaned > 0) {
      log.debug('Expired sessions cleaned up', { count: cleaned });
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: SessionManager | null = null;

export function getSessionManager(config?: Partial<SessionConfig>): SessionManager {
  if (!_instance) {
    _instance = new SessionManager(config);
  }
  return _instance;
}

export function resetSessionManager(): void {
  _instance?.stop();
  _instance = null;
}
