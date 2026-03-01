/**
 * Role-Based Access Control (RBAC)
 *
 * Defines roles, permissions, and policy evaluation for ContextOS.
 *
 * Roles:
 *   owner    – Full access, billing, team management, danger-zone
 *   admin    – Full access except billing/ownership transfer
 *   member   – Read/write to context, agent runs, plugins
 *   viewer   – Read-only access
 *   api-key  – Scoped programmatic access
 *
 * Permissions are hierarchical: owner > admin > member > viewer.
 */
import { AuthError, ErrorCode } from '../core/errors/appError.js';

// ---------------------------------------------------------------------------
// Permission definitions
// ---------------------------------------------------------------------------

export const Permission = {
  // Context
  CONTEXT_READ: 'context:read',
  CONTEXT_WRITE: 'context:write',
  CONTEXT_DELETE: 'context:delete',
  CONTEXT_SUGGEST: 'context:suggest',

  // Agent
  AGENT_RUN: 'agent:run',
  AGENT_READ: 'agent:read',
  AGENT_CANCEL: 'agent:cancel',

  // Goals / Decisions / Invariants
  GOALS_READ: 'goals:read',
  GOALS_WRITE: 'goals:write',
  DECISIONS_READ: 'decisions:read',
  DECISIONS_WRITE: 'decisions:write',
  INVARIANTS_READ: 'invariants:read',
  INVARIANTS_WRITE: 'invariants:write',

  // Plugins
  PLUGINS_READ: 'plugins:read',
  PLUGINS_INSTALL: 'plugins:install',
  PLUGINS_MANAGE: 'plugins:manage',

  // Analytics
  ANALYTICS_READ: 'analytics:read',
  ANALYTICS_EXPORT: 'analytics:export',

  // Team
  TEAM_READ: 'team:read',
  TEAM_INVITE: 'team:invite',
  TEAM_MANAGE: 'team:manage',

  // Billing
  BILLING_READ: 'billing:read',
  BILLING_MANAGE: 'billing:manage',

  // Admin
  ADMIN_PANEL: 'admin:panel',
  ADMIN_AUDIT_LOG: 'admin:auditLog',
  ADMIN_CONFIG: 'admin:config',

  // API Keys
  API_KEYS_READ: 'apiKeys:read',
  API_KEYS_CREATE: 'apiKeys:create',
  API_KEYS_REVOKE: 'apiKeys:revoke',

  // Bundles
  BUNDLE_EXPORT: 'bundle:export',
  BUNDLE_IMPORT: 'bundle:import',
} as const;

export type PermissionValue = (typeof Permission)[keyof typeof Permission];

// ---------------------------------------------------------------------------
// Roles
// ---------------------------------------------------------------------------

export type Role = 'owner' | 'admin' | 'member' | 'viewer' | 'api-key';

const ROLE_PERMISSIONS: Record<Role, Set<PermissionValue>> = {
  viewer: new Set([
    Permission.CONTEXT_READ,
    Permission.GOALS_READ,
    Permission.DECISIONS_READ,
    Permission.INVARIANTS_READ,
    Permission.PLUGINS_READ,
    Permission.ANALYTICS_READ,
    Permission.AGENT_READ,
    Permission.TEAM_READ,
  ]),

  member: new Set([
    // Inherits viewer
    Permission.CONTEXT_READ,
    Permission.GOALS_READ,
    Permission.DECISIONS_READ,
    Permission.INVARIANTS_READ,
    Permission.PLUGINS_READ,
    Permission.ANALYTICS_READ,
    Permission.AGENT_READ,
    Permission.TEAM_READ,
    // Additional
    Permission.CONTEXT_WRITE,
    Permission.CONTEXT_SUGGEST,
    Permission.AGENT_RUN,
    Permission.AGENT_CANCEL,
    Permission.GOALS_WRITE,
    Permission.DECISIONS_WRITE,
    Permission.INVARIANTS_WRITE,
    Permission.PLUGINS_INSTALL,
    Permission.ANALYTICS_EXPORT,
    Permission.API_KEYS_READ,
    Permission.BUNDLE_EXPORT,
    Permission.BUNDLE_IMPORT,
  ]),

  admin: new Set([
    // Inherits member
    Permission.CONTEXT_READ,
    Permission.CONTEXT_WRITE,
    Permission.CONTEXT_DELETE,
    Permission.CONTEXT_SUGGEST,
    Permission.GOALS_READ,
    Permission.GOALS_WRITE,
    Permission.DECISIONS_READ,
    Permission.DECISIONS_WRITE,
    Permission.INVARIANTS_READ,
    Permission.INVARIANTS_WRITE,
    Permission.PLUGINS_READ,
    Permission.PLUGINS_INSTALL,
    Permission.PLUGINS_MANAGE,
    Permission.ANALYTICS_READ,
    Permission.ANALYTICS_EXPORT,
    Permission.AGENT_READ,
    Permission.AGENT_RUN,
    Permission.AGENT_CANCEL,
    Permission.TEAM_READ,
    Permission.TEAM_INVITE,
    Permission.TEAM_MANAGE,
    Permission.API_KEYS_READ,
    Permission.API_KEYS_CREATE,
    Permission.API_KEYS_REVOKE,
    Permission.BUNDLE_EXPORT,
    Permission.BUNDLE_IMPORT,
    // Admin extras
    Permission.ADMIN_PANEL,
    Permission.ADMIN_AUDIT_LOG,
    Permission.ADMIN_CONFIG,
  ]),

  owner: new Set([
    // All permissions
    ...Object.values(Permission),
  ]),

  'api-key': new Set([
    // Minimal default; actual scopes set per key
    Permission.CONTEXT_READ,
    Permission.AGENT_READ,
  ]),
};

// ---------------------------------------------------------------------------
// User context for authorization
// ---------------------------------------------------------------------------

export interface AuthContext {
  userId: string;
  role: Role;
  teamId?: string;
  /** Extra permissions granted beyond role (e.g., specific API key scopes). */
  extraPermissions?: PermissionValue[];
  /** Permissions explicitly denied (overrides role + extras). */
  deniedPermissions?: PermissionValue[];
}

// ---------------------------------------------------------------------------
// Policy evaluation
// ---------------------------------------------------------------------------

/**
 * Check if the given auth context has a specific permission.
 */
export function hasPermission(ctx: AuthContext, permission: PermissionValue): boolean {
  // Denied takes precedence
  if (ctx.deniedPermissions?.includes(permission)) return false;

  // Check role permissions
  const rolePerms = ROLE_PERMISSIONS[ctx.role];
  if (rolePerms?.has(permission)) return true;

  // Check extra permissions
  if (ctx.extraPermissions?.includes(permission)) return true;

  return false;
}

/**
 * Check if the context has ALL of the specified permissions.
 */
export function hasAllPermissions(ctx: AuthContext, permissions: PermissionValue[]): boolean {
  return permissions.every((p) => hasPermission(ctx, p));
}

/**
 * Check if the context has ANY of the specified permissions.
 */
export function hasAnyPermission(ctx: AuthContext, permissions: PermissionValue[]): boolean {
  return permissions.some((p) => hasPermission(ctx, p));
}

/**
 * Assert a permission — throws AuthError if denied.
 */
export function requirePermission(ctx: AuthContext, permission: PermissionValue): void {
  if (!hasPermission(ctx, permission)) {
    throw new AuthError(`Insufficient permissions: requires '${permission}'`, {
      code: ErrorCode.INSUFFICIENT_PERMISSIONS,
      httpStatus: 403,
      details: { role: ctx.role, requiredPermission: permission },
    });
  }
}

/**
 * Assert all permissions — throws AuthError if any are denied.
 */
export function requireAllPermissions(ctx: AuthContext, permissions: PermissionValue[]): void {
  const missing = permissions.filter((p) => !hasPermission(ctx, p));
  if (missing.length > 0) {
    throw new AuthError(`Insufficient permissions: requires ${missing.join(', ')}`, {
      code: ErrorCode.INSUFFICIENT_PERMISSIONS,
      httpStatus: 403,
      details: { role: ctx.role, missingPermissions: missing },
    });
  }
}

/**
 * Get all permissions for a role.
 */
export function getPermissionsForRole(role: Role): PermissionValue[] {
  return Array.from(ROLE_PERMISSIONS[role] ?? []);
}

/**
 * Check if role A is higher than or equal to role B.
 */
export function isRoleAtLeast(role: Role, minimumRole: Role): boolean {
  const hierarchy: Role[] = ['viewer', 'member', 'admin', 'owner'];
  const roleIndex = hierarchy.indexOf(role);
  const minIndex = hierarchy.indexOf(minimumRole);
  if (roleIndex === -1 || minIndex === -1) return false;
  return roleIndex >= minIndex;
}

// ---------------------------------------------------------------------------
// API Key scope helpers
// ---------------------------------------------------------------------------

export type ApiKeyScope = 'read' | 'write' | 'admin';

const SCOPE_PERMISSIONS: Record<ApiKeyScope, PermissionValue[]> = {
  read: [
    Permission.CONTEXT_READ,
    Permission.GOALS_READ,
    Permission.DECISIONS_READ,
    Permission.INVARIANTS_READ,
    Permission.AGENT_READ,
    Permission.ANALYTICS_READ,
    Permission.PLUGINS_READ,
  ],
  write: [
    Permission.CONTEXT_READ,
    Permission.CONTEXT_WRITE,
    Permission.CONTEXT_SUGGEST,
    Permission.GOALS_READ,
    Permission.GOALS_WRITE,
    Permission.DECISIONS_READ,
    Permission.DECISIONS_WRITE,
    Permission.INVARIANTS_READ,
    Permission.INVARIANTS_WRITE,
    Permission.AGENT_READ,
    Permission.AGENT_RUN,
    Permission.ANALYTICS_READ,
    Permission.PLUGINS_READ,
    Permission.PLUGINS_INSTALL,
    Permission.BUNDLE_EXPORT,
  ],
  admin: [...Object.values(Permission)],
};

/**
 * Build an AuthContext for an API key with a given scope.
 */
export function buildApiKeyContext(
  userId: string,
  scope: ApiKeyScope,
  teamId?: string,
): AuthContext {
  const ctx: AuthContext = {
    userId,
    role: 'api-key',
    extraPermissions: SCOPE_PERMISSIONS[scope],
  };
  if (teamId !== undefined) ctx.teamId = teamId;
  return ctx;
}
