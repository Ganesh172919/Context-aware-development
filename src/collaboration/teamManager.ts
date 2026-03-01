/**
 * Team Manager — Team CRUD, invitation workflows, and role management.
 *
 * Supports multi-tenant team management with roles, permissions, invitations,
 * and team-level billing association.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export type TeamRole = 'owner' | 'admin' | 'member' | 'viewer';
export type InviteStatus = 'pending' | 'accepted' | 'declined' | 'expired';

export interface Team {
  readonly id: string;
  name: string;
  readonly tenantId: string;
  readonly createdAt: number;
  readonly createdBy: string;
  members: TeamMember[];
  settings: TeamSettings;
}

export interface TeamMember {
  readonly userId: string;
  readonly email: string;
  role: TeamRole;
  readonly joinedAt: number;
  readonly invitedBy: string;
}

export interface TeamInvitation {
  readonly id: string;
  readonly teamId: string;
  readonly email: string;
  readonly role: TeamRole;
  readonly invitedBy: string;
  status: InviteStatus;
  readonly createdAt: number;
  readonly expiresAt: number;
}

export interface TeamSettings {
  maxMembers: number;
  contextSharingEnabled: boolean;
  pluginInstallPermission: TeamRole;
  billingTier: string;
}

export interface TeamManagerConfig {
  readonly maxTeamsPerTenant: number;
  readonly inviteExpirationMs: number;
  readonly defaultMaxMembers: number;
}

const DEFAULT_CONFIG: TeamManagerConfig = {
  maxTeamsPerTenant: 50,
  inviteExpirationMs: 7 * 24 * 3600_000, // 7 days
  defaultMaxMembers: 50,
};

// ── Team Manager ───────────────────────────────────────────────────────────

export class TeamManager {
  private readonly config: TeamManagerConfig;
  private readonly teams: Map<string, Team> = new Map();
  private readonly invitations: Map<string, TeamInvitation> = new Map();
  private teamCounter = 0;
  private inviteCounter = 0;

  constructor(config: Partial<TeamManagerConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
  }

  /** Create a new team. */
  createTeam(name: string, tenantId: string, createdBy: string): Team {
    const tenantTeams = Array.from(this.teams.values()).filter((t) => t.tenantId === tenantId);
    if (tenantTeams.length >= this.config.maxTeamsPerTenant) {
      throw new Error(`Tenant '${tenantId}' has reached max teams (${this.config.maxTeamsPerTenant}).`);
    }

    const id = `team_${++this.teamCounter}_${Date.now().toString(36)}`;
    const team: Team = {
      id, name, tenantId, createdAt: Date.now(), createdBy,
      members: [{ userId: createdBy, email: '', role: 'owner', joinedAt: Date.now(), invitedBy: createdBy }],
      settings: {
        maxMembers: this.config.defaultMaxMembers,
        contextSharingEnabled: true,
        pluginInstallPermission: 'admin',
        billingTier: 'free',
      },
    };
    this.teams.set(id, team);
    return team;
  }

  /** Get a team by ID. */
  getTeam(teamId: string): Team | undefined { return this.teams.get(teamId); }

  /** List teams for a tenant. */
  listTeams(tenantId: string): Team[] {
    return Array.from(this.teams.values()).filter((t) => t.tenantId === tenantId);
  }

  /** Update team name. */
  updateTeam(teamId: string, updates: { name?: string; settings?: Partial<TeamSettings> }): Team {
    const team = this.teams.get(teamId);
    if (!team) throw new Error(`Team '${teamId}' not found.`);
    if (updates.name) team.name = updates.name;
    if (updates.settings) Object.assign(team.settings, updates.settings);
    return team;
  }

  /** Delete a team. */
  deleteTeam(teamId: string): boolean { return this.teams.delete(teamId); }

  /** Invite a user to a team. */
  inviteUser(teamId: string, email: string, role: TeamRole, invitedBy: string): TeamInvitation {
    const team = this.teams.get(teamId);
    if (!team) throw new Error(`Team '${teamId}' not found.`);
    if (team.members.length >= team.settings.maxMembers) {
      throw new Error(`Team '${teamId}' is at max capacity (${team.settings.maxMembers}).`);
    }
    if (team.members.some((m) => m.email === email)) {
      throw new Error(`User '${email}' is already a member.`);
    }

    const id = `inv_${++this.inviteCounter}_${Date.now().toString(36)}`;
    const invitation: TeamInvitation = {
      id, teamId, email, role, invitedBy, status: 'pending',
      createdAt: Date.now(), expiresAt: Date.now() + this.config.inviteExpirationMs,
    };
    this.invitations.set(id, invitation);
    return invitation;
  }

  /** Accept an invitation. */
  acceptInvitation(inviteId: string, userId: string): TeamMember {
    const invite = this.invitations.get(inviteId);
    if (!invite) throw new Error(`Invitation '${inviteId}' not found.`);
    if (invite.status !== 'pending') throw new Error(`Invitation is already ${invite.status}.`);
    if (Date.now() > invite.expiresAt) { invite.status = 'expired'; throw new Error('Invitation has expired.'); }

    const team = this.teams.get(invite.teamId);
    if (!team) throw new Error(`Team '${invite.teamId}' no longer exists.`);

    const member: TeamMember = {
      userId, email: invite.email, role: invite.role, joinedAt: Date.now(), invitedBy: invite.invitedBy,
    };
    team.members.push(member);
    invite.status = 'accepted';
    return member;
  }

  /** Decline an invitation. */
  declineInvitation(inviteId: string): void {
    const invite = this.invitations.get(inviteId);
    if (!invite) throw new Error(`Invitation '${inviteId}' not found.`);
    invite.status = 'declined';
  }

  /** Remove a member from a team. */
  removeMember(teamId: string, userId: string): void {
    const team = this.teams.get(teamId);
    if (!team) throw new Error(`Team '${teamId}' not found.`);
    const idx = team.members.findIndex((m) => m.userId === userId);
    if (idx === -1) throw new Error(`User '${userId}' is not a member.`);
    const member = team.members[idx];
    if (!member) throw new Error(`User '${userId}' is not a member.`);
    if (member.role === 'owner') throw new Error('Cannot remove the team owner.');
    team.members.splice(idx, 1);
  }

  /** Update a member's role. */
  updateMemberRole(teamId: string, userId: string, newRole: TeamRole): void {
    const team = this.teams.get(teamId);
    if (!team) throw new Error(`Team '${teamId}' not found.`);
    const member = team.members.find((m) => m.userId === userId);
    if (!member) throw new Error(`User '${userId}' is not a member.`);
    member.role = newRole;
  }

  /** Get pending invitations for a team. */
  getPendingInvitations(teamId: string): TeamInvitation[] {
    return Array.from(this.invitations.values()).filter((i) => i.teamId === teamId && i.status === 'pending');
  }

  /** Get user's teams. */
  getUserTeams(userId: string): Team[] {
    return Array.from(this.teams.values()).filter((t) => t.members.some((m) => m.userId === userId));
  }

  /** Check if user has a specific role or higher in a team. */
  hasPermission(teamId: string, userId: string, minRole: TeamRole): boolean {
    const team = this.teams.get(teamId);
    if (!team) return false;
    const member = team.members.find((m) => m.userId === userId);
    if (!member) return false;
    const hierarchy: TeamRole[] = ['viewer', 'member', 'admin', 'owner'];
    return hierarchy.indexOf(member.role) >= hierarchy.indexOf(minRole);
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let instance: TeamManager | null = null;

export function getTeamManager(config?: Partial<TeamManagerConfig>): TeamManager {
  if (!instance) { instance = new TeamManager(config); }
  return instance;
}
