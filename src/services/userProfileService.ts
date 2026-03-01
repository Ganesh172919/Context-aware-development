/**
 * User Profile Service — User preferences, notification settings, and team membership.
 *
 * Features:
 *   - User profile CRUD with preference management
 *   - Notification channel configuration
 *   - API key lifecycle management (create, rotate, revoke)
 *   - Team membership and permission delegation
 *   - Activity tracking and usage summary
 *   - Profile data export for GDPR compliance
 */

import { randomUUID } from 'node:crypto';
import * as crypto from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('user-profile-service');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
  avatarUrl?: string;
  timezone: string;
  locale: string;
  preferences: UserPreferences;
  notificationSettings: NotificationSettings;
  apiKeys: ApiKeyRecord[];
  teamMemberships: TeamMembership[];
  activitySummary: ActivitySummary;
  status: 'active' | 'inactive' | 'suspended';
  createdAt: string;
  updatedAt: string;
  lastActiveAt?: string;
  metadata: Record<string, unknown>;
}

export interface UserPreferences {
  theme: 'light' | 'dark' | 'system';
  editorFontSize: number;
  defaultModel: string;
  autoSave: boolean;
  codeStyle: 'standard' | 'compact' | 'verbose';
  defaultLanguage: string;
  maxConcurrentRuns: number;
  showRunNotifications: boolean;
  enableTelemetry: boolean;
}

export interface NotificationSettings {
  email: boolean;
  inApp: boolean;
  webhook: boolean;
  webhookUrl?: string;
  channels: NotificationChannel[];
  quietHours?: { start: string; end: string; timezone: string };
  digestFrequency: 'realtime' | 'hourly' | 'daily' | 'weekly';
}

export interface NotificationChannel {
  id: string;
  type: 'email' | 'slack' | 'webhook' | 'in_app';
  target: string; // email address, webhook URL, Slack channel, etc.
  enabled: boolean;
  events: string[]; // event types to subscribe to
}

export interface ApiKeyRecord {
  id: string;
  userId: string;
  name: string;
  keyPrefix: string; // first 8 chars for identification
  keyHash: string;   // SHA-256 hash of full key
  scopes: string[];
  rateLimit: number; // requests per minute
  expiresAt?: string;
  lastUsedAt?: string;
  usageCount: number;
  status: 'active' | 'revoked' | 'expired';
  createdAt: string;
  revokedAt?: string;
}

export interface TeamMembership {
  teamId: string;
  teamName: string;
  role: 'owner' | 'admin' | 'member' | 'viewer';
  joinedAt: string;
  permissions: string[];
}

export interface ActivitySummary {
  totalLogins: number;
  totalAgentRuns: number;
  totalApiCalls: number;
  tokensConsumed: number;
  projectsOwned: number;
  lastLoginAt?: string;
  lastRunAt?: string;
}

export interface CreateProfileRequest {
  email: string;
  displayName: string;
  avatarUrl?: string;
  timezone?: string;
  locale?: string;
  preferences?: Partial<UserPreferences>;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'system',
  editorFontSize: 14,
  defaultModel: 'gpt-4',
  autoSave: true,
  codeStyle: 'standard',
  defaultLanguage: 'typescript',
  maxConcurrentRuns: 3,
  showRunNotifications: true,
  enableTelemetry: true,
};

const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  email: true,
  inApp: true,
  webhook: false,
  channels: [],
  digestFrequency: 'daily',
};

// ---------------------------------------------------------------------------
// User Profile Service
// ---------------------------------------------------------------------------

export class UserProfileService {
  private readonly profiles = new Map<string, UserProfile>();
  private readonly emailIndex = new Map<string, string>(); // email → userId

  // ─── Profile CRUD ─────────────────────────────────────────────────────────

  createProfile(request: CreateProfileRequest): UserProfile {
    if (this.emailIndex.has(request.email)) {
      throw new Error(`Profile already exists for email '${request.email}'`);
    }

    const profile: UserProfile = {
      id: `user_${randomUUID().slice(0, 12)}`,
      email: request.email,
      displayName: request.displayName,
      timezone: request.timezone ?? 'UTC',
      locale: request.locale ?? 'en-US',
      preferences: { ...DEFAULT_PREFERENCES, ...request.preferences },
      notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS },
      apiKeys: [],
      teamMemberships: [],
      activitySummary: {
        totalLogins: 0,
        totalAgentRuns: 0,
        totalApiCalls: 0,
        tokensConsumed: 0,
        projectsOwned: 0,
      },
      status: 'active',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: {},
    };
    if (request.avatarUrl !== undefined) profile.avatarUrl = request.avatarUrl;

    this.profiles.set(profile.id, profile);
    this.emailIndex.set(request.email, profile.id);

    log.info('User profile created', { userId: profile.id, email: request.email });
    return profile;
  }

  updateProfile(userId: string, updates: {
    displayName?: string;
    avatarUrl?: string;
    timezone?: string;
    locale?: string;
    metadata?: Record<string, unknown>;
  }): UserProfile {
    const profile = this.getProfileOrThrow(userId);

    if (updates.displayName !== undefined) profile.displayName = updates.displayName;
    if (updates.avatarUrl !== undefined) profile.avatarUrl = updates.avatarUrl;
    if (updates.timezone !== undefined) profile.timezone = updates.timezone;
    if (updates.locale !== undefined) profile.locale = updates.locale;
    if (updates.metadata !== undefined) Object.assign(profile.metadata, updates.metadata);
    profile.updatedAt = new Date().toISOString();

    log.info('User profile updated', { userId });
    return profile;
  }

  updatePreferences(userId: string, updates: Partial<UserPreferences>): UserPreferences {
    const profile = this.getProfileOrThrow(userId);
    Object.assign(profile.preferences, updates);
    profile.updatedAt = new Date().toISOString();
    log.info('User preferences updated', { userId });
    return profile.preferences;
  }

  updateNotificationSettings(userId: string, updates: Partial<NotificationSettings>): NotificationSettings {
    const profile = this.getProfileOrThrow(userId);
    Object.assign(profile.notificationSettings, updates);
    profile.updatedAt = new Date().toISOString();
    log.info('Notification settings updated', { userId });
    return profile.notificationSettings;
  }

  // ─── API Key Management ───────────────────────────────────────────────────

  createApiKey(userId: string, name: string, scopes: string[], options?: {
    rateLimit?: number;
    expiresInDays?: number;
  }): { apiKey: string; record: ApiKeyRecord } {
    const profile = this.getProfileOrThrow(userId);

    // Generate a secure API key
    const rawKey = `cad_${crypto.randomBytes(32).toString('base64url')}`;
    const keyPrefix = rawKey.slice(0, 12);
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');

    const record: ApiKeyRecord = {
      id: `key_${randomUUID().slice(0, 8)}`,
      userId,
      name,
      keyPrefix,
      keyHash,
      scopes,
      rateLimit: options?.rateLimit ?? 60,
      usageCount: 0,
      status: 'active',
      createdAt: new Date().toISOString(),
    };
    if (options?.expiresInDays !== undefined) {
      record.expiresAt = new Date(Date.now() + options.expiresInDays * 24 * 60 * 60 * 1000).toISOString();
    }

    profile.apiKeys.push(record);
    profile.updatedAt = new Date().toISOString();

    log.info('API key created', { userId, keyId: record.id, name });
    return { apiKey: rawKey, record };
  }

  rotateApiKey(userId: string, keyId: string): { apiKey: string; record: ApiKeyRecord } {
    const profile = this.getProfileOrThrow(userId);
    const existingKey = profile.apiKeys.find(k => k.id === keyId);
    if (!existingKey) throw new Error(`API key '${keyId}' not found`);

    // Revoke old key
    existingKey.status = 'revoked';
    existingKey.revokedAt = new Date().toISOString();

    // Create new key with same configuration
    return this.createApiKey(userId, existingKey.name, existingKey.scopes, {
      rateLimit: existingKey.rateLimit,
    });
  }

  revokeApiKey(userId: string, keyId: string): void {
    const profile = this.getProfileOrThrow(userId);
    const key = profile.apiKeys.find(k => k.id === keyId);
    if (!key) throw new Error(`API key '${keyId}' not found`);
    key.status = 'revoked';
    key.revokedAt = new Date().toISOString();
    profile.updatedAt = new Date().toISOString();
    log.info('API key revoked', { userId, keyId });
  }

  validateApiKey(rawKey: string): { valid: boolean; userId?: string; scopes?: string[]; keyId?: string } {
    const keyHash = crypto.createHash('sha256').update(rawKey).digest('hex');

    for (const profile of this.profiles.values()) {
      for (const key of profile.apiKeys) {
        if (key.keyHash === keyHash) {
          if (key.status !== 'active') return { valid: false };
          if (key.expiresAt && new Date(key.expiresAt) < new Date()) {
            key.status = 'expired';
            return { valid: false };
          }
          key.usageCount++;
          key.lastUsedAt = new Date().toISOString();
          return { valid: true, userId: profile.id, scopes: key.scopes, keyId: key.id };
        }
      }
    }

    return { valid: false };
  }

  // ─── Notification Channels ────────────────────────────────────────────────

  addNotificationChannel(userId: string, channel: Omit<NotificationChannel, 'id'>): NotificationChannel {
    const profile = this.getProfileOrThrow(userId);
    const newChannel: NotificationChannel = {
      ...channel,
      id: `ch_${randomUUID().slice(0, 8)}`,
    };
    profile.notificationSettings.channels.push(newChannel);
    profile.updatedAt = new Date().toISOString();
    log.info('Notification channel added', { userId, channelId: newChannel.id, type: channel.type });
    return newChannel;
  }

  removeNotificationChannel(userId: string, channelId: string): void {
    const profile = this.getProfileOrThrow(userId);
    const idx = profile.notificationSettings.channels.findIndex(c => c.id === channelId);
    if (idx === -1) throw new Error(`Notification channel '${channelId}' not found`);
    profile.notificationSettings.channels.splice(idx, 1);
    profile.updatedAt = new Date().toISOString();
  }

  // ─── Team Membership ──────────────────────────────────────────────────────

  addTeamMembership(userId: string, membership: TeamMembership): void {
    const profile = this.getProfileOrThrow(userId);
    if (profile.teamMemberships.some(m => m.teamId === membership.teamId)) {
      throw new Error(`User already a member of team '${membership.teamId}'`);
    }
    profile.teamMemberships.push(membership);
    profile.updatedAt = new Date().toISOString();
  }

  removeTeamMembership(userId: string, teamId: string): void {
    const profile = this.getProfileOrThrow(userId);
    const idx = profile.teamMemberships.findIndex(m => m.teamId === teamId);
    if (idx === -1) return;
    profile.teamMemberships.splice(idx, 1);
    profile.updatedAt = new Date().toISOString();
  }

  // ─── Activity ─────────────────────────────────────────────────────────────

  recordActivity(userId: string, activity: Partial<ActivitySummary>): void {
    const profile = this.profiles.get(userId);
    if (!profile) return;

    if (activity.totalLogins !== undefined) profile.activitySummary.totalLogins += activity.totalLogins;
    if (activity.totalAgentRuns !== undefined) profile.activitySummary.totalAgentRuns += activity.totalAgentRuns;
    if (activity.totalApiCalls !== undefined) profile.activitySummary.totalApiCalls += activity.totalApiCalls;
    if (activity.tokensConsumed !== undefined) profile.activitySummary.tokensConsumed += activity.tokensConsumed;
    if (activity.lastLoginAt !== undefined) profile.activitySummary.lastLoginAt = activity.lastLoginAt;
    if (activity.lastRunAt !== undefined) profile.activitySummary.lastRunAt = activity.lastRunAt;

    profile.lastActiveAt = new Date().toISOString();
  }

  // ─── Data Export (GDPR) ───────────────────────────────────────────────────

  exportProfileData(userId: string): {
    profile: Omit<UserProfile, 'apiKeys'>;
    apiKeysSummary: { id: string; name: string; status: string; createdAt: string }[];
    exportedAt: string;
  } {
    const profile = this.getProfileOrThrow(userId);
    const { apiKeys, ...safeProfile } = profile;
    return {
      profile: safeProfile,
      apiKeysSummary: apiKeys.map(k => ({ id: k.id, name: k.name, status: k.status, createdAt: k.createdAt })),
      exportedAt: new Date().toISOString(),
    };
  }

  // ─── Query ────────────────────────────────────────────────────────────────

  getProfile(userId: string): UserProfile | undefined {
    return this.profiles.get(userId);
  }

  getProfileByEmail(email: string): UserProfile | undefined {
    const userId = this.emailIndex.get(email);
    return userId ? this.profiles.get(userId) : undefined;
  }

  listProfiles(filter?: { status?: UserProfile['status'] }): UserProfile[] {
    let result = [...this.profiles.values()];
    if (filter?.status) result = result.filter(p => p.status === filter.status);
    return result;
  }

  getMetrics(): {
    totalUsers: number;
    activeUsers: number;
    totalApiKeys: number;
    activeApiKeys: number;
  } {
    let activeUsers = 0;
    let totalApiKeys = 0;
    let activeApiKeys = 0;

    for (const p of this.profiles.values()) {
      if (p.status === 'active') activeUsers++;
      totalApiKeys += p.apiKeys.length;
      activeApiKeys += p.apiKeys.filter(k => k.status === 'active').length;
    }

    return { totalUsers: this.profiles.size, activeUsers, totalApiKeys, activeApiKeys };
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private getProfileOrThrow(userId: string): UserProfile {
    const profile = this.profiles.get(userId);
    if (!profile) throw new Error(`User profile '${userId}' not found`);
    return profile;
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: UserProfileService | null = null;

export function getUserProfileService(): UserProfileService {
  if (!_instance) _instance = new UserProfileService();
  return _instance;
}

export function resetUserProfileService(): void {
  _instance = null;
}
