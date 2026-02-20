#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import process from 'node:process';

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

type PluginModule = {
  run?: (input: unknown, ctx: { projectRoot: string }) => unknown;
  default?: (input: unknown, ctx: { projectRoot: string }) => unknown;
};

async function main(): Promise<void> {
  const entryPath = (process.env.CAD_PLUGIN_ENTRY ?? '').trim();
  const projectRoot = (process.env.CAD_PLUGIN_PROJECT_ROOT ?? '').trim();
  if (!entryPath) throw new Error('Missing CAD_PLUGIN_ENTRY');
  if (!projectRoot) throw new Error('Missing CAD_PLUGIN_PROJECT_ROOT');

  const raw = (await readStdin()).trim();
  const input = raw.length > 0 ? (JSON.parse(raw) as unknown) : {};

  const mod = (await import(pathToFileURL(entryPath).href)) as PluginModule;
  const fn =
    typeof mod.run === 'function'
      ? mod.run
      : typeof mod.default === 'function'
        ? mod.default
        : null;
  if (!fn) throw new Error('Plugin must export `run(input, ctx)` or default export a function');

  const output = await Promise.resolve(fn(input, { projectRoot }));
  process.stdout.write(`${JSON.stringify({ ok: true, output })}\n`);
}

main().catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  process.exitCode = 1;
});
