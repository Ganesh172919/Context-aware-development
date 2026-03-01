/**
 * Developer Portal API — Public API for developer ecosystem.
 *
 * Features:
 *   - API key management
 *   - SDK download tracking
 *   - API documentation serving
 *   - Developer onboarding
 *   - Usage dashboards
 *   - Community plugin submission
 *   - Changelog & notifications
 */

export interface DeveloperProfile {
  id: string;
  email: string;
  name: string;
  company?: string;
  tier: string;
  apiKeys: ApiKeyInfo[];
  createdAt: string;
  lastLoginAt: string;
  sdkDownloads: number;
  totalApiCalls: number;
  plugins: string[];
  metadata: Record<string, unknown>;
}

export interface ApiKeyInfo {
  id: string;
  name: string;
  prefix: string;
  hashedKey: string;
  scopes: string[];
  rateLimit: number;
  createdAt: string;
  lastUsedAt?: string;
  expiresAt?: string;
  active: boolean;
}

export interface SdkInfo {
  language: string;
  version: string;
  downloads: number;
  installCommand: string;
  repositoryUrl: string;
  documentationUrl: string;
  lastUpdatedAt: string;
}

export interface ChangelogEntry {
  version: string;
  date: string;
  title: string;
  description: string;
  type: 'feature' | 'bugfix' | 'breaking' | 'improvement';
  affectedApis: string[];
}

export interface PluginSubmission {
  id: string;
  developerId: string;
  pluginName: string;
  description: string;
  version: string;
  repositoryUrl: string;
  status: 'pending' | 'reviewing' | 'approved' | 'rejected';
  submittedAt: string;
  reviewedAt?: string;
  reviewNotes?: string;
}

let devId = 0, keyId = 0, subId = 0;

export class DeveloperPortal {
  private developers = new Map<string, DeveloperProfile>();
  private sdks: SdkInfo[] = [];
  private changelog: ChangelogEntry[] = [];
  private submissions: PluginSubmission[] = [];

  constructor() {
    this.initSdks();
    this.initChangelog();
  }

  // Developer management
  registerDeveloper(email: string, name: string, opts?: { company?: string; tier?: string }): DeveloperProfile {
    const id = `dev_${(++devId).toString(36)}`;
    const dev: DeveloperProfile = {
      id,
      email,
      name,
      tier: opts?.tier ?? 'free',
      apiKeys: [],
      createdAt: new Date().toISOString(),
      lastLoginAt: new Date().toISOString(),
      sdkDownloads: 0,
      totalApiCalls: 0,
      plugins: [],
      metadata: {},
    };
    if (opts?.company !== undefined) dev.company = opts.company;
    this.developers.set(id, dev);
    return dev;
  }

  getDeveloper(id: string): DeveloperProfile | undefined { return this.developers.get(id); }

  getDeveloperByEmail(email: string): DeveloperProfile | undefined {
    return [...this.developers.values()].find(d => d.email === email);
  }

  // API Keys
  createApiKey(developerId: string, name: string, scopes: string[], opts?: { rateLimit?: number; expiresInDays?: number }): { key: string; info: ApiKeyInfo } {
    const dev = this.developers.get(developerId);
    if (!dev) throw new Error(`Developer "${developerId}" not found`);

    const rawKey = `cad_${Array.from({ length: 32 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('')}`;
    const prefix = rawKey.slice(0, 8);

    const info: ApiKeyInfo = {
      id: `key_${(++keyId).toString(36)}`, name, prefix,
      hashedKey: this.hashKey(rawKey),
      scopes, rateLimit: opts?.rateLimit ?? 1000,
      createdAt: new Date().toISOString(), active: true,
    };
    if (opts?.expiresInDays !== undefined) {
      info.expiresAt = new Date(Date.now() + opts.expiresInDays * 86_400_000).toISOString();
    }
    dev.apiKeys.push(info);
    return { key: rawKey, info };
  }

  revokeApiKey(developerId: string, keyId: string): void {
    const dev = this.developers.get(developerId);
    if (!dev) throw new Error(`Developer "${developerId}" not found`);
    const key = dev.apiKeys.find(k => k.id === keyId);
    if (key) key.active = false;
  }

  validateApiKey(rawKey: string): { valid: boolean; developer?: DeveloperProfile; key?: ApiKeyInfo } {
    const hashed = this.hashKey(rawKey);
    for (const dev of this.developers.values()) {
      for (const key of dev.apiKeys) {
        if (key.hashedKey === hashed && key.active) {
          if (key.expiresAt && key.expiresAt < new Date().toISOString()) {
            return { valid: false };
          }
          key.lastUsedAt = new Date().toISOString();
          dev.totalApiCalls++;
          return { valid: true, developer: dev, key };
        }
      }
    }
    return { valid: false };
  }

  // SDKs
  getSdks(): SdkInfo[] { return [...this.sdks]; }

  recordSdkDownload(language: string, developerId?: string): void {
    const sdk = this.sdks.find(s => s.language === language);
    if (sdk) sdk.downloads++;
    if (developerId) {
      const dev = this.developers.get(developerId);
      if (dev) dev.sdkDownloads++;
    }
  }

  // Changelog
  getChangelog(limit = 20): ChangelogEntry[] { return this.changelog.slice(-limit).reverse(); }

  addChangelogEntry(entry: ChangelogEntry): void { this.changelog.push(entry); }

  // Plugin submissions
  submitPlugin(developerId: string, pluginName: string, desc: string, version: string, repoUrl: string): PluginSubmission {
    const sub: PluginSubmission = {
      id: `psub_${(++subId).toString(36)}`, developerId, pluginName,
      description: desc, version, repositoryUrl: repoUrl,
      status: 'pending', submittedAt: new Date().toISOString(),
    };
    this.submissions.push(sub);
    return sub;
  }

  reviewPlugin(submissionId: string, approved: boolean, notes?: string): void {
    const sub = this.submissions.find(s => s.id === submissionId);
    if (!sub) throw new Error(`Submission "${submissionId}" not found`);
    sub.status = approved ? 'approved' : 'rejected';
    sub.reviewedAt = new Date().toISOString();
    if (notes !== undefined) sub.reviewNotes = notes;
    else delete sub.reviewNotes;
  }

  getSubmissions(status?: PluginSubmission['status']): PluginSubmission[] {
    return status ? this.submissions.filter(s => s.status === status) : [...this.submissions];
  }

  // Analytics
  getPortalAnalytics(): {
    totalDevelopers: number;
    totalApiKeys: number;
    totalApiCalls: number;
    totalSdkDownloads: number;
    pendingSubmissions: number;
    developersByTier: Record<string, number>;
  } {
    let totalKeys = 0, totalCalls = 0, totalDownloads = 0;
    const byTier: Record<string, number> = {};
    for (const dev of this.developers.values()) {
      totalKeys += dev.apiKeys.filter(k => k.active).length;
      totalCalls += dev.totalApiCalls;
      totalDownloads += dev.sdkDownloads;
      byTier[dev.tier] = (byTier[dev.tier] ?? 0) + 1;
    }
    return {
      totalDevelopers: this.developers.size,
      totalApiKeys: totalKeys,
      totalApiCalls: totalCalls,
      totalSdkDownloads: totalDownloads,
      pendingSubmissions: this.submissions.filter(s => s.status === 'pending').length,
      developersByTier: byTier,
    };
  }

  private hashKey(key: string): string {
    return require('crypto').createHash('sha256').update(key).digest('hex');
  }

  private initSdks(): void {
    this.sdks = [
      { language: 'javascript', version: '0.5.0', downloads: 0, installCommand: 'npm install @contextos/sdk', repositoryUrl: 'https://github.com/contextos/sdk-js', documentationUrl: '/docs/sdk/javascript', lastUpdatedAt: new Date().toISOString() },
      { language: 'python', version: '0.5.0', downloads: 0, installCommand: 'pip install contextos', repositoryUrl: 'https://github.com/contextos/sdk-python', documentationUrl: '/docs/sdk/python', lastUpdatedAt: new Date().toISOString() },
      { language: 'go', version: '0.5.0', downloads: 0, installCommand: 'go get github.com/contextos/sdk-go', repositoryUrl: 'https://github.com/contextos/sdk-go', documentationUrl: '/docs/sdk/go', lastUpdatedAt: new Date().toISOString() },
    ];
  }

  private initChangelog(): void {
    this.changelog = [
      { version: '0.5.0', date: '2026-02-22', title: 'Enterprise Platform Launch', description: 'Multi-tenant support, billing, admin panel', type: 'feature', affectedApis: ['v2/tenants', 'v2/billing'] },
      { version: '0.4.0', date: '2026-01-15', title: 'AI Agent Improvements', description: 'Enhanced code generation and task decomposition', type: 'improvement', affectedApis: ['v2/agent'] },
    ];
  }
}

let portal: DeveloperPortal | null = null;
export function getDeveloperPortal(): DeveloperPortal {
  if (!portal) portal = new DeveloperPortal();
  return portal;
}
