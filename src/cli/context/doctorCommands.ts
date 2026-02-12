import type { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { renderContextDoctorMarkdown, runContextDoctor } from '../../context-engine/contextDoctor.js';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../../runtime/projectLayout.js';
import { parsePositiveIntOrThrow, parseYyyyMmDdOrThrow, resolveStoreRoot } from './common.js';

export function registerContextDoctorCommands(cmd: Command): void {
  cmd
    .command('doctor')
    .description('Run context quality guardrails and surface actionable findings')
    .option('--root <path>', 'Context store root (default: ./Context)')
    .option('--today <date>', 'Today date override (YYYY-MM-DD)')
    .option('--max-findings <n>', 'Limit number of findings emitted')
    .option('--format <fmt>', 'Output format: text|json|markdown', 'text')
    .option('--out <file>', 'Write report output to file')
    .option('--json', 'Output as JSON')
    .action(
      async (options: {
        root?: string;
        today?: string;
        maxFindings?: string;
        format?: string;
        out?: string;
        json?: boolean;
      }) => {
        const layout = await resolveProjectLayout();
        const maxFindings = options.maxFindings
          ? parsePositiveIntOrThrow(options.maxFindings, '--max-findings')
          : undefined;
        const storeRoot = resolveStoreRoot(layout, options.root);
        const report = await runContextDoctor({
          projectRoot: layout.projectRoot,
          contextRoot: storeRoot,
          ...(options.today ? { today: parseYyyyMmDdOrThrow(options.today, '--today') } : {}),
          ...(maxFindings !== undefined ? { maxFindings } : {})
        });

        const requestedFormat = options.json ? 'json' : (options.format ?? 'text').trim().toLowerCase();
        if (requestedFormat !== 'text' && requestedFormat !== 'json' && requestedFormat !== 'markdown') {
          throw new Error(`Invalid --format ${options.format}; expected text|json|markdown`);
        }

        let rendered = '';
        if (requestedFormat === 'json') {
          rendered = `${JSON.stringify(report, null, 2)}\n`;
        } else if (requestedFormat === 'markdown') {
          rendered = `${renderContextDoctorMarkdown(report)}\n`;
        } else {
          const lines: string[] = [];
          lines.push(
            `Context doctor findings: ${report.summary.total} (high=${report.summary.by_severity.high ?? 0}, medium=${report.summary.by_severity.medium ?? 0}, low=${report.summary.by_severity.low ?? 0})`
          );
          if (report.grouped_by_unit.length > 0) {
            lines.push('Grouped remediation:');
            for (const group of report.grouped_by_unit) {
              lines.push(
                `- ${group.unit_id} (${group.highest_severity}, ${group.finding_count}) categories=${group.categories.join(', ')}`
              );
              lines.push(`  remediation: ${group.remediation}`);
            }
          }
          lines.push('Detailed findings:');
          for (const finding of report.findings) {
            lines.push(`- ${finding.severity.toUpperCase()} ${finding.unit_id} ${finding.category}: ${finding.message}`);
          }
          rendered = `${lines.join('\n')}\n`;
        }

        if (options.out) {
          const outPath = resolvePathFromProjectRoot(layout.projectRoot, options.out);
          await fs.mkdir(path.dirname(outPath), { recursive: true });
          await fs.writeFile(outPath, rendered, 'utf8');
          process.stdout.write(`Wrote ${path.relative(layout.projectRoot, outPath)}\n`);
          if (!options.json && requestedFormat === 'text') {
            return;
          }
        }

        process.stdout.write(rendered);
      }
    );
}
