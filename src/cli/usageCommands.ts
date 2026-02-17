import { Command } from 'commander';
import process from 'node:process';
import { resolveCloudClient, writeJson } from './cloudV2Common.js';

export function createUsageCommands(): Command {
  const cmd = new Command('usage').description('Cloud usage analytics and metering (v2)');

  cmd
    .command('summary')
    .description('Show usage summary for a month bucket (YYYY-MM-01)')
    .option('--month <yyyy-mm-01>', 'Month bucket in UTC')
    .option('--json', 'Output as JSON')
    .action(async (options: { month?: string; json?: boolean }) => {
      const { client } = await resolveCloudClient();
      const summary = await client.getUsageSummary(options.month?.trim());
      if (options.json) {
        writeJson(summary);
        return;
      }
      process.stdout.write(`month: ${summary.month_bucket}\n`);
      process.stdout.write(`billed_amount_cents: ${summary.billed_amount_cents}\n`);
      process.stdout.write(`monthly_api_requests: ${summary.monthly_api_requests}\n`);
      for (const [metric, value] of Object.entries(summary.totals)) {
        process.stdout.write(`  ${metric}: ${value}\n`);
      }
    });

  cmd
    .command('events')
    .description('List metered usage events')
    .option('--project <id>', 'Filter by project id')
    .option('--from <iso>', 'From timestamp (inclusive)')
    .option('--to <iso>', 'To timestamp (inclusive)')
    .option('--limit <n>', 'Maximum rows', (value) => Number(value), 100)
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        project?: string;
        from?: string;
        to?: string;
        limit: number;
        json?: boolean;
      }) => {
        const { client } = await resolveCloudClient();
        const params: { projectId?: string; from?: string; to?: string; limit?: number } = {
          limit: options.limit
        };
        const project = options.project?.trim() || null;
        if (project) params.projectId = project;

        const from = options.from?.trim() || null;
        if (from) params.from = from;

        const to = options.to?.trim() || null;
        if (to) params.to = to;

        const events = await client.listUsageEvents(params);
        if (options.json) {
          writeJson({ events });
          return;
        }
        for (const event of events) {
          process.stdout.write(
            `${event.id}\t${event.endpoint}\t${event.status_code}\t${event.request_count}\t${event.occurred_at}\n`
          );
        }
      }
    );

  return cmd;
}
