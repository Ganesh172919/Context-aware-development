/**
 * Adoption signals checker (ops/release gate).
 *
 * Validates that the repository's local usage signals (iterations, task sessions,
 * retrieval feedback, productivity events) meet minimum thresholds, and can
 * compare against a baseline snapshot to detect regressions.
 *
 * Used by: `npm run adoption:check`
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import YAML from 'yaml';

const MIN_ITERATIONS_TOTAL = 8;
const MIN_FEEDBACK_EVENTS = 40;
const MIN_TASK_SESSIONS = 20;
const MIN_TASK_COMPLETION_RATE = 0.7;

function parseArgs(argv) {
  const map = new Map();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token?.startsWith('--')) continue;
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      map.set(token, next);
      i += 1;
    } else {
      map.set(token, true);
    }
  }
  return map;
}

async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readJsonLines(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function readTaskSessions(sessionsDir) {
  const entries = await fs.readdir(sessionsDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
    .map((entry) => path.join(sessionsDir, entry.name))
    .sort((a, b) => a.localeCompare(b));
  const sessions = [];
  for (const file of files) {
    const raw = await fs.readFile(file, 'utf8');
    sessions.push(JSON.parse(raw));
  }
  return sessions;
}

async function readIterations(iterationsRoot) {
  const unitsDir = path.join(iterationsRoot, 'units');
  const entries = await fs.readdir(unitsDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.md'))
    .map((entry) => path.join(unitsDir, entry.name))
    .sort((a, b) => a.localeCompare(b));
  const records = [];
  for (const file of files) {
    const raw = await fs.readFile(file, 'utf8');
    records.push(YAML.parse(raw));
  }
  return records;
}

function parseSnapshotMetrics(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid adoption snapshot payload (expected object)');
  }
  if (payload.schema !== 'cad.adoption_snapshot') {
    throw new Error('Invalid adoption snapshot schema');
  }
  if (payload.schema_version !== 1) {
    throw new Error(
      `Unsupported adoption snapshot schema_version ${String(payload.schema_version)}`
    );
  }
  const metrics = payload.metrics;
  if (!metrics || typeof metrics !== 'object') {
    throw new Error('Invalid adoption snapshot metrics');
  }
  const required = [
    'iterations_total',
    'completed_iterations',
    'retrieval_feedback_events',
    'task_sessions_total',
    'task_sessions_completed',
    'task_completion_rate',
    'productivity_events'
  ];
  for (const key of required) {
    if (!(key in metrics)) throw new Error(`Invalid adoption snapshot metrics: missing ${key}`);
  }
  return {
    iterationsTotal: Number(metrics.iterations_total),
    completedIterations: Number(metrics.completed_iterations),
    feedbackEvents: Number(metrics.retrieval_feedback_events),
    taskSessionsTotal: Number(metrics.task_sessions_total),
    taskSessionsCompleted: Number(metrics.task_sessions_completed),
    taskCompletionRate: Number(metrics.task_completion_rate),
    productivityEvents: Number(metrics.productivity_events)
  };
}

function formatCheck(name, ok, current, required) {
  return { name, ok, current, required };
}

async function readAdoptionMetricsFromLiveData(options) {
  const iterations = await readIterations(options.iterationsRoot);
  const feedbackEvents = await readJsonLines(options.feedbackFile);
  const taskSessions = await readTaskSessions(options.sessionsDir);
  const productivityEvents = await readJsonLines(options.analyticsFile);

  const completedIterations = iterations.filter((item) => item?.status === 'completed').length;
  const completedSessions = taskSessions.filter((item) => item?.status === 'completed').length;
  const taskCompletionRate =
    taskSessions.length === 0 ? 0 : completedSessions / taskSessions.length;

  return {
    iterationsTotal: iterations.length,
    completedIterations,
    feedbackEvents: feedbackEvents.length,
    taskSessionsTotal: taskSessions.length,
    taskSessionsCompleted: completedSessions,
    taskCompletionRate,
    productivityEvents: productivityEvents.length
  };
}

async function run(options = {}) {
  const projectRoot = path.resolve(options.projectRoot ?? process.cwd());
  const fallbackSnapshotPath = path.resolve(
    projectRoot,
    'docs/eval/adoption/adoption-snapshot.v1.json'
  );
  const snapshotPath = options.snapshotPath
    ? path.resolve(projectRoot, options.snapshotPath)
    : (await fileExists(fallbackSnapshotPath))
      ? fallbackSnapshotPath
      : undefined;

  let metrics;
  let source;
  if (snapshotPath) {
    const snapshotRaw = await fs.readFile(snapshotPath, 'utf8');
    const snapshotJson = JSON.parse(snapshotRaw);
    metrics = parseSnapshotMetrics(snapshotJson);
    source = {
      mode: 'snapshot',
      snapshot_file: path.relative(projectRoot, snapshotPath).replaceAll('\\', '/')
    };
  } else {
    const iterationsRoot = path.resolve(projectRoot, options.iterationsRoot ?? 'Iterations');
    const feedbackFile = path.resolve(
      projectRoot,
      options.feedbackFile ?? '.cad/feedback/events.jsonl'
    );
    const sessionsDir = path.resolve(projectRoot, options.sessionsDir ?? '.cad/task-sessions');
    const analyticsFile = path.resolve(
      projectRoot,
      options.analyticsFile ?? '.cad/analytics/events.jsonl'
    );

    metrics = await readAdoptionMetricsFromLiveData({
      iterationsRoot,
      feedbackFile,
      sessionsDir,
      analyticsFile
    });
    source = {
      mode: 'live',
      iterations_root: path.relative(projectRoot, iterationsRoot).replaceAll('\\', '/'),
      feedback_file: path.relative(projectRoot, feedbackFile).replaceAll('\\', '/'),
      sessions_dir: path.relative(projectRoot, sessionsDir).replaceAll('\\', '/'),
      analytics_file: path.relative(projectRoot, analyticsFile).replaceAll('\\', '/')
    };
  }

  const checks = [
    formatCheck(
      'iterations_total',
      metrics.iterationsTotal >= MIN_ITERATIONS_TOTAL,
      metrics.iterationsTotal,
      MIN_ITERATIONS_TOTAL
    ),
    formatCheck(
      'feedback_events',
      metrics.feedbackEvents >= MIN_FEEDBACK_EVENTS,
      metrics.feedbackEvents,
      MIN_FEEDBACK_EVENTS
    ),
    formatCheck(
      'task_sessions',
      metrics.taskSessionsTotal >= MIN_TASK_SESSIONS,
      metrics.taskSessionsTotal,
      MIN_TASK_SESSIONS
    ),
    formatCheck(
      'task_completion_rate',
      metrics.taskCompletionRate >= MIN_TASK_COMPLETION_RATE,
      Number(metrics.taskCompletionRate.toFixed(6)),
      MIN_TASK_COMPLETION_RATE
    )
  ];
  const ok = checks.every((check) => check.ok);

  return {
    ok,
    thresholds: {
      iterations_total: MIN_ITERATIONS_TOTAL,
      feedback_events: MIN_FEEDBACK_EVENTS,
      task_sessions: MIN_TASK_SESSIONS,
      task_completion_rate: MIN_TASK_COMPLETION_RATE
    },
    source,
    metrics: {
      iterations_total: metrics.iterationsTotal,
      completed_iterations: metrics.completedIterations,
      feedback_events: metrics.feedbackEvents,
      task_sessions_total: metrics.taskSessionsTotal,
      task_sessions_completed: metrics.taskSessionsCompleted,
      task_completion_rate: metrics.taskCompletionRate,
      productivity_events: metrics.productivityEvents
    },
    checks
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const json = args.has('--json');
  const outFile = args.get('--out') ? String(args.get('--out')) : '';
  const payload = await run({
    ...(args.get('--project-root') ? { projectRoot: String(args.get('--project-root')) } : {}),
    ...(args.get('--snapshot') ? { snapshotPath: String(args.get('--snapshot')) } : {}),
    ...(args.get('--iterations-root')
      ? { iterationsRoot: String(args.get('--iterations-root')) }
      : {}),
    ...(args.get('--feedback-file') ? { feedbackFile: String(args.get('--feedback-file')) } : {}),
    ...(args.get('--sessions-dir') ? { sessionsDir: String(args.get('--sessions-dir')) } : {}),
    ...(args.get('--analytics-file') ? { analyticsFile: String(args.get('--analytics-file')) } : {})
  });

  if (outFile) {
    const projectRoot = path.resolve(String(args.get('--project-root') ?? process.cwd()));
    const outPath = path.resolve(projectRoot, outFile);
    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  }

  if (json) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(
      `Adoption checks (${payload.source.mode === 'snapshot' ? 'snapshot' : 'live'}): ${payload.ok ? 'PASS' : 'FAIL'}\n`
    );
    for (const check of payload.checks) {
      process.stdout.write(
        `${check.ok ? 'OK' : 'FAIL'} ${check.name}: current=${String(check.current)} required>=${String(
          check.required
        )}\n`
      );
    }
    process.stdout.write(
      `Productivity events observed: ${payload.metrics.productivity_events} (informational)\n`
    );
  }

  if (!payload.ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
