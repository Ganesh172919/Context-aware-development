/**
 * Project Service — Domain-level orchestration of project lifecycle.
 *
 * Manages projects within tenants with:
 *   - Project CRUD with per-tenant isolation
 *   - Context binding (links projects to context-engine data)
 *   - Agent run history tracking per project
 *   - Artifact storage management
 *   - Project analytics and health metrics
 *   - Archival and soft-delete with retention
 */

import { randomUUID } from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('project-service');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type ProjectStatus = 'active' | 'archived' | 'deleted';

export interface Project {
  id: string;
  tenantId: string;
  name: string;
  slug: string;
  description: string;
  status: ProjectStatus;
  ownerId: string;
  repositoryUrl?: string;
  defaultBranch: string;
  contextBindings: ContextBinding[];
  settings: ProjectSettings;
  stats: ProjectStats;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  archivedAt?: string;
  deletedAt?: string;
  metadata: Record<string, unknown>;
}

export interface ContextBinding {
  id: string;
  contextUnitId: string;
  bindingType: 'primary' | 'reference' | 'dependency';
  boundAt: string;
  boundBy: string;
}

export interface ProjectSettings {
  autoContextDiscovery: boolean;
  agentModel: string;
  maxConcurrentRuns: number;
  retentionDays: number;
  notificationsEnabled: boolean;
  webhookUrl?: string;
  allowedFilePatterns: string[];
  excludedPaths: string[];
}

export interface ProjectStats {
  totalAgentRuns: number;
  successfulRuns: number;
  failedRuns: number;
  totalTokensUsed: number;
  totalFilesGenerated: number;
  avgRunDurationMs: number;
  lastRunAt?: string;
  lastRunStatus?: 'success' | 'failure' | 'timeout';
}

export interface AgentRunRecord {
  id: string;
  projectId: string;
  tenantId: string;
  initiatedBy: string;
  prompt: string;
  model: string;
  status: 'queued' | 'running' | 'success' | 'failure' | 'timeout' | 'cancelled';
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  tokensUsed: number;
  filesModified: string[];
  filesCreated: string[];
  errorMessage?: string;
  artifacts: ArtifactRecord[];
  createdAt: string;
}

export interface ArtifactRecord {
  id: string;
  runId: string;
  type: 'code' | 'test' | 'docs' | 'config' | 'diff';
  path: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CreateProjectRequest {
  tenantId: string;
  name: string;
  description?: string;
  ownerId: string;
  repositoryUrl?: string;
  defaultBranch?: string;
  tags?: string[];
  settings?: Partial<ProjectSettings>;
}

export interface ProjectAnalytics {
  projectId: string;
  totalRuns: number;
  successRate: number;
  avgTokensPerRun: number;
  avgDurationMs: number;
  runsLast7Days: number;
  runsLast30Days: number;
  mostUsedModels: { model: string; count: number }[];
  topFiles: { path: string; modifications: number }[];
  computedAt: string;
}

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

const DEFAULT_SETTINGS: ProjectSettings = {
  autoContextDiscovery: true,
  agentModel: 'gpt-4',
  maxConcurrentRuns: 3,
  retentionDays: 90,
  notificationsEnabled: true,
  allowedFilePatterns: ['**/*.ts', '**/*.js', '**/*.py', '**/*.go', '**/*.rs'],
  excludedPaths: ['node_modules', '.git', 'dist', 'build', '__pycache__'],
};

// ---------------------------------------------------------------------------
// Project Service
// ---------------------------------------------------------------------------

export class ProjectService {
  private readonly projects = new Map<string, Project>();
  private readonly tenantIndex = new Map<string, Set<string>>();     // tenantId → projectIds
  private readonly slugIndex = new Map<string, string>();            // `${tenantId}/${slug}` → projectId
  private readonly agentRuns = new Map<string, AgentRunRecord[]>();  // projectId → runs

  // ─── Project CRUD ─────────────────────────────────────────────────────────

  createProject(request: CreateProjectRequest): Project {
    const slug = this.generateSlug(request.name);
    const slugKey = `${request.tenantId}/${slug}`;

    if (this.slugIndex.has(slugKey)) {
      throw new Error(`Project slug '${slug}' already exists in tenant '${request.tenantId}'`);
    }

    const project: Project = {
      id: `proj_${randomUUID().slice(0, 12)}`,
      tenantId: request.tenantId,
      name: request.name,
      slug,
      description: request.description ?? '',
      status: 'active',
      ownerId: request.ownerId,
      defaultBranch: request.defaultBranch ?? 'main',
      contextBindings: [],
      settings: { ...DEFAULT_SETTINGS, ...request.settings },
      stats: {
        totalAgentRuns: 0,
        successfulRuns: 0,
        failedRuns: 0,
        totalTokensUsed: 0,
        totalFilesGenerated: 0,
        avgRunDurationMs: 0,
      },
      tags: request.tags ?? [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      metadata: {},
      ...(request.repositoryUrl ? { repositoryUrl: request.repositoryUrl } : {}),
    };

    this.projects.set(project.id, project);
    this.slugIndex.set(slugKey, project.id);

    let tenantProjects = this.tenantIndex.get(request.tenantId);
    if (!tenantProjects) {
      tenantProjects = new Set();
      this.tenantIndex.set(request.tenantId, tenantProjects);
    }
    tenantProjects.add(project.id);

    this.agentRuns.set(project.id, []);

    log.info('Project created', { projectId: project.id, tenantId: request.tenantId, name: request.name });
    return project;
  }

  updateProject(projectId: string, updates: {
    name?: string;
    description?: string;
    settings?: Partial<ProjectSettings>;
    tags?: string[];
    repositoryUrl?: string;
  }): Project {
    const project = this.getProjectOrThrow(projectId);

    if (updates.name !== undefined) project.name = updates.name;
    if (updates.description !== undefined) project.description = updates.description;
    if (updates.tags !== undefined) project.tags = updates.tags;
    if (updates.repositoryUrl !== undefined) project.repositoryUrl = updates.repositoryUrl;
    if (updates.settings) {
      Object.assign(project.settings, updates.settings);
    }
    project.updatedAt = new Date().toISOString();

    log.info('Project updated', { projectId });
    return project;
  }

  archiveProject(projectId: string): Project {
    const project = this.getProjectOrThrow(projectId);
    if (project.status !== 'active') {
      throw new Error(`Cannot archive project in status '${project.status}'`);
    }
    project.status = 'archived';
    project.archivedAt = new Date().toISOString();
    project.updatedAt = new Date().toISOString();
    log.info('Project archived', { projectId });
    return project;
  }

  restoreProject(projectId: string): Project {
    const project = this.getProjectOrThrow(projectId);
    if (project.status !== 'archived') {
      throw new Error(`Cannot restore project in status '${project.status}'`);
    }
    project.status = 'active';
    delete project.archivedAt;
    project.updatedAt = new Date().toISOString();
    log.info('Project restored', { projectId });
    return project;
  }

  softDeleteProject(projectId: string): void {
    const project = this.getProjectOrThrow(projectId);
    project.status = 'deleted';
    project.deletedAt = new Date().toISOString();
    project.updatedAt = new Date().toISOString();
    log.info('Project soft-deleted', { projectId });
  }

  // ─── Context Binding ──────────────────────────────────────────────────────

  bindContext(projectId: string, contextUnitId: string, bindingType: ContextBinding['bindingType'], boundBy: string): ContextBinding {
    const project = this.getProjectOrThrow(projectId);

    if (project.contextBindings.some(b => b.contextUnitId === contextUnitId)) {
      throw new Error(`Context unit '${contextUnitId}' is already bound to project '${projectId}'`);
    }

    const binding: ContextBinding = {
      id: `bind_${randomUUID().slice(0, 8)}`,
      contextUnitId,
      bindingType,
      boundAt: new Date().toISOString(),
      boundBy,
    };

    project.contextBindings.push(binding);
    project.updatedAt = new Date().toISOString();

    log.info('Context bound to project', { projectId, contextUnitId, bindingType });
    return binding;
  }

  unbindContext(projectId: string, contextUnitId: string): void {
    const project = this.getProjectOrThrow(projectId);
    const idx = project.contextBindings.findIndex(b => b.contextUnitId === contextUnitId);
    if (idx === -1) throw new Error(`Context unit '${contextUnitId}' is not bound to project '${projectId}'`);
    project.contextBindings.splice(idx, 1);
    project.updatedAt = new Date().toISOString();
    log.info('Context unbound from project', { projectId, contextUnitId });
  }

  // ─── Agent Run History ────────────────────────────────────────────────────

  recordAgentRun(run: Omit<AgentRunRecord, 'id' | 'createdAt'>): AgentRunRecord {
    const project = this.getProjectOrThrow(run.projectId);

    const record: AgentRunRecord = {
      ...run,
      id: `run_${randomUUID().slice(0, 12)}`,
      createdAt: new Date().toISOString(),
    };

    let runs = this.agentRuns.get(run.projectId);
    if (!runs) {
      runs = [];
      this.agentRuns.set(run.projectId, runs);
    }
    runs.push(record);

    // Keep last 10,000 runs per project
    if (runs.length > 10_000) {
      runs.splice(0, runs.length - 10_000);
    }

    // Update statistics
    project.stats.totalAgentRuns++;
    if (record.status === 'success') project.stats.successfulRuns++;
    if (record.status === 'failure' || record.status === 'timeout') project.stats.failedRuns++;
    project.stats.totalTokensUsed += record.tokensUsed;
    project.stats.totalFilesGenerated += record.filesCreated.length;
    project.stats.lastRunAt = record.createdAt;
    project.stats.lastRunStatus = record.status === 'success' ? 'success' : record.status === 'timeout' ? 'timeout' : 'failure';

    if (record.durationMs !== undefined && project.stats.totalAgentRuns > 0) {
      project.stats.avgRunDurationMs = Math.round(
        ((project.stats.avgRunDurationMs * (project.stats.totalAgentRuns - 1)) + record.durationMs) / project.stats.totalAgentRuns
      );
    }

    return record;
  }

  getAgentRuns(projectId: string, options?: { limit?: number; status?: AgentRunRecord['status'] }): AgentRunRecord[] {
    let runs = this.agentRuns.get(projectId) ?? [];
    if (options?.status) {
      runs = runs.filter(r => r.status === options.status);
    }
    const limit = options?.limit ?? 50;
    return runs.slice(-limit).reverse();
  }

  // ─── Analytics ────────────────────────────────────────────────────────────

  computeAnalytics(projectId: string): ProjectAnalytics {
    const project = this.getProjectOrThrow(projectId);
    const runs = this.agentRuns.get(projectId) ?? [];

    const now = Date.now();
    const sevenDaysAgo = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();
    const thirtyDaysAgo = new Date(now - 30 * 24 * 60 * 60 * 1000).toISOString();

    const successRate = project.stats.totalAgentRuns > 0
      ? Math.round((project.stats.successfulRuns / project.stats.totalAgentRuns) * 100) / 100
      : 0;

    const avgTokensPerRun = project.stats.totalAgentRuns > 0
      ? Math.round(project.stats.totalTokensUsed / project.stats.totalAgentRuns)
      : 0;

    // Model usage breakdown
    const modelCounts = new Map<string, number>();
    for (const run of runs) {
      modelCounts.set(run.model, (modelCounts.get(run.model) ?? 0) + 1);
    }
    const mostUsedModels = [...modelCounts.entries()]
      .map(([model, count]) => ({ model, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    // Top modified files
    const fileCounts = new Map<string, number>();
    for (const run of runs) {
      for (const file of [...run.filesModified, ...run.filesCreated]) {
        fileCounts.set(file, (fileCounts.get(file) ?? 0) + 1);
      }
    }
    const topFiles = [...fileCounts.entries()]
      .map(([path, modifications]) => ({ path, modifications }))
      .sort((a, b) => b.modifications - a.modifications)
      .slice(0, 10);

    return {
      projectId,
      totalRuns: project.stats.totalAgentRuns,
      successRate,
      avgTokensPerRun,
      avgDurationMs: project.stats.avgRunDurationMs,
      runsLast7Days: runs.filter(r => r.createdAt >= sevenDaysAgo).length,
      runsLast30Days: runs.filter(r => r.createdAt >= thirtyDaysAgo).length,
      mostUsedModels,
      topFiles,
      computedAt: new Date().toISOString(),
    };
  }

  // ─── Query ────────────────────────────────────────────────────────────────

  getProject(projectId: string): Project | undefined {
    return this.projects.get(projectId);
  }

  getProjectBySlug(tenantId: string, slug: string): Project | undefined {
    const projectId = this.slugIndex.get(`${tenantId}/${slug}`);
    return projectId ? this.projects.get(projectId) : undefined;
  }

  listProjects(tenantId: string, filter?: { status?: ProjectStatus; tag?: string }): Project[] {
    const projectIds = this.tenantIndex.get(tenantId) ?? new Set();
    let projects = [...projectIds].map(id => this.projects.get(id)!).filter(Boolean);

    if (filter?.status) projects = projects.filter(p => p.status === filter.status);
    if (filter?.tag) projects = projects.filter(p => p.tags.includes(filter.tag!));

    return projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getProjectStats(): {
    totalProjects: number;
    activeProjects: number;
    archivedProjects: number;
    totalRuns: number;
    totalTokensUsed: number;
  } {
    let active = 0, archived = 0, totalRuns = 0, totalTokens = 0;
    for (const p of this.projects.values()) {
      if (p.status === 'active') active++;
      if (p.status === 'archived') archived++;
      totalRuns += p.stats.totalAgentRuns;
      totalTokens += p.stats.totalTokensUsed;
    }
    return {
      totalProjects: this.projects.size,
      activeProjects: active,
      archivedProjects: archived,
      totalRuns,
      totalTokensUsed: totalTokens,
    };
  }

  // ─── Internals ────────────────────────────────────────────────────────────

  private getProjectOrThrow(projectId: string): Project {
    const project = this.projects.get(projectId);
    if (!project) throw new Error(`Project '${projectId}' not found`);
    return project;
  }

  private generateSlug(name: string): string {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

let _instance: ProjectService | null = null;

export function getProjectService(): ProjectService {
  if (!_instance) _instance = new ProjectService();
  return _instance;
}

export function resetProjectService(): void {
  _instance = null;
}
