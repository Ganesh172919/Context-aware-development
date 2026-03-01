import { Command } from 'commander';
import { DaemonServer } from '../daemon/daemonServer.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';

export function createDaemonCommands(): Command {
  const cmd = new Command('daemon').description('Manage ContextOS real-time daemon server');

  cmd
    .command('start')
    .description('Start the ContextOS daemon server')
    .option('--port <number>', 'Port to listen on', (val) => parseInt(val, 10), 4545)
    .option('--project <path>', 'Override project root directory')
    .action(async (options: { port: number; project?: string }) => {
      const layout = await resolveProjectLayout(
        options.project ? { cwd: options.project } : undefined
      );

      const daemon = new DaemonServer({
        port: options.port,
        projectRoot: layout.projectRoot,
      });

      await daemon.start();
      
      // Keep process alive
      process.on('SIGINT', async () => {
        await daemon.stop();
        process.exit(0);
      });
      process.on('SIGTERM', async () => {
        await daemon.stop();
        process.exit(0);
      });
    });

  return cmd;
}
