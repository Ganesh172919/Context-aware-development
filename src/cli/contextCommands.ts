/**
 * `cad ctx` — Context Store commands.
 *
 * Responsibilities:
 * - List/get/search/validate context units stored under `Context/`.
 * - Add/update/deprecate units from YAML “draft” files.
 * - Regenerate `Context/index.md` (generated index; checked by `cad check`).
 * - Build budgeted “context packages” for tasks/goals (`cad ctx package`).
 * - Provide deterministic semantic-ish search (`cad ctx semsearch`).
 *
 * Important constraints:
 * - Context unit files under `Context/units/` must remain YAML-only.
 * - `Context/seed_context.md` may contain a preamble only before the first `---`.
 *
 * References:
 * - Storage format: `docs/SCHEMA_REFERENCE.md`
 * - CLI reference: `docs/CLI_REFERENCE.md`
 */
import { Command } from 'commander';
import { registerContextDoctorCommands } from './context/doctorCommands.js';
import { registerContextEmbedCommands } from './context/embedCommands.js';
import { registerContextEvalTuneCommands } from './context/evalTuneCommands.js';
import { registerContextIndexCacheCommands } from './context/indexCacheCommands.js';
import { registerContextPackageCommands } from './context/packageCommands.js';
import { registerContextReviewCommands } from './context/reviewCommands.js';
import { registerContextSearchCommands } from './context/searchCommands.js';
import { registerContextSuggestFeedbackCommands } from './context/suggestFeedbackCommands.js';
import { registerContextUnitCommands } from './context/unitCommands.js';
import { registerContextValueCommands } from './context/valueCommands.js';

export function createContextCommands(): Command {
  const cmd = new Command('ctx').description('Manage context units in Context/');

  registerContextUnitCommands(cmd);
  registerContextSearchCommands(cmd);
  registerContextReviewCommands(cmd);
  registerContextValueCommands(cmd);
  registerContextIndexCacheCommands(cmd);
  registerContextEmbedCommands(cmd);
  registerContextPackageCommands(cmd);
  registerContextSuggestFeedbackCommands(cmd);
  registerContextDoctorCommands(cmd);
  registerContextEvalTuneCommands(cmd);

  return cmd;
}
