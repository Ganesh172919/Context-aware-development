import { Command } from 'commander';
import process from 'node:process';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';

function readApiMonthlyLimit(entitlements: Record<string, unknown>): string {
  const limits = entitlements.limits;
  if (!limits || typeof limits !== 'object') return 'unknown';
  const value = (limits as Record<string, unknown>).apiMonthlyRequests;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return 'unknown';
}

export function createBillingCommands(): Command {
  const cmd = new Command('billing').description('Cloud billing and subscription (v2)');

  cmd
    .command('subscription')
    .description('Show active subscription and entitlement snapshot')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      const { client } = await resolveCloudClient();
      const subscription = await client.getBillingSubscription();
      if (options.json) {
        writeJson(subscription);
        return;
      }

      process.stdout.write(`plan: ${subscription.subscription.plan}\n`);
      process.stdout.write(`status: ${subscription.subscription.status}\n`);
      process.stdout.write(`month_bucket: ${subscription.month_bucket}\n`);
      process.stdout.write(`metered_usage_cents: ${subscription.metered_usage_cents}\n`);
      process.stdout.write(
        `api_monthly_requests_limit: ${readApiMonthlyLimit(subscription.entitlements)}\n`
      );
    });

  cmd
    .command('usage')
    .description('Show usage ledger totals for trailing billing window')
    .option('--month <yyyy-mm-01>', 'Anchor month bucket in UTC')
    .option('--months <n>', 'Window size in months', (value) => Number(value), 6)
    .option('--json', 'Output as JSON')
    .action(async (options: { month?: string; months: number; json?: boolean }) => {
      const { client } = await resolveCloudClient();
      const month = options.month?.trim();
      const usage = await client.getBillingUsage({
        months: options.months,
        ...(month ? { month } : {})
      });
      if (options.json) {
        writeJson(usage);
        return;
      }

      process.stdout.write(
        `requested_month: ${usage.requested_month} window_months: ${usage.window_months}\n`
      );
      for (const month of usage.months) {
        process.stdout.write(`${month.month_bucket}\t${month.subtotal_cents} cents\n`);
      }
      process.stdout.write(`total_cents: ${usage.total_cents}\n`);
    });

  return cmd;
}
