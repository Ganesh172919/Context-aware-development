import { createLogger } from '../core/logging/logger.js';

const log = createLogger('secrets-manager');

export interface SecretsLoadResult {
  loaded: string[];
  skipped: string[];
}

export class SecretsManager {
  private secrets = new Map<string, string>();

  loadFromEnv(prefix = 'CAD_SECRET_'): SecretsLoadResult {
    const loaded: string[] = [];
    const skipped: string[] = [];

    for (const [key, value] of Object.entries(process.env)) {
      if (!key.startsWith(prefix)) continue;
      if (value === undefined || value.length === 0) {
        skipped.push(key);
        continue;
      }
      const normalizedKey = key.slice(prefix.length).toLowerCase();
      this.secrets.set(normalizedKey, value);
      loaded.push(normalizedKey);
    }

    if (loaded.length > 0) log.info('secrets.loaded', { count: loaded.length });
    return { loaded, skipped };
  }

  set(key: string, value: string): void {
    this.secrets.set(key.toLowerCase(), value);
  }

  get(key: string): string | undefined {
    return this.secrets.get(key.toLowerCase());
  }

  has(key: string): boolean {
    return this.secrets.has(key.toLowerCase());
  }

  listKeys(): string[] {
    return Array.from(this.secrets.keys()).sort();
  }
}

let _instance: SecretsManager | null = null;

export function getSecretsManager(): SecretsManager {
  if (!_instance) _instance = new SecretsManager();
  return _instance;
}

export function resetSecretsManager(): void {
  _instance = null;
}

