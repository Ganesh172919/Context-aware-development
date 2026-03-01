/**
 * Organization Hierarchy — Multi-tenant organization and team management
 * with role-based membership and invitation workflows.
 * @module auth/orgHierarchy
 */

import { createLogger } from '../core/logging/logger.js';

const log = createLogger('org-hierarchy');

export type OrgRole = 'owner' | 'admin' | 'member' | 'viewer';

export interface Organization {
  id: string;
  name: string;
  slug: string;
  ownerId: string;
  tier: 'free' | 'pro' | 'team' | 'enterprise';
  createdAt: string;
  settings: Record<string, unknown>;
}

export interface OrgMember {
  orgId: string;
  userId: string;
  role: OrgRole;
  joinedAt: string;
  invitedBy?: string;
}

export interface OrgInvitation {
  id: string;
  orgId: string;
  email: string;
  role: OrgRole;
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
  acceptedAt?: string;
  status: 'pending' | 'accepted' | 'expired' | 'revoked';
}

export class OrgHierarchy {
  private orgs = new Map<string, Organization>();
  private members = new Map<string, OrgMember[]>();
  private invitations: OrgInvitation[] = [];
  private counter = 0;

  async createOrg(input: { name: string; slug: string; ownerId: string; tier?: Organization['tier'] }): Promise<Organization> {
    for (const org of this.orgs.values()) {
      if (org.slug === input.slug) throw new Error(`Organization slug '${input.slug}' already exists`);
    }

    const crypto = await import('node:crypto');
    const org: Organization = {
      id: crypto.randomUUID(),
      name: input.name,
      slug: input.slug,
      ownerId: input.ownerId,
      tier: input.tier ?? 'free',
      createdAt: new Date().toISOString(),
      settings: {},
    };

    this.orgs.set(org.id, org);
    this.members.set(org.id, [{ orgId: org.id, userId: input.ownerId, role: 'owner', joinedAt: org.createdAt }]);
    log.info('Organization created', { orgId: org.id, name: org.name });
    return org;
  }

  async addMember(orgId: string, userId: string, role: OrgRole, invitedBy?: string): Promise<OrgMember> {
    const org = this.orgs.get(orgId);
    if (!org) throw new Error(`Organization not found: ${orgId}`);

    const orgMembers = this.members.get(orgId) ?? [];
    if (orgMembers.some(m => m.userId === userId)) throw new Error('User is already a member');

    const member: OrgMember = { orgId, userId, role, joinedAt: new Date().toISOString() };
    if (invitedBy !== undefined) member.invitedBy = invitedBy;
    orgMembers.push(member);
    this.members.set(orgId, orgMembers);
    log.info('Member added', { orgId, userId, role });
    return member;
  }

  async removeMember(orgId: string, userId: string): Promise<boolean> {
    const orgMembers = this.members.get(orgId);
    if (!orgMembers) return false;

    const org = this.orgs.get(orgId);
    if (org?.ownerId === userId) throw new Error('Cannot remove organization owner');

    const idx = orgMembers.findIndex(m => m.userId === userId);
    if (idx < 0) return false;

    orgMembers.splice(idx, 1);
    log.info('Member removed', { orgId, userId });
    return true;
  }

  async updateMemberRole(orgId: string, userId: string, role: OrgRole): Promise<OrgMember> {
    const orgMembers = this.members.get(orgId) ?? [];
    const member = orgMembers.find(m => m.userId === userId);
    if (!member) throw new Error('Member not found');

    member.role = role;
    log.info('Member role updated', { orgId, userId, role });
    return member;
  }

  async createInvitation(orgId: string, email: string, role: OrgRole, invitedBy: string): Promise<OrgInvitation> {
    const invite: OrgInvitation = {
      id: `inv_${++this.counter}`,
      orgId,
      email,
      role,
      invitedBy,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      status: 'pending',
    };
    this.invitations.push(invite);
    log.info('Invitation created', { orgId, email, role });
    return invite;
  }

  async acceptInvitation(inviteId: string, userId: string): Promise<OrgMember> {
    const invite = this.invitations.find(i => i.id === inviteId);
    if (!invite || invite.status !== 'pending') throw new Error('Invalid invitation');
    if (new Date(invite.expiresAt) < new Date()) { invite.status = 'expired'; throw new Error('Invitation expired'); }

    invite.status = 'accepted';
    invite.acceptedAt = new Date().toISOString();
    return this.addMember(invite.orgId, userId, invite.role, invite.invitedBy);
  }

  getOrg(id: string): Organization | undefined { return this.orgs.get(id); }
  getOrgBySlug(slug: string): Organization | undefined { for (const o of this.orgs.values()) if (o.slug === slug) return o; return undefined; }
  getMembers(orgId: string): OrgMember[] { return this.members.get(orgId) ?? []; }
  getUserOrgs(userId: string): Organization[] {
    const result: Organization[] = [];
    for (const [orgId, orgMembers] of this.members) {
      if (orgMembers.some(m => m.userId === userId)) {
        const org = this.orgs.get(orgId);
        if (org) result.push(org);
      }
    }
    return result;
  }
  getMemberRole(orgId: string, userId: string): OrgRole | null {
    return this.members.get(orgId)?.find(m => m.userId === userId)?.role ?? null;
  }
  hasPermission(orgId: string, userId: string, minRole: OrgRole): boolean {
    const roleHierarchy: OrgRole[] = ['viewer', 'member', 'admin', 'owner'];
    const userRole = this.getMemberRole(orgId, userId);
    if (!userRole) return false;
    return roleHierarchy.indexOf(userRole) >= roleHierarchy.indexOf(minRole);
  }
}

let _instance: OrgHierarchy | null = null;
export function getOrgHierarchy(): OrgHierarchy { if (!_instance) _instance = new OrgHierarchy(); return _instance; }
