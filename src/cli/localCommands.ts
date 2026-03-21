import { Command } from 'commander';
import process from 'node:process';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { runDoctor } from '../runtime/doctor.js';
import { localStackDown, localStackStatus, localStackUp } from '../local/localStack.js';
import { seedDemoData } from '../demo/seed.js';
import { color, renderKeyValueRows } from './tty.js';

export function createLocalCommands(): Command {
  const cmd = new Command('local').description('Local-first stack bootstrap (Cloud dev + worker)');

  cmd
    .command('up')
    .description('Start local Cloud dev stack (Supabase + web + worker) and link this repo')
    .option('--port <n>', 'Port for Cloud web (default: 3000)', (v) => Number(v), 3000)
    .option('--reset-supabase', 'Run `supabase db reset` after start (destructive)', false)
    .option('--no-worker', 'Do not start local worker loop')
    .option('--no-runner', 'Do not start local runner daemon')
    .option('--no-install-web-deps', 'Skip npm install in cloud/apps/web')
    .option('--demo', 'Seed disposable demo telemetry and usage data after boot')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        port: number;
        resetSupabase: boolean;
        worker?: boolean;
        runner?: boolean;
        installWebDeps?: boolean;
        demo?: boolean;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const doctor = await runDoctor({
          projectRoot: layout.projectRoot,
          includeLocalStackPrereqs: true,
          includePython: false
        });
        if (!doctor.ok) {
          if (options.json) {
            process.stdout.write(
              `${JSON.stringify(
                {
                  ok: false,
                  error: 'Doctor checks failed',
                  doctor
                },
                null,
                2
              )}\n`
            );
          } else {
            process.stderr.write('cad doctor reported blocking local-stack prerequisites:\n');
            for (const check of doctor.checks.filter((item) => item.status === 'fail')) {
              process.stderr.write(`- ${check.name}: ${check.detail}\n`);
            }
          }
          process.exitCode = 1;
          return;
        }
        const result = await localStackUp({
          projectRoot: layout.projectRoot,
          port: options.port,
          resetSupabase: options.resetSupabase,
          startWorker: options.worker ?? true,
          startRunner: options.runner ?? true,
          installWebDeps: options.installWebDeps ?? true
        });
        const demo =
          result.ok && options.demo
            ? await seedDemoData({ projectRoot: layout.projectRoot, includeCloud: true })
            : null;

        if (options.json) {
          process.stdout.write(
            `${JSON.stringify(
              {
                ...result,
                ...(demo ? { demo } : {})
              },
              null,
              2
            )}\n`
          );
          if (!result.ok) process.exitCode = 1;
          return;
        }

        if (!result.ok) {
          process.stderr.write(`${result.error ?? 'local up failed'}\n`);
          process.exitCode = 1;
          return;
        }

        process.stdout.write(`${color('ContextOS Local Stack', 'bold')}\n`);
        process.stdout.write(
          `${renderKeyValueRows([
            ['cloud_web_url', result.web_url ?? '(unset)'],
            ['processes', String(result.processes.length)],
            ['warnings', String(result.warnings.length)]
          ])}\n`
        );
        if (demo) {
          process.stdout.write(
            `demo_seeded: ${demo.seeded_sessions.join(', ')} (${demo.uploaded_usage_events} usage events)\n`
          );
        }
        if (result.warnings.length > 0) {
          process.stdout.write(`warnings: ${result.warnings.length}\n`);
          for (const w of result.warnings) process.stdout.write(`- ${w}\n`);
        }
      }
    );

  cmd
    .command('down')
    .description('Stop local Cloud dev processes and Supabase')
    .option('--no-supabase', 'Do not stop Supabase containers')
    .option('--json', 'Output as JSON')
    .action(async (options: { supabase?: boolean; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const result = await localStackDown({
        projectRoot: layout.projectRoot,
        stopSupabase: options.supabase ?? true
      });

      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        if (!result.ok) process.exitCode = 1;
        return;
      }

      if (!result.ok) {
        process.stderr.write(`${result.error ?? 'local down failed'}\n`);
        process.exitCode = 1;
        return;
      }

      process.stdout.write(`stopped: ${result.stopped.join(', ')}\n`);
      if (result.warnings.length > 0) {
        process.stdout.write(`warnings: ${result.warnings.length}\n`);
        for (const w of result.warnings) process.stdout.write(`- ${w}\n`);
      }
    });

  cmd
    .command('status')
    .description('Show local stack process status')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const result = await localStackStatus({ projectRoot: layout.projectRoot });

      if (options.json) {
        process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
        return;
      }

      process.stdout.write(`${color('Local Stack Status', 'bold')}\n`);
      process.stdout.write(`web_url: ${result.web_url ?? '(unset)'}\n`);
      for (const proc of result.processes) {
        process.stdout.write(
          `${proc.alive ? 'RUNNING' : 'STOPPED'}\t${proc.name}\tpid=${proc.pid}\tlog=${proc.log_path}\n`
        );
      }
    });

  return cmd;
}
