import { Command } from 'commander';
import process from 'node:process';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { seedDemoData } from '../demo/seed.js';

export function createDemoCommands(): Command {
  const cmd = new Command('demo').description('Seed disposable sample data for localhost demos');

  cmd
    .command('seed')
    .description('Seed imported-session telemetry and optional Cloud usage samples')
    .option('--cloud', 'Upload demo usage events to the linked Cloud project')
    .option('--json', 'Output as JSON')
    .action(async (options: { cloud?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const result = await seedDemoData({
        projectRoot: layout.projectRoot,
        includeCloud: options.cloud ?? false
      });

      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }

      process.stdout.write(
        `seeded_sessions: ${result.seeded_sessions.join(', ')}\nusage_events_uploaded: ${result.uploaded_usage_events}\nmanifest: ${result.manifest_path}\n`
      );
      for (const warning of result.warnings) process.stdout.write(`warning: ${warning}\n`);
    });

  return cmd;
}
