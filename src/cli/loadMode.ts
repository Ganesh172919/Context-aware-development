export type ContextLoadMode = 'full' | 'index' | 'auto';

export function parseContextLoadMode(raw: string): ContextLoadMode {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'full' || normalized === 'index' || normalized === 'auto') return normalized;
  throw new Error(`Invalid --load-mode ${raw}; expected full|index|auto`);
}
