/**
 * Data Export/Import Engine — Enterprise data portability and migration system.
 *
 * Multi-format export/import (JSON, CSV, NDJSON), validation pipelines,
 * GDPR compliance, conflict resolution strategies, and scheduled exports.
 */

export type ExportFormat = 'json' | 'csv' | 'ndjson';
export type ImportStrategy = 'insert' | 'upsert' | 'replace' | 'skip_existing';
export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface ExportJob {
  readonly id: string;
  readonly tenantId: string;
  readonly format: ExportFormat;
  readonly entities: string[];
  readonly filters?: Record<string, unknown>;
  readonly anonymize: boolean;
  status: JobStatus;
  progress: number;
  readonly createdAt: string;
  completedAt?: string;
  outputSize?: number;
  recordCount: number;
  error?: string;
}

export interface ImportJob {
  readonly id: string;
  readonly tenantId: string;
  readonly format: ExportFormat;
  readonly strategy: ImportStrategy;
  status: JobStatus;
  progress: number;
  readonly createdAt: string;
  completedAt?: string;
  recordsProcessed: number;
  recordsImported: number;
  recordsSkipped: number;
  recordsFailed: number;
  errors: ImportError[];
}

export interface ImportError {
  readonly line: number;
  readonly field?: string;
  readonly message: string;
  readonly severity: 'warning' | 'error';
}

export interface ValidationRule {
  readonly field: string;
  readonly type: 'required' | 'type' | 'range' | 'regex' | 'enum';
  readonly params?: Record<string, unknown>;
  readonly message: string;
}

export class DataExportImportEngine {
  private readonly exportJobs: Map<string, ExportJob> = new Map();
  private readonly importJobs: Map<string, ImportJob> = new Map();
  private readonly entityStore: Map<string, Map<string, Record<string, unknown>>> = new Map();

  registerEntity(entityType: string, records: Array<Record<string, unknown>>): void {
    const map = new Map<string, Record<string, unknown>>();
    for (const record of records) {
      const id = String(record['id'] ?? this.genId());
      map.set(id, { ...record, id });
    }
    this.entityStore.set(entityType, map);
  }

  async createExport(config: {
    tenantId: string;
    format: ExportFormat;
    entities: string[];
    filters?: Record<string, unknown>;
    anonymize?: boolean;
  }): Promise<ExportJob> {
    const job: ExportJob = {
      id: this.genId(),
      tenantId: config.tenantId,
      format: config.format,
      entities: config.entities,
      anonymize: config.anonymize ?? false,
      status: 'running',
      progress: 0,
      createdAt: new Date().toISOString(),
      recordCount: 0,
      ...(config.filters !== undefined ? { filters: config.filters } : {}),
    };
    this.exportJobs.set(job.id, job);

    const allRecords: Record<string, unknown>[] = [];
    for (let i = 0; i < job.entities.length; i++) {
      const entityData = this.entityStore.get(job.entities[i]!);
      if (!entityData) continue;
      let records = [...entityData.values()];
      if (job.filters) {
        records = records.filter((r) =>
          Object.entries(job.filters!).every(([k, v]) => r[k] === v));
      }
      if (job.anonymize) {
        records = records.map((r) => this.anonymize(r));
      }
      allRecords.push(...records);
      job.progress = Math.round(((i + 1) / job.entities.length) * 100);
    }

    const output = this.formatOutput(allRecords, job.format);
    job.recordCount = allRecords.length;
    job.outputSize = output.length;
    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    job.progress = 100;
    return job;
  }

  async createImport(config: {
    tenantId: string;
    format: ExportFormat;
    strategy: ImportStrategy;
    data: string;
    entityType: string;
    validationRules?: ValidationRule[];
  }): Promise<ImportJob> {
    const job: ImportJob = {
      id: this.genId(), tenantId: config.tenantId, format: config.format,
      strategy: config.strategy, status: 'running', progress: 0,
      createdAt: new Date().toISOString(),
      recordsProcessed: 0, recordsImported: 0, recordsSkipped: 0, recordsFailed: 0, errors: [],
    };
    this.importJobs.set(job.id, job);

    const records = this.parseInput(config.data, config.format);
    if (!this.entityStore.has(config.entityType)) {
      this.entityStore.set(config.entityType, new Map());
    }
    const store = this.entityStore.get(config.entityType)!;

    for (let i = 0; i < records.length; i++) {
      const record = records[i]!;
      job.recordsProcessed++;
      const errs = this.validate(record, config.validationRules ?? [], i + 1);
      if (errs.some((e) => e.severity === 'error')) {
        job.errors.push(...errs);
        job.recordsFailed++;
        continue;
      }
      if (errs.length > 0) job.errors.push(...errs);

      const id = String(record['id'] ?? this.genId());
      const exists = store.has(id);
      switch (config.strategy) {
        case 'insert':
          if (exists) { job.recordsSkipped++; } else { store.set(id, { ...record, id }); job.recordsImported++; }
          break;
        case 'upsert': {
          const existing = store.get(id);
          store.set(id, existing ? { ...existing, ...record, id } : { ...record, id });
          job.recordsImported++;
          break;
        }
        case 'replace':
          store.set(id, { ...record, id }); job.recordsImported++;
          break;
        case 'skip_existing':
          if (!exists) { store.set(id, { ...record, id }); job.recordsImported++; } else { job.recordsSkipped++; }
          break;
      }
      job.progress = Math.round(((i + 1) / records.length) * 100);
    }

    job.status = 'completed';
    job.completedAt = new Date().toISOString();
    job.progress = 100;
    return job;
  }

  async createGDPRExport(tenantId: string): Promise<ExportJob> {
    return this.createExport({
      tenantId, format: 'json',
      entities: [...this.entityStore.keys()],
      filters: { tenantId }, anonymize: false,
    });
  }

  getExportJob(id: string): ExportJob | undefined { return this.exportJobs.get(id); }
  getImportJob(id: string): ImportJob | undefined { return this.importJobs.get(id); }
  listExportJobs(tenantId: string): ExportJob[] { return [...this.exportJobs.values()].filter((j) => j.tenantId === tenantId); }
  listImportJobs(tenantId: string): ImportJob[] { return [...this.importJobs.values()].filter((j) => j.tenantId === tenantId); }

  private validate(record: Record<string, unknown>, rules: ValidationRule[], line: number): ImportError[] {
    const errors: ImportError[] = [];
    for (const rule of rules) {
      const value = record[rule.field];
      switch (rule.type) {
        case 'required':
          if (value === undefined || value === null || value === '')
            errors.push({ line, field: rule.field, message: rule.message, severity: 'error' });
          break;
        case 'type':
          if (rule.params?.['expectedType'] && typeof value !== rule.params['expectedType'])
            errors.push({ line, field: rule.field, message: rule.message, severity: 'error' });
          break;
        case 'range': {
          const min = rule.params?.['min'] as number; const max = rule.params?.['max'] as number;
          if (typeof value === 'number' && (value < min || value > max))
            errors.push({ line, field: rule.field, message: rule.message, severity: 'warning' });
          break;
        }
        case 'regex':
          if (rule.params?.['pattern'] && typeof value === 'string' && !new RegExp(String(rule.params['pattern'])).test(value))
            errors.push({ line, field: rule.field, message: rule.message, severity: 'error' });
          break;
        case 'enum':
          if (rule.params?.['values'] && !(rule.params['values'] as unknown[]).includes(value))
            errors.push({ line, field: rule.field, message: rule.message, severity: 'error' });
          break;
      }
    }
    return errors;
  }

  private formatOutput(records: Record<string, unknown>[], format: ExportFormat): string {
    if (format === 'json') return JSON.stringify(records, null, 2);
    if (format === 'ndjson') return records.map((r) => JSON.stringify(r)).join('\n');
    if (records.length === 0) return '';
    const headers = Object.keys(records[0]!);
    const rows = records.map((r) => headers.map((h) => { const v = String(r[h] ?? ''); return v.includes(',') ? `"${v}"` : v; }).join(','));
    return [headers.join(','), ...rows].join('\n');
  }

  private parseInput(data: string, format: ExportFormat): Record<string, unknown>[] {
    if (format === 'json') return JSON.parse(data) as Record<string, unknown>[];
    if (format === 'ndjson') return data.split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
    const lines = data.split('\n').filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0]!.split(',').map((h) => h.trim());
    return lines.slice(1).map((line) => {
      const vals = line.split(',').map((v) => v.trim().replace(/^"|"$/g, ''));
      const rec: Record<string, unknown> = {};
      headers.forEach((h, i) => { rec[h] = vals[i] ?? ''; });
      return rec;
    });
  }

  private anonymize(record: Record<string, unknown>): Record<string, unknown> {
    const sensitive = ['email', 'name', 'phone', 'address', 'password', 'token'];
    const anon = { ...record };
    for (const f of sensitive) { if (f in anon) anon[f] = `[REDACTED]`; }
    return anon;
  }

  private genId(): string { return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`; }
}

let _engine: DataExportImportEngine | null = null;
export function getDataExportImportEngine(): DataExportImportEngine {
  if (!_engine) _engine = new DataExportImportEngine();
  return _engine;
}
