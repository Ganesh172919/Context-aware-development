import { Command } from 'commander';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { resolveProjectLayout, resolvePathFromProjectRoot } from '../runtime/projectLayout.js';
import {
  createImportedAgentSession,
  writeAgentSession,
  type AgentSession
} from '../telemetry/agentSession.js';

function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const raw = await fs.readFile(filePath, 'utf8');
  return JSON.parse(stripUtf8Bom(raw)) as unknown;
}
import { upsertRecommendationsFromSession } from '../runtime/recommendationQueue.js';

async function collectJsonFiles(inputPath: string): Promise<string[]> {
  const stat = await fs.stat(inputPath);
  if (stat.isFile()) return [inputPath];
  const entries = await fs.readdir(inputPath, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => path.join(inputPath, entry.name))
    .sort();
}

export function createIngestCommands(): Command {
  return new Command('ingest')
    .description('Import external agent-session telemetry into .cad/telemetry/')
    .requiredOption('--file <path>', 'Path to a JSON telemetry file or directory')
    .option('--source <name>', 'Optional source hint: claude_code|codex_cli|copilot|cursor|custom')
    .option('--json', 'Output as JSON')
    .action(async (options: { file: string; source?: string; json?: boolean }) => {
      const layout = await resolveProjectLayout();
      const inputPath = resolvePathFromProjectRoot(layout.projectRoot, options.file.trim());
      const files = await collectJsonFiles(inputPath);
      const imported: AgentSession[] = [];

      for (const filePath of files) {
        const raw = await readJsonFile(filePath);
        const session = createImportedAgentSession({
          raw,
          filePath,
          ...(options.source ? { sourceHint: options.source } : {})
        });
        await writeAgentSession(layout.projectRoot, session);
        await upsertRecommendationsFromSession({
          projectRoot: layout.projectRoot,
          session
        });
        imported.push(session);
      }

      const payload = {
        ok: true,
        imported_count: imported.length,
        sessions: imported.map((session) => ({
          id: session.id,
          title: session.title,
          source_type: session.source_type,
          total_tokens: session.token_usage.total_tokens
        }))
      };

      if (options.json) {
        process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
        return;
      }

      process.stdout.write(`imported_count: ${payload.imported_count}\n`);
      for (const session of imported) {
        process.stdout.write(
          `- ${session.id}\t${session.source_type}\t${session.token_usage.total_tokens} tokens\t${session.title}\n`
        );
      }
    });
}
