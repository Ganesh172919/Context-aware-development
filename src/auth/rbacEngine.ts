/**
 * RBAC (Role-Based Access Control) Engine — Fine-grained permission management.
 *
 * Features:
 *   - Role hierarchy with inheritance
 *   - Resource-level permissions
 *   - Dynamic policy evaluation
 *   - Tenant-scoped roles
 *   - Permission caching
 *   - Audit trail for access decisions
 *   - Attribute-based access control (ABAC) extension
 */

export type Permission = string; // e.g. "projects:read", "billing:manage"

export interface Role {
  id: string;
  name: string;
  description: string;
  permissions: Permission[];
  inherits: string[]; // parent role IDs
  tenantId?: string; // null = global role
  isSystem: boolean;
  createdAt: string;
}

export interface PolicyRule {
  id: string;
  resource: string;
  action: string;
  effect: 'allow' | 'deny';
  conditions?: Array<{
    attribute: string;
    operator: 'eq' | 'neq' | 'in' | 'not_in' | 'gt' | 'lt';
    value: unknown;
  }>;
  priority: number;
}

export interface AccessDecision {
  allowed: boolean;
  reason: string;
  matchedRule?: string;
  evaluatedAt: string;
  evaluationMs: number;
}

export interface AccessAuditEntry {
  userId: string;
  tenantId: string;
  resource: string;
  action: string;
  allowed: boolean;
  reason: string;
  timestamp: string;
}

export class RBACEngine {
  private roles = new Map<string, Role>();
  private userRoles = new Map<string, string[]>(); // userId → roleIds
  private policies: PolicyRule[] = [];
  private auditLog: AccessAuditEntry[] = [];
  private permissionCache = new Map<string, { permissions: Set<Permission>; cachedAt: number }>();
  private cacheTtlMs = 60_000;

  constructor() {
    this.registerDefaultRoles();
  }

  // Role management
  createRole(input: Omit<Role, 'createdAt'>): Role {
    const role: Role = { ...input, createdAt: new Date().toISOString() };
    this.roles.set(role.id, role);
    this.clearCache();
    return role;
  }

  getRole(id: string): Role | undefined { return this.roles.get(id); }
  listRoles(tenantId?: string): Role[] {
    return [...this.roles.values()].filter(r => !tenantId || !r.tenantId || r.tenantId === tenantId);
  }

  updateRole(id: string, updates: Partial<Pick<Role, 'permissions' | 'inherits' | 'description'>>): Role {
    const role = this.roles.get(id);
    if (!role) throw new Error(`Role "${id}" not found`);
    if (role.isSystem) throw new Error('Cannot modify system roles');
    Object.assign(role, updates);
    this.clearCache();
    return role;
  }

  deleteRole(id: string): boolean {
    const role = this.roles.get(id);
    if (role?.isSystem) throw new Error('Cannot delete system roles');
    this.clearCache();
    return this.roles.delete(id);
  }

  // User-role assignment
  assignRole(userId: string, roleId: string): void {
    if (!this.roles.has(roleId)) throw new Error(`Role "${roleId}" not found`);
    const roles = this.userRoles.get(userId) ?? [];
    if (!roles.includes(roleId)) roles.push(roleId);
    this.userRoles.set(userId, roles);
    this.permissionCache.delete(userId);
  }

  revokeRole(userId: string, roleId: string): void {
    const roles = this.userRoles.get(userId);
    if (roles) {
      this.userRoles.set(userId, roles.filter(r => r !== roleId));
      this.permissionCache.delete(userId);
    }
  }

  getUserRoles(userId: string): Role[] {
    const roleIds = this.userRoles.get(userId) ?? [];
    return roleIds.map(id => this.roles.get(id)).filter((r): r is Role => !!r);
  }

  // Permission resolution (with inheritance)
  getEffectivePermissions(userId: string): Set<Permission> {
    // Check cache
    const cached = this.permissionCache.get(userId);
    if (cached && Date.now() - cached.cachedAt < this.cacheTtlMs) return cached.permissions;

    const roleIds = this.userRoles.get(userId) ?? [];
    const permissions = new Set<Permission>();
    const visited = new Set<string>();

    const resolve = (roleId: string): void => {
      if (visited.has(roleId)) return;
      visited.add(roleId);
      const role = this.roles.get(roleId);
      if (!role) return;
      for (const perm of role.permissions) permissions.add(perm);
      for (const parentId of role.inherits) resolve(parentId);
    };

    for (const id of roleIds) resolve(id);

    this.permissionCache.set(userId, { permissions, cachedAt: Date.now() });
    return permissions;
  }

  hasPermission(userId: string, permission: Permission): boolean {
    const perms = this.getEffectivePermissions(userId);
    if (perms.has('*')) return true; // Superadmin wildcard
    if (perms.has(permission)) return true;
    // Check wildcard patterns: "projects:*" matches "projects:read"
    const [resource] = permission.split(':');
    return perms.has(`${resource}:*`);
  }

  // Policy-based access control
  addPolicy(rule: PolicyRule): void {
    this.policies.push(rule);
    this.policies.sort((a, b) => b.priority - a.priority);
  }

  removePolicy(ruleId: string): void {
    this.policies = this.policies.filter(r => r.id !== ruleId);
  }

  evaluate(userId: string, tenantId: string, resource: string, action: string, context?: Record<string, unknown>): AccessDecision {
    const start = performance.now();

    // Check explicit deny policies first
    for (const rule of this.policies) {
      if (this.matchPolicy(rule, resource, action, context)) {
        if (rule.effect === 'deny') {
          const decision: AccessDecision = { allowed: false, reason: `Denied by policy "${rule.id}"`, matchedRule: rule.id, evaluatedAt: new Date().toISOString(), evaluationMs: performance.now() - start };
          this.recordAudit(userId, tenantId, resource, action, decision);
          return decision;
        }
      }
    }

    // Check allow by permission
    const permission = `${resource}:${action}`;
    if (this.hasPermission(userId, permission)) {
      const decision: AccessDecision = { allowed: true, reason: 'Granted by role permission', evaluatedAt: new Date().toISOString(), evaluationMs: performance.now() - start };
      this.recordAudit(userId, tenantId, resource, action, decision);
      return decision;
    }

    // Check allow policies
    for (const rule of this.policies) {
      if (this.matchPolicy(rule, resource, action, context) && rule.effect === 'allow') {
        const decision: AccessDecision = { allowed: true, reason: `Allowed by policy "${rule.id}"`, matchedRule: rule.id, evaluatedAt: new Date().toISOString(), evaluationMs: performance.now() - start };
        this.recordAudit(userId, tenantId, resource, action, decision);
        return decision;
      }
    }

    const decision: AccessDecision = { allowed: false, reason: 'No matching permission or policy', evaluatedAt: new Date().toISOString(), evaluationMs: performance.now() - start };
    this.recordAudit(userId, tenantId, resource, action, decision);
    return decision;
  }

  // Audit
  getAuditLog(opts?: { userId?: string; resource?: string; limit?: number }): AccessAuditEntry[] {
    let log = [...this.auditLog];
    if (opts?.userId) log = log.filter(e => e.userId === opts.userId);
    if (opts?.resource) log = log.filter(e => e.resource === opts.resource);
    return log.slice(-(opts?.limit ?? 100)).reverse();
  }

  // Metrics
  getMetrics(): { totalRoles: number; totalUsers: number; totalPolicies: number; cacheHitRate: number } {
    return {
      totalRoles: this.roles.size,
      totalUsers: this.userRoles.size,
      totalPolicies: this.policies.length,
      cacheHitRate: 0,
    };
  }

  // Internals
  private matchPolicy(rule: PolicyRule, resource: string, action: string, context?: Record<string, unknown>): boolean {
    if (rule.resource !== '*' && rule.resource !== resource) return false;
    if (rule.action !== '*' && rule.action !== action) return false;
    if (rule.conditions && context) {
      for (const cond of rule.conditions) {
        const val = context[cond.attribute];
        switch (cond.operator) {
          case 'eq': if (val !== cond.value) return false; break;
          case 'neq': if (val === cond.value) return false; break;
          case 'in': if (!Array.isArray(cond.value) || !(cond.value as unknown[]).includes(val)) return false; break;
          case 'gt': if (typeof val !== 'number' || val <= (cond.value as number)) return false; break;
          case 'lt': if (typeof val !== 'number' || val >= (cond.value as number)) return false; break;
        }
      }
    }
    return true;
  }

  private recordAudit(userId: string, tenantId: string, resource: string, action: string, decision: AccessDecision): void {
    this.auditLog.push({ userId, tenantId, resource, action, allowed: decision.allowed, reason: decision.reason, timestamp: decision.evaluatedAt });
    if (this.auditLog.length > 10_000) this.auditLog.splice(0, this.auditLog.length - 10_000);
  }

  private clearCache(): void { this.permissionCache.clear(); }

  private registerDefaultRoles(): void {
    this.createRole({ id: 'super_admin', name: 'Super Admin', description: 'Full system access', permissions: ['*'], inherits: [], isSystem: true });
    this.createRole({ id: 'admin', name: 'Admin', description: 'Tenant administration', permissions: ['tenants:*', 'users:*', 'billing:*', 'settings:*', 'analytics:read'], inherits: [], isSystem: true });
    this.createRole({ id: 'developer', name: 'Developer', description: 'Development access', permissions: ['projects:*', 'agent:*', 'api_keys:*', 'plugins:read', 'analytics:read'], inherits: [], isSystem: true });
    this.createRole({ id: 'viewer', name: 'Viewer', description: 'Read-only access', permissions: ['projects:read', 'analytics:read', 'plugins:read'], inherits: [], isSystem: true });
    this.createRole({ id: 'billing_admin', name: 'Billing Admin', description: 'Billing management', permissions: ['billing:*', 'usage:read', 'subscriptions:*'], inherits: ['viewer'], isSystem: true });
  }
}

let rbac: RBACEngine | null = null;
export function getRBACEngine(): RBACEngine {
  if (!rbac) rbac = new RBACEngine();
  return rbac;
}
