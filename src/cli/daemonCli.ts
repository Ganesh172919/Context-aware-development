/**
 * `cad daemon` CLI commands: start | status | stop
 *
 * Lifecycle management for the ContextOS local daemon.
 * Runtime state is persisted under `.cad/daemon/`:
 *   - daemon.pid  — PID of the running process
 *   - daemon.json — { port, pid, projectRoot, startedAt }
 *   - token       — auth token for WebSocket connections
 */
import { Command } from 'commander';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { DaemonServer } from '../daemon/daemonServer.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';

interface DaemonInfo {
  port: number;
  pid: number;
  projectRoot: string;
  startedAt: string;
}

function readDaemonInfo(projectRoot: string): DaemonInfo | null {
  const infoPath = path.join(projectRoot, '.cad', 'daemon', 'daemon.json');
  try {
    const raw = fs.readFileSync(infoPath, 'utf-8');
    return JSON.parse(raw) as DaemonInfo;
  } catch {
    return null;
  }
}

function isDaemonRunning(info: DaemonInfo): boolean {
  try {
    // Signal 0 doesn't kill the process — just checks if it exists
    process.kill(info.pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function createDaemonCommands(): Command {
  const cmd = new Command('daemon').description(
    'Manage the ContextOS local daemon (real-time IDE backend)',
  );

  // -----------------------------------------------------------------------
  // cad daemon start
  // -----------------------------------------------------------------------
  cmd
    .command('start')
    .description('Start the ContextOS daemon server')
    .option('--port <number>', 'Port to listen on', (val) => parseInt(val, 10), 7483)
    .option('--project <path>', 'Override project root directory')
    .option('--no-auth', 'Disable token authentication (for development)')
    .action(
      async (options: { port: number; project?: string; auth?: boolean }) => {
        const layout = await resolveProjectLayout(
          options.project ? { cwd: options.project } : undefined,
        );

        // Check if daemon is already running
        const existing = readDaemonInfo(layout.projectRoot);
        if (existing && isDaemonRunning(existing)) {
          process.stdout.write(
            `Daemon already running (pid=${existing.pid}, port=${existing.port})\n`,
          );
          return;
        }

        const daemon = new DaemonServer({
          port: options.port,
          projectRoot: layout.projectRoot,
          noAuth: options.auth === false,
        });

        await daemon.start();

        process.stdout.write(
          `ContextOS daemon started on 127.0.0.1:${options.port} (pid=${process.pid})\n`,
        );

        // Keep process alive
        process.on('SIGINT', async () => {
          await daemon.stop();
          process.exit(0);
        });
        process.on('SIGTERM', async () => {
          await daemon.stop();
          process.exit(0);
        });
      },
    );

  // -----------------------------------------------------------------------
  // cad daemon status
  // -----------------------------------------------------------------------
  cmd
    .command('status')
    .description('Show daemon status')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const info = readDaemonInfo(layout.projectRoot);

      if (!info) {
        if (options.json) {
          process.stdout.write(JSON.stringify({ running: false }) + '\n');
        } else {
          process.stdout.write('Daemon is not running (no runtime files found)\n');
        }
        return;
      }

      const running = isDaemonRunning(info);
      const tokenPath = path.join(layout.projectRoot, '.cad', 'daemon', 'token');
      const hasToken = fs.existsSync(tokenPath);

      if (options.json) {
        process.stdout.write(
          JSON.stringify({ running, ...info, hasToken }) + '\n',
        );
      } else {
        process.stdout.write(
          [
            `running: ${running}`,
            `pid: ${info.pid}`,
            `port: ${info.port}`,
            `projectRoot: ${info.projectRoot}`,
            `startedAt: ${info.startedAt}`,
            `auth: ${hasToken ? 'token' : 'none'}`,
          ].join('\n') + '\n',
        );
      }

      if (!running) {
        process.stdout.write(
          'Note: Runtime files exist but process is not running. Run `cad daemon stop` to clean up.\n',
        );
      }
    });

  // -----------------------------------------------------------------------
  // cad daemon stop
  // -----------------------------------------------------------------------
  cmd
    .command('stop')
    .description('Stop the running daemon')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const info = readDaemonInfo(layout.projectRoot);

      if (!info) {
        if (options.json) {
          process.stdout.write(JSON.stringify({ ok: true, message: 'No daemon running' }) + '\n');
        } else {
          process.stdout.write('No daemon running\n');
        }
        return;
      }

      let killed = false;
      if (isDaemonRunning(info)) {
        try {
          process.kill(info.pid, 'SIGTERM');
          killed = true;
        } catch {
          // Process may have already exited
        }
      }

      // Clean up runtime files
      const daemonDir = path.join(layout.projectRoot, '.cad', 'daemon');
      for (const file of ['daemon.pid', 'daemon.json']) {
        try {
          fs.unlinkSync(path.join(daemonDir, file));
        } catch {}
      }

      if (options.json) {
        process.stdout.write(
          JSON.stringify({ ok: true, pid: info.pid, killed }) + '\n',
        );
      } else {
        process.stdout.write(
          killed
            ? `Stopped daemon (pid=${info.pid})\n`
            : `Cleaned up stale daemon files (pid=${info.pid} was not running)\n`,
        );
      }
    });

  return cmd;
}
