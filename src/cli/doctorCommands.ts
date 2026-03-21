import { Command } from 'commander';
import process from 'node:process';
import { resolveProjectLayout } from '../runtime/projectLayout.js';
import { runDoctor } from '../runtime/doctor.js';
import { color, renderKeyValueRows } from './tty.js';

function symbolFor(status: 'ok' | 'warn' | 'fail'): string {
  if (status === 'ok') return color('OK  ', 'green');
  if (status === 'warn') return color('WARN', 'yellow');
  return color('FAIL', 'red');
}

export function createDoctorCommands(): Command {
  return new Command('doctor')
    .description('Validate prerequisites, key files, and localhost readiness')
    .option('--local-stack', 'Include Docker and Supabase CLI checks for `cad local up`')
    .option('--no-python', 'Skip optional Python runtime checks')
    .option('--json', 'Output as JSON')
    .action(
      async (options: { localStack?: boolean; python?: boolean; json?: boolean }) => {
        const layout = await resolveProjectLayout();
        const report = await runDoctor({
          projectRoot: layout.projectRoot,
          includeLocalStackPrereqs: options.localStack ?? false,
          includePython: options.python ?? true
        });

        if (options.json) {
          process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
          if (!report.ok) process.exitCode = 1;
          return;
        }

        process.stdout.write(
          `${color('ContextOS Doctor', 'bold')}\n${renderKeyValueRows([
            ['project_root', layout.projectRoot],
            [
              'summary',
              `ok=${report.summary.ok} warn=${report.summary.warn} fail=${report.summary.fail}`
            ]
          ])}\n\n`
        );

        for (const check of report.checks) {
          process.stdout.write(`${symbolFor(check.status)} ${check.name}\n`);
          process.stdout.write(`     ${check.detail}\n`);
          if (check.remediation) process.stdout.write(`     fix: ${check.remediation}\n`);
        }

        if (!report.ok) process.exitCode = 1;
      }
    );
}
