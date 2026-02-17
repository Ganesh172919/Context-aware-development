import { Command } from 'commander';
import process from 'node:process';
import {
  LeaseResourceTypeSchema,
  listLeases,
  releaseLeaseById,
  releaseLeaseByResource,
  type LeaseResourceType
} from '../runtime/leases.js';
import { resolveProjectLayout } from '../runtime/projectLayout.js';

function parseLeaseResourceType(raw: string | undefined): LeaseResourceType | undefined {
  if (!raw) return undefined;
  return LeaseResourceTypeSchema.parse(raw.trim().toLowerCase());
}

function inferLeaseResourceType(value: string): LeaseResourceType | undefined {
  const normalized = value.trim().toUpperCase();
  if (normalized.startsWith('TSK-')) return 'task_session';
  if (normalized.startsWith('ITER-')) return 'iteration';
  return undefined;
}

export function createLeasesCommands(): Command {
  const cmd = new Command('leases').description('Runtime coordination leases');

  cmd
    .command('list')
    .description('List active leases under .cad/leases')
    .option('--json', 'Output as JSON')
    .action(async (options: { json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const leases = await listLeases({ projectRoot: layout.projectRoot });
      if (options.json) {
        process.stdout.write(`${JSON.stringify(leases, null, 2)}\n`);
        return;
      }
      if (leases.length === 0) {
        process.stdout.write('No active leases.\n');
        return;
      }
      for (const lease of leases) {
        process.stdout.write(
          `${lease.id}\t${lease.resource_type}\t${lease.resource_id}\t${lease.owner}\t${lease.acquired_at}\n`
        );
      }
    });

  cmd
    .command('release')
    .description('Release a lease by lease id or resource id')
    .argument('<value>', 'Lease id (LSE-...) or resource id (TSK-...|ITER-...)')
    .option('--type <kind>', 'Resource type when <value> is not inferable: task_session|iteration')
    .action(async (value: string, options: { type?: string }) => {
      const layout = await resolveProjectLayout();
      const trimmed = value.trim();
      if (!trimmed) throw new Error('Lease id/resource id must not be empty');

      if (trimmed.toUpperCase().startsWith('LSE-')) {
        const released = await releaseLeaseById(
          { id: trimmed },
          { projectRoot: layout.projectRoot }
        );
        if (!released) {
          process.stderr.write(`Lease not found: ${trimmed}\n`);
          process.exitCode = 1;
          return;
        }
        process.stdout.write(`Released lease ${trimmed}\n`);
        return;
      }

      const resourceType = parseLeaseResourceType(options.type) ?? inferLeaseResourceType(trimmed);
      if (!resourceType) {
        throw new Error(
          `Unable to infer lease resource type from ${trimmed}; pass --type task_session|iteration`
        );
      }
      const released = await releaseLeaseByResource(
        { resource_type: resourceType, resource_id: trimmed },
        { projectRoot: layout.projectRoot }
      );
      if (!released) {
        process.stderr.write(`Lease not found for ${resourceType}:${trimmed}\n`);
        process.exitCode = 1;
        return;
      }
      process.stdout.write(`Released lease for ${resourceType}:${trimmed}\n`);
    });

  return cmd;
}
