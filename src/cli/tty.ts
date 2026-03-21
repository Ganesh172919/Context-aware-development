import process from 'node:process';

const ANSI = {
  reset: '\u001B[0m',
  bold: '\u001B[1m',
  dim: '\u001B[2m',
  red: '\u001B[31m',
  green: '\u001B[32m',
  yellow: '\u001B[33m',
  blue: '\u001B[34m',
  magenta: '\u001B[35m',
  cyan: '\u001B[36m'
} as const;

export function supportsColor(): boolean {
  return Boolean(process.stdout.isTTY && process.env.NO_COLOR === undefined);
}

export function color(text: string, tone: keyof typeof ANSI): string {
  if (!supportsColor() || tone === 'reset') return text;
  return `${ANSI[tone]}${text}${ANSI.reset}`;
}

export function severityTone(level: 'low' | 'medium' | 'high'): keyof typeof ANSI {
  if (level === 'high') return 'red';
  if (level === 'medium') return 'yellow';
  return 'green';
}

export function renderBar(options: {
  value: number;
  total: number;
  width?: number;
  full?: string;
  empty?: string;
}): string {
  const width = Math.max(8, options.width ?? 24);
  const total = Math.max(1, options.total);
  const ratio = Math.max(0, Math.min(1, options.value / total));
  const filled = Math.round(ratio * width);
  const full = options.full ?? '#';
  const empty = options.empty ?? '-';
  return `[${full.repeat(filled)}${empty.repeat(Math.max(0, width - filled))}]`;
}

export function renderKeyValueRows(rows: Array<[string, string]>): string {
  const width = rows.reduce((max, [key]) => Math.max(max, key.length), 0);
  return rows
    .map(([key, value]) => `${key.padEnd(width)} : ${value}`)
    .join('\n');
}

export function toneByBudgetStatus(
  status: 'within_budget' | 'near_budget' | 'over_budget' | 'unknown'
): keyof typeof ANSI {
  if (status === 'over_budget') return 'red';
  if (status === 'near_budget') return 'yellow';
  if (status === 'within_budget') return 'green';
  return 'blue';
}

export function formatPercent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

export function truncate(text: string, max = 120): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 3))}...`;
}
