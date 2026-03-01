import { createLogger } from '../core/logging/logger.js';

const log = createLogger('viral-loop');

export type RewardType = 'credits' | 'cash' | 'tokens';

export interface ReferralProgram {
  id: string;
  name: string;
  active: boolean;
  rewardType: RewardType;
  referrerReward: number;
  refereeReward: number;
  maxRewardsPerUser: number;
}

export interface ReferralLink {
  id: string;
  programId: string;
  referrerUserId: string;
  code: string;
  url: string;
  createdAt: string;
  clicks: number;
  signups: number;
}

export interface GrowthActivity {
  id: string;
  userId: string;
  type: 'referral_link_created' | 'referral_click' | 'referral_signup' | 'active_session';
  occurredAt: string;
  metadata: Record<string, unknown>;
}

export interface LeaderboardEntry {
  userId: string;
  referrals: number;
  clicks: number;
  linksCreated: number;
}

export interface FunnelAnalytics {
  linksCreated: number;
  clicks: number;
  signups: number;
  clickThroughRate: number;
  signupRate: number;
}

export interface GrowthMetrics {
  totalUsers: number;
  activeUsers7d: number;
  referralPrograms: number;
  referralLinks: number;
  funnel: FunnelAnalytics;
}

function randomCode(len = 10): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)]!;
  return out;
}

export class ViralLoopEngine {
  private programs = new Map<string, ReferralProgram>();
  private links = new Map<string, ReferralLink>();
  private activities: GrowthActivity[] = [];

  createProgram(program: ReferralProgram): void {
    this.programs.set(program.id, program);
    log.info('Referral program created', { id: program.id, active: program.active });
  }

  getProgram(programId: string): ReferralProgram | undefined {
    return this.programs.get(programId);
  }

  listPrograms(): ReferralProgram[] {
    return [...this.programs.values()];
  }

  createReferralLink(userId: string, programId: string): ReferralLink {
    const program = this.programs.get(programId);
    if (!program || !program.active) throw new Error(`Referral program "${programId}" is not active`);

    const code = randomCode(12);
    const link: ReferralLink = {
      id: `rfl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      programId,
      referrerUserId: userId,
      code,
      url: `https://contextos.dev/r/${code}`,
      createdAt: new Date().toISOString(),
      clicks: 0,
      signups: 0,
    };
    this.links.set(link.id, link);
    this.recordActivity(userId, { type: 'referral_link_created', metadata: { programId, linkId: link.id } });
    return link;
  }

  recordClick(code: string): void {
    const link = [...this.links.values()].find((l) => l.code === code);
    if (!link) return;
    link.clicks++;
    this.recordActivity(link.referrerUserId, { type: 'referral_click', metadata: { linkId: link.id } });
  }

  recordSignup(code: string, refereeUserId: string): void {
    const link = [...this.links.values()].find((l) => l.code === code);
    if (!link) return;
    link.signups++;
    this.recordActivity(link.referrerUserId, { type: 'referral_signup', metadata: { linkId: link.id, refereeUserId } });
  }

  recordActivity(userId: string, override?: { type?: GrowthActivity['type']; metadata?: Record<string, unknown> }): GrowthActivity {
    const activity: GrowthActivity = {
      id: `act_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      userId,
      type: override?.type ?? 'active_session',
      occurredAt: new Date().toISOString(),
      metadata: override?.metadata ?? {},
    };
    this.activities.push(activity);
    if (this.activities.length > 500_000) this.activities = this.activities.slice(-400_000);
    return activity;
  }

  getLeaderboard(limit = 20): LeaderboardEntry[] {
    const stats: Record<string, LeaderboardEntry> = {};
    for (const link of this.links.values()) {
      stats[link.referrerUserId] ??= { userId: link.referrerUserId, referrals: 0, clicks: 0, linksCreated: 0 };
      stats[link.referrerUserId]!.clicks += link.clicks;
      stats[link.referrerUserId]!.referrals += link.signups;
      stats[link.referrerUserId]!.linksCreated++;
    }
    return Object.values(stats)
      .sort((a, b) => (b.referrals - a.referrals) || (b.clicks - a.clicks))
      .slice(0, Math.max(1, limit));
  }

  getFunnelAnalytics(): FunnelAnalytics {
    const linksCreated = this.links.size;
    let clicks = 0;
    let signups = 0;
    for (const l of this.links.values()) {
      clicks += l.clicks;
      signups += l.signups;
    }
    const clickThroughRate = linksCreated > 0 ? clicks / linksCreated : 0;
    const signupRate = clicks > 0 ? signups / clicks : 0;
    return {
      linksCreated,
      clicks,
      signups,
      clickThroughRate,
      signupRate,
    };
  }

  getGrowthMetrics(): GrowthMetrics {
    const uniqueUsers = new Set<string>();
    for (const a of this.activities) uniqueUsers.add(a.userId);

    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const activeUsers = new Set<string>();
    for (const a of this.activities) {
      const ts = Date.parse(a.occurredAt);
      if (Number.isFinite(ts) && ts >= cutoff) activeUsers.add(a.userId);
    }

    return {
      totalUsers: uniqueUsers.size,
      activeUsers7d: activeUsers.size,
      referralPrograms: this.programs.size,
      referralLinks: this.links.size,
      funnel: this.getFunnelAnalytics(),
    };
  }
}

let _engine: ViralLoopEngine | null = null;
export function getViralLoopEngine(): ViralLoopEngine {
  if (!_engine) _engine = new ViralLoopEngine();
  return _engine;
}

export function resetViralLoopEngine(): void {
  _engine = null;
}

