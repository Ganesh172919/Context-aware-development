import process from 'node:process';
import { runLocalPlugin, type LocalPluginRunResult } from '../plugins/localPluginRunner.js';

export type PluginRuntimeOptions = {
  projectRoot?: string;
};

export type PluginRunOptions = {
  entry: string;
  input: unknown;
  allowRead?: string[];
  allowWrite?: string[];
  allowChildProcess?: boolean;
  timeoutMs?: number;
};

export class PluginRuntime {
  private readonly projectRoot: string;

  constructor(options?: PluginRuntimeOptions) {
    this.projectRoot = options?.projectRoot ?? process.cwd();
  }

  async run(options: PluginRunOptions): Promise<LocalPluginRunResult> {
    return await runLocalPlugin({
      projectRoot: this.projectRoot,
      entry: options.entry,
      input: options.input,
      ...(options.allowRead !== undefined ? { allowRead: options.allowRead } : {}),
      ...(options.allowWrite !== undefined ? { allowWrite: options.allowWrite } : {}),
      ...(options.allowChildProcess !== undefined
        ? { allowChildProcess: options.allowChildProcess }
        : {}),
      ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {})
    });
  }
}
