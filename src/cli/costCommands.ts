import { Command } from 'commander';
import process from 'node:process';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { listCostProfiles, readCostPolicy } from '../runtime/costPolicy.js';

function parseWindowToMonths(rawWindow: string): number {
  const window = rawWindow.trim().toLowerCase();
  if (window.length === 0) throw new Error('Window must not be empty');

  const monthAliases: Record<string, number> = {
    '30d': 1,
    '60d': 2,
    '90d': 3,
    '180d': 6,
    '365d': 12,
    '1m': 1,
    '2m': 2,
    '3m': 3,
    '6m': 6,
    '12m': 12
  };
  if (monthAliases[window]) return monthAliases[window];

  const match = /^(\d+)\s*([dwm])$/.exec(window);
  if (!match) throw new Error(`Unsupported --window value: ${rawWindow}`);

  const value = Number(match[1]);
  const unit = match[2];
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid --window value: ${rawWindow}`);
  }

  if (unit === 'm') return Math.max(1, Math.min(24, value));
  if (unit === 'w') return Math.max(1, Math.min(24, Math.ceil((value * 7) / 30)));
  return Math.max(1, Math.min(24, Math.ceil(value / 30)));
}

function roundTo(value: number, digits: number): number {
  const scale = 10 ** Math.max(0, Math.floor(digits));
  return Math.round(value * scale) / scale;
}

export function createCostCommands(): Command {
  const cmd = new Command('cost').description('Cost, usage, and unit-economics snapshots');

  cmd
    .command('report')
    .description('Generate a cost report from usage + billing ledgers')
    .option('--window <duration>', 'Trailing window (e.g., 30d, 90d, 6m)', '30d')
    .option('--month <yyyy-mm-01>', 'Anchor month bucket in UTC')
    .option('--json', 'Output as JSON')
    .action(async (options: { window: string; month?: string; json?: boolean }) => {
      const months = parseWindowToMonths(options.window);
      const month = options.month?.trim();
      const { client } = await resolveCloudClient();

      const [billingUsage, summary] = await Promise.all([
        client.getBillingUsage({ months, ...(month ? { month } : {}) }),
        client.getUsageSummary(month)
      ]);

      const billedCents = Number(summary.billed_amount_cents ?? 0);
      const requests = Math.max(0, Number(summary.monthly_api_requests ?? 0));
      const centsPerRequest = requests > 0 ? billedCents / requests : 0;
      const requestLimit = Number(summary.quota?.api_monthly_requests ?? 0);
      const requestUtilization = requestLimit > 0 ? requests / requestLimit : 0;

      const payload = {
        generated_at: new Date().toISOString(),
        window: {
          requested: options.window,
          months
        },
        current_month: {
          month_bucket: summary.month_bucket,
          billed_amount_cents: billedCents,
          monthly_api_requests: requests,
          quota: summary.quota,
          usage_by_metric: summary.usage_by_metric,
          unit_economics: {
            cents_per_request: roundTo(centsPerRequest, 4),
            request_utilization_ratio: roundTo(requestUtilization, 4)
          }
        },
        trailing_window: billingUsage
      };

      if (options.json) {
        writeJson(payload);
        return;
      }

      process.stdout.write(`generated_at: ${payload.generated_at}\n`);
      process.stdout.write(
        `window: ${payload.window.requested} (${payload.window.months} month(s))\n`
      );
      process.stdout.write(`month_bucket: ${summary.month_bucket}\n`);
      process.stdout.write(`billed_amount_cents: ${billedCents}\n`);
      process.stdout.write(`monthly_api_requests: ${requests}\n`);
      process.stdout.write(
        `unit_economics: cents_per_request=${payload.current_month.unit_economics.cents_per_request} request_utilization_ratio=${payload.current_month.unit_economics.request_utilization_ratio}\n`
      );
      process.stdout.write(`trailing_total_cents: ${billingUsage.total_cents}\n`);
    });

  cmd
    .command('profiles')
    .description('List local named cost profiles used by agent local profile/run')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const [policy, profiles] = await Promise.all([
        readCostPolicy(layout.projectRoot),
        listCostProfiles(layout.projectRoot)
      ]);

      if (options.json) {
        writeJson({
          default_profile: policy.default_profile,
          profiles
        });
        return;
      }

      process.stdout.write(`default_profile: ${policy.default_profile}\n`);
      for (const entry of profiles) {
        process.stdout.write(
          `${entry.is_default ? '*' : '-'} ${entry.name}\t${entry.profile.model_preference}\tbudget_tokens=${entry.profile.budget_tokens ?? 'n/a'}\tbudget_usd=${entry.profile.budget_usd ?? 'n/a'}\thard_stop=${String(entry.profile.hard_stop)}\n`
        );
      }
    });

  return cmd;
}
