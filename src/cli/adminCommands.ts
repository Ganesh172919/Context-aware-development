import { Command } from 'commander';
import process from 'node:process';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';

export function createAdminCommands(): Command {
  const cmd = new Command('admin').description('Cloud admin and control-plane snapshots (v2)');

  cmd
    .command('status')
    .description('Summarize billing, usage, and recent run health')
    .option('--month <yyyy-mm-01>', 'Month bucket in UTC for usage summary')
    .option('--limit-runs <n>', 'Number of recent runs to sample', (value) => Number(value), 20)
    .option('--json', 'Output as JSON')
    .action(async (options: { month?: string; limitRuns: number; json?: boolean }) => {
      const { client } = await resolveCloudClient();
      const [subscription, usage, runs] = await Promise.all([
        client.getBillingSubscription(),
        client.getUsageSummary(options.month?.trim()),
        client.listAgentRuns({ limit: options.limitRuns })
      ]);

      const byStatus = new Map<string, number>();
      for (const run of runs) {
        byStatus.set(run.status, (byStatus.get(run.status) ?? 0) + 1);
      }
      const runStatus = Object.fromEntries(
        [...byStatus.entries()].sort((a, b) => a[0].localeCompare(b[0]))
      );
      const payload = {
        month_bucket: usage.month_bucket,
        plan: subscription.subscription.plan,
        status: subscription.subscription.status,
        metered_usage_cents: subscription.metered_usage_cents,
        monthly_api_requests: usage.monthly_api_requests,
        totals: usage.totals,
        recent_run_status: runStatus
      };

      if (options.json) {
        writeJson(payload);
        return;
      }

      process.stdout.write(`plan: ${payload.plan} (${payload.status})\n`);
      process.stdout.write(`month_bucket: ${payload.month_bucket}\n`);
      process.stdout.write(`metered_usage_cents: ${payload.metered_usage_cents}\n`);
      process.stdout.write(`monthly_api_requests: ${payload.monthly_api_requests}\n`);
      process.stdout.write(`recent_run_status:\n`);
      for (const [status, count] of Object.entries(runStatus)) {
        process.stdout.write(`  ${status}: ${count}\n`);
      }
    });

  return cmd;
}
