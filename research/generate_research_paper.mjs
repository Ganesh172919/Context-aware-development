#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const researchDir = scriptDir;
const assetsDir = path.join(researchDir, 'assets');
const dataDir = path.join(researchDir, 'data');

const releaseSnapshot = {
  verifiedAt: '2026-03-20',
  releaseVerifyPassed: true,
  releaseVerifyDurationMs: 567_188,
  testFilesPassed: 89,
  testsPassed: 264,
  productionAuditVulnerabilities: 0,
  packVerifyPassed: true,
  vscodePackagePassed: true,
  websiteBuildPassed: true,
  labsSmokePassed: true,
  openApiV2OperationCount: 11,
  openApiV3OperationCount: 21
};

async function main() {
  await fs.mkdir(assetsDir, { recursive: true });
  await fs.mkdir(dataDir, { recursive: true });

  const inventory = await readRepoFile('docs/FILE_INVENTORY.md');
  const coverageIndex = await readRepoFile('coverage/index.html');
  const packageJson = JSON.parse(await readRepoFile('package.json'));
  const ciWorkflow = await readRepoFile('.github/workflows/ci.yml');
  const cdWorkflow = await readRepoFile('.github/workflows/cd.yml');
  const cliHelp = execNode(['dist/cli.js', '--help']);

  const metrics = {
    generatedAt: new Date().toISOString(),
    inventory: collectInventoryStats(inventory),
    coverage: collectCoverageStats(coverageIndex),
    cli: collectCliStats(cliHelp),
    workspaces: await collectWorkspaceStats(packageJson.workspaces ?? []),
    workflows: {
      ciJobs: countJobs(ciWorkflow),
      releaseJobs: countJobs(cdWorkflow)
    },
    bundledPackages: packageJson.bundleDependencies ?? [],
    releaseSnapshot
  };

  await fs.writeFile(
    path.join(dataDir, 'research_metrics.json'),
    `${JSON.stringify(metrics, null, 2)}\n`,
    'utf8'
  );

  const figures = {
    topology: buildTopologySvg(),
    pipeline: buildReleasePipelineSvg(metrics),
    laneDistribution: buildLaneDistributionSvg(metrics.inventory)
  };

  await fs.writeFile(path.join(assetsDir, 'figure_topology.svg'), figures.topology, 'utf8');
  await fs.writeFile(path.join(assetsDir, 'figure_release_pipeline.svg'), figures.pipeline, 'utf8');
  await fs.writeFile(
    path.join(assetsDir, 'figure_lane_distribution.svg'),
    figures.laneDistribution,
    'utf8'
  );

  const html = buildPaperHtml(metrics);
  await fs.writeFile(path.join(researchDir, 'contextos_cli_first_case_study.html'), html, 'utf8');

  process.stdout.write('Wrote research metrics, figures, and HTML paper.\n');
}

async function readRepoFile(relativePath) {
  return fs.readFile(path.join(repoRoot, relativePath), 'utf8');
}

function execNode(args) {
  return execFileSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: 'utf8'
  });
}

function collectInventoryStats(markdown) {
  const filesIndexedMatch = markdown.match(/Files indexed: \*\*(\d+)\*\*/u);
  const filesIndexed = filesIndexedMatch ? Number(filesIndexedMatch[1]) : 0;

  const laneCounts = new Map();
  const maturityCounts = new Map();

  for (const line of markdown.split(/\r?\n/u)) {
    if (!line.startsWith('|')) continue;
    if (/^\|[- ]+\|/u.test(line)) continue;
    if (line.includes(' Path ') || line.includes(' Lane ') || line.includes(' Maturity ')) continue;

    const parts = line
      .split('|')
      .slice(1, -1)
      .map((part) => part.trim());
    if (parts.length < 11) continue;

    const lane = stripTicks(parts[3]);
    const maturity = stripTicks(parts[4]);
    if (!lane || !maturity || lane === 'Lane' || maturity === 'Maturity') continue;

    laneCounts.set(lane, (laneCounts.get(lane) ?? 0) + 1);
    maturityCounts.set(maturity, (maturityCounts.get(maturity) ?? 0) + 1);
  }

  return {
    filesIndexed,
    laneCounts: Object.fromEntries(
      [...laneCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    ),
    maturityCounts: Object.fromEntries(
      [...maturityCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))
    )
  };
}

function collectCoverageStats(html) {
  const metrics = {};
  const regex =
    /<span class="strong">\s*([0-9.]+)%\s*<\/span>\s*<span class="quiet">([^<]+)<\/span>\s*<span class='fraction'>([^<]+)<\/span>/gu;
  for (const match of html.matchAll(regex)) {
    metrics[match[2].trim().toLowerCase()] = {
      pct: Number(match[1]),
      fraction: match[3].trim()
    };
  }
  return metrics;
}

function collectCliStats(helpText) {
  const commandLines = helpText
    .split(/\r?\n/u)
    .filter((line) => /^  \S/u.test(line))
    .filter((line) => !line.includes('--version'))
    .filter((line) => !line.includes('--project-root'))
    .filter((line) => !line.includes('--cache-policy'))
    .filter((line) => !line.includes('display help for command'));

  const commands = commandLines.map((line) => line.trim().split(/\s{2,}/u)[0]);
  const experimental = commandLines
    .filter((line) => line.includes('[experimental]'))
    .map((line) => line.trim().split(/\s{2,}/u)[0]);

  return {
    commandCount: commands.length,
    commands,
    experimentalCount: experimental.length,
    experimentalCommands: experimental
  };
}

async function collectWorkspaceStats(patterns) {
  const concreteWorkspaces = [];
  for (const pattern of patterns) {
    const normalized = pattern.split(path.sep).join('/');
    if (!normalized.includes('*')) {
      concreteWorkspaces.push(normalized);
      continue;
    }
    if (!normalized.endsWith('/*')) continue;
    const baseDir = normalized.slice(0, -2);
    const entries = await fs.readdir(path.join(repoRoot, baseDir), { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const manifestPath = path.join(repoRoot, baseDir, entry.name, 'package.json');
      try {
        await fs.access(manifestPath);
        concreteWorkspaces.push(`${baseDir}/${entry.name}`);
      } catch {
        // ignore
      }
    }
  }
  concreteWorkspaces.sort((a, b) => a.localeCompare(b));
  return {
    patternCount: patterns.length,
    concreteCount: concreteWorkspaces.length,
    concreteWorkspaces
  };
}

function countJobs(workflowText) {
  const afterJobs = workflowText.split(/\njobs:\n/u)[1] ?? '';
  const matches = afterJobs.match(/^  [a-z0-9-]+:\s*$/gmu) ?? [];
  return matches.length;
}

function buildTopologySvg() {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="640" viewBox="0 0 1100 640">',
    '<rect width="1100" height="640" fill="#fcfbf7"/>',
    '<text x="60" y="54" font-family="Georgia, serif" font-size="28" fill="#172033">ContextOS Product Topology</text>',
    '<text x="60" y="82" font-family="Arial, sans-serif" font-size="14" fill="#5b6474">CLI-first core with optional Cloud, thin IDE integration, and explicitly separate research and labs lanes.</text>',
    box(60, 130, 220, 92, '#f4efe2', '#9e7a22', 'Structured Stores', [
      'Context/',
      'Iterations/',
      'Registries + research state'
    ]),
    box(340, 110, 420, 130, '#e6f0ff', '#2c5aa0', 'Core Runtime', [
      'retrieval engine',
      'context packaging',
      'local agent + safety',
      'runtime caches + artifacts'
    ]),
    box(340, 286, 200, 96, '#ebf7f0', '#2f7a53', 'Stable Interfaces', [
      'cad CLI',
      'TypeScript SDK'
    ]),
    box(600, 286, 180, 96, '#fff0e7', '#b8652f', 'Cloud Control Plane', [
      'web dashboard + API',
      'worker + runners'
    ]),
    box(820, 286, 180, 96, '#f3ebff', '#6a45b8', 'VS Code Wrapper', [
      'CLI-driven UX',
      'opt-in experimental daemon'
    ]),
    box(340, 450, 180, 92, '#f6f6f6', '#6b7280', 'Website / Docs', [
      'reference',
      'marketing + onboarding'
    ]),
    box(560, 450, 180, 92, '#f6f6f6', '#6b7280', 'Research Lane', [
      'theory corpus',
      'reproducibility assets'
    ]),
    box(780, 450, 180, 92, '#f6f6f6', '#6b7280', 'Labs Python', [
      'separate runtime',
      'experimental API surface'
    ]),
    arrow(280, 176, 340, 176, '#51607a'),
    arrow(550, 240, 550, 286, '#51607a'),
    arrow(540, 334, 600, 334, '#51607a'),
    arrow(540, 334, 820, 334, '#51607a'),
    dashedArrow(430, 382, 430, 450, '#7f8896'),
    dashedArrow(670, 382, 650, 450, '#7f8896'),
    dashedArrow(900, 382, 870, 450, '#7f8896'),
    '<text x="342" y="270" font-family="Arial, sans-serif" font-size="12" fill="#51607a">Canonical execution and product logic lives here.</text>',
    '</svg>'
  ].join('');
}

function buildReleasePipelineSvg(metrics) {
  const minutes = (metrics.releaseSnapshot.releaseVerifyDurationMs / 60000).toFixed(2);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="520" viewBox="0 0 1100 520">',
    '<rect width="1100" height="520" fill="#fbfcfe"/>',
    '<text x="60" y="50" font-family="Georgia, serif" font-size="28" fill="#172033">Release Verification Pipeline</text>',
    `<text x="60" y="78" font-family="Arial, sans-serif" font-size="14" fill="#5b6474">Observed passing snapshot: release:verify completed in ${minutes} minutes on ${metrics.releaseSnapshot.verifiedAt}.</text>`,
    box(60, 130, 170, 82, '#eef4ff', '#3f67b1', 'Formatting + Lint', ['Prettier', 'ESLint']),
    box(270, 130, 170, 82, '#eef4ff', '#3f67b1', 'Compile Integrity', ['typecheck', 'build']),
    box(480, 130, 170, 82, '#eef4ff', '#3f67b1', 'Docs Gate', ['generation', 'link checks']),
    box(690, 130, 170, 82, '#eef4ff', '#3f67b1', 'Tests + Coverage', [
      `${metrics.releaseSnapshot.testFilesPassed} files`,
      `${metrics.releaseSnapshot.testsPassed} tests`
    ]),
    box(900, 130, 140, 82, '#eef4ff', '#3f67b1', 'API Checks', ['OpenAPI v2', 'OpenAPI v3']),
    box(120, 310, 190, 88, '#eef8f0', '#3d7c53', 'Satellite Lanes', [
      'website build',
      'VSIX packaging',
      'Labs smoke test'
    ]),
    box(360, 310, 190, 88, '#eef8f0', '#3d7c53', 'Artifact Validation', [
      'npm pack install smoke',
      'SDK import smoke'
    ]),
    box(600, 310, 190, 88, '#eef8f0', '#3d7c53', 'Compliance', [
      'license metadata',
      'packaged prod audit = 0 vulns'
    ]),
    box(840, 310, 190, 88, '#fff3ea', '#b76a36', 'Release Workflow', [
      'container smoke',
      'staging / production deploy'
    ]),
    arrow(230, 171, 270, 171, '#51607a'),
    arrow(440, 171, 480, 171, '#51607a'),
    arrow(650, 171, 690, 171, '#51607a'),
    arrow(860, 171, 900, 171, '#51607a'),
    arrow(170, 212, 170, 310, '#51607a'),
    arrow(405, 212, 455, 310, '#51607a'),
    arrow(745, 212, 695, 310, '#51607a'),
    arrow(970, 212, 935, 310, '#51607a'),
    '</svg>'
  ].join('');
}

function buildLaneDistributionSvg(inventory) {
  const entries = Object.entries(inventory.laneCounts).sort((a, b) => b[1] - a[1]);
  const maxValue = Math.max(...entries.map(([, value]) => value));
  const chartWidth = 700;
  const startX = 250;
  const startY = 90;
  const rowHeight = 60;
  const height = 120 + entries.length * rowHeight;
  const bars = entries
    .map(([lane, value], index) => {
      const width = Math.round((value / maxValue) * chartWidth);
      const y = startY + index * rowHeight;
      return [
        `<text x="60" y="${y + 24}" font-family="Arial, sans-serif" font-size="18" fill="#243047">${escapeXml(
          lane
        )}</text>`,
        `<rect x="${startX}" y="${y}" width="${width}" height="28" rx="8" fill="${laneColor(lane)}"/>`,
        `<text x="${startX + width + 12}" y="${y + 21}" font-family="Arial, sans-serif" font-size="16" fill="#243047">${value}</text>`
      ].join('');
    })
    .join('');

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<svg xmlns="http://www.w3.org/2000/svg" width="1100" height="${height}" viewBox="0 0 1100 ${height}">`,
    `<rect width="1100" height="${height}" fill="#ffffff"/>`,
    '<text x="60" y="44" font-family="Georgia, serif" font-size="28" fill="#172033">Lane Distribution Across Indexed Files</text>',
    '<text x="60" y="70" font-family="Arial, sans-serif" font-size="14" fill="#5b6474">The core CLI/SDK dominates the repository, while Cloud and docs remain substantial secondary lanes.</text>',
    bars,
    '</svg>'
  ].join('');
}

function buildPaperHtml(metrics) {
  const releaseMinutes = (metrics.releaseSnapshot.releaseVerifyDurationMs / 60000).toFixed(2);
  const laneRows = Object.entries(metrics.inventory.laneCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([lane, count]) => {
      const pct = ((count / metrics.inventory.filesIndexed) * 100).toFixed(1);
      return `<tr><td>${escapeHtml(lane)}</td><td>${count}</td><td>${pct}%</td></tr>`;
    })
    .join('');
  const maturityRows = Object.entries(metrics.inventory.maturityCounts)
    .sort((a, b) => b[1] - a[1])
    .map(([maturity, count]) => {
      const pct = ((count / metrics.inventory.filesIndexed) * 100).toFixed(1);
      return `<tr><td>${escapeHtml(maturity)}</td><td>${count}</td><td>${pct}%</td></tr>`;
    })
    .join('');
  const experimentalTags = metrics.cli.experimentalCommands
    .map((command) => `<code>${escapeHtml(command)}</code>`)
    .join(', ');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>From Research Repository to CLI-First Developer Platform: A ContextOS Case Study</title>
  <style>
    @page { size: A4; margin: 14mm 12mm 16mm 12mm; }
    :root {
      --ink: #162132;
      --muted: #5c6678;
      --line: #d7dce5;
      --soft: #f5f7fb;
      --accent-soft: #eaf1ff;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: Georgia, "Times New Roman", serif;
      color: var(--ink);
      background: white;
      line-height: 1.5;
      font-size: 11pt;
    }
    main { max-width: 960px; margin: 0 auto; }
    h1, h2, h3 { break-after: avoid; color: #14213a; margin: 0 0 0.35rem; }
    h1 { font-size: 26pt; line-height: 1.15; }
    h2 { font-size: 17pt; margin-top: 1.6rem; padding-top: 0.4rem; border-top: 1px solid var(--line); }
    h3 { font-size: 13pt; margin-top: 1rem; }
    p, li { font-size: 11pt; }
    .hero { padding: 0.4rem 0 1rem; border-bottom: 2px solid #d8e1ef; margin-bottom: 1rem; }
    .subtitle { color: var(--muted); font-family: Arial, sans-serif; font-size: 11pt; margin: 0.4rem 0 0.75rem; }
    .meta { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-top: 1rem; }
    .meta-card { background: var(--soft); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
    .meta-card .label { font-family: Arial, sans-serif; font-size: 8.5pt; color: var(--muted); text-transform: uppercase; letter-spacing: 0.06em; }
    .meta-card .value { font-size: 16pt; margin-top: 4px; font-weight: 700; }
    .abstract, .callout { background: linear-gradient(180deg, #f8fbff 0%, #f4f6fb 100%); border: 1px solid #d8e1ef; border-radius: 12px; padding: 14px 16px; margin: 1rem 0; }
    .callout { background: #fcfbf7; border-color: #e7dcc2; }
    figure { margin: 1rem 0 1.25rem; break-inside: avoid; }
    figure img { width: 100%; border: 1px solid var(--line); border-radius: 12px; background: white; }
    figcaption { font-family: Arial, sans-serif; color: var(--muted); font-size: 9.5pt; margin-top: 6px; }
    table { width: 100%; border-collapse: collapse; margin: 0.8rem 0 1.1rem; font-size: 10pt; break-inside: avoid; }
    th, td { border: 1px solid var(--line); padding: 8px 9px; vertical-align: top; }
    th { background: var(--accent-soft); text-align: left; font-family: Arial, sans-serif; font-weight: 700; }
    .two-col { display: grid; grid-template-columns: 1.15fr 0.85fr; gap: 18px; }
    .refs li { margin-bottom: 0.45rem; word-break: break-word; }
    code { font-family: Consolas, "Courier New", monospace; font-size: 9.5pt; background: #f3f5f8; padding: 0.1rem 0.25rem; border-radius: 4px; }
    .mono { font-family: Consolas, "Courier New", monospace; }
    .small { font-size: 9.5pt; color: var(--muted); }
    ul { margin-top: 0.35rem; }
  </style>
</head>
<body>
<main>
  <section class="hero">
    <h1>From Research Repository to CLI-First Developer Platform: A ContextOS Case Study</h1>
    <p class="subtitle">A repository-scale analysis of how ContextOS was restructured into a production-ready, local-first developer product while preserving research and experimentation lanes.</p>
    <div class="meta">
      <div class="meta-card"><div class="label">Indexed Files</div><div class="value">${metrics.inventory.filesIndexed}</div></div>
      <div class="meta-card"><div class="label">CLI Commands</div><div class="value">${metrics.cli.commandCount}</div></div>
      <div class="meta-card"><div class="label">Concrete Workspaces</div><div class="value">${metrics.workspaces.concreteCount}</div></div>
      <div class="meta-card"><div class="label">Passing Tests</div><div class="value">${metrics.releaseSnapshot.testsPassed}</div></div>
    </div>
  </section>

  <section class="abstract">
    <h2 style="border-top:none; margin-top:0; padding-top:0;">Abstract</h2>
    <p>ContextOS began as a high-ambition repository that mixed developer tooling, research artifacts, hosted control-plane code, editor integration, and experimental runtime surfaces in a single tree. Such repositories often accumulate capability faster than product shape, leaving maintainers with a system that is feature-rich but difficult to release, explain, and govern. This paper analyzes ContextOS as a productionization case study and documents the transition to a CLI-first, local-first developer product.</p>
    <p>The study combines structural audit, interface audit, workflow inspection, and measured verification outputs. The resulting system ships a stable root artifact centered on the <code>cad</code> CLI and TypeScript SDK, while explicitly retaining Cloud, IDE, research, website, and Python labs as distinct maturity lanes. The repository now indexes ${metrics.inventory.filesIndexed} files, exposes ${metrics.cli.commandCount} CLI command groups with ${metrics.cli.experimentalCount} explicitly experimental groups, spans ${metrics.workspaces.concreteCount} concrete workspaces, and passes an end-to-end release gate that includes packaging, coverage, satellite-lane checks, and a production audit of the packaged artifact with zero vulnerabilities observed in that shipped dependency graph. The case suggests that production-readiness in AI developer tooling depends less on reducing scope than on making scope legible, testable, and bounded.</p>
  </section>

  <h2>1. Introduction</h2>
  <p>AI-assisted developer tools routinely start as research-heavy systems: they combine orchestration experiments, retrieval methods, prompt infrastructure, safety logic, and user-facing interfaces before a clear product boundary exists. ContextOS is representative of that pattern. It contains persistent developer memory stores, retrieval and context-packaging logic, a review-first local agent, a Cloud control plane, an editor extension, theory documents, and a Python runtime lane.</p>
  <p>The core productionization challenge was not an absence of functionality. The challenge was that the repository shape obscured what actually shipped, what was experimental, and what release health meant. The main architectural intervention was therefore boundary definition: the CLI and SDK were made canonical, while everything else became an explicitly named lane with its own maturity and CI contract.</p>

  <figure>
    <img src="assets/figure_topology.svg" alt="ContextOS product topology diagram" />
    <figcaption>Figure 1. ContextOS after productionization: structured stores feed a core runtime, which exposes the stable CLI and SDK; Cloud and the VS Code extension wrap the core rather than competing with it.</figcaption>
  </figure>

  <h2>2. Research Questions</h2>
  <ol>
    <li>How can a research-oriented monorepo be transformed into a product that real developers can install, validate, and release?</li>
    <li>What measurable signals indicate that the repository now behaves like a product rather than a loose collection of active experiments?</li>
    <li>How should experimentation remain visible without destabilizing the stable path?</li>
  </ol>

  <h2>3. Methodology</h2>
  <p>The analysis uses four evidence streams. First, a file-by-file inventory classifies every tracked file by lane, maturity, shipped artifact, CI gate, ownership, and edit policy. Second, the stable interface surface is measured by inspecting the CLI help output, workspace layout, and SDK references. Third, release discipline is inspected directly from the CI/CD workflows and release verification scripts. Fourth, empirical results are taken from the current coverage report and a passing release snapshot captured on <span class="mono">${metrics.releaseSnapshot.verifiedAt}</span>.</p>
  <div class="callout">
    <strong>Scope note.</strong> This is a repository and release-engineering study, not a user study. The results characterize architecture, releaseability, and interface clarity. They do not claim developer adoption, subjective usability, or model-quality superiority.
  </div>

  <div class="two-col">
    <div>
      <h3>3.1 Structural audit</h3>
      <p>The generated inventory reports <strong>${metrics.inventory.filesIndexed}</strong> indexed files. Of those, <strong>${metrics.inventory.laneCounts['core-cli-sdk']}</strong> belong to the flagship core lane, followed by <strong>${metrics.inventory.laneCounts['cloud-control-plane']}</strong> in Cloud and <strong>${metrics.inventory.laneCounts['website-docs']}</strong> in docs and website surfaces. This matters because it shows the dominant engineering mass now sits inside the surface that defines product health.</p>
      <h3>3.2 Interface audit</h3>
      <p>The root package exposes <strong>${metrics.cli.commandCount}</strong> CLI command groups. Only <strong>${metrics.cli.experimentalCount}</strong> are explicitly marked experimental: ${experimentalTags}. This is a materially stronger contract than an unlabeled mixed-surface CLI because it gives both users and maintainers a clear notion of what is stable.</p>
    </div>
    <div>
      <h3>3.3 Release audit</h3>
      <p>The repository is organized as <strong>${metrics.workspaces.concreteCount}</strong> concrete workspaces expanded from <strong>${metrics.workspaces.patternCount}</strong> workspace patterns. CI exposes <strong>${metrics.workflows.ciJobs}</strong> explicit jobs and the release workflow exposes <strong>${metrics.workflows.releaseJobs}</strong> jobs. The root package bundles <strong>${metrics.bundledPackages.length}</strong> internal packages, reinforcing that the shipped artifact has a narrow, deliberate boundary.</p>
      <h3>3.4 Empirical artifact audit</h3>
      <p>Coverage and verification were taken from locally generated artifacts: <strong>${metrics.coverage.statements.pct}%</strong> statement coverage, <strong>${metrics.coverage.branches.pct}%</strong> branch coverage, <strong>${metrics.coverage.functions.pct}%</strong> function coverage, and <strong>${metrics.releaseSnapshot.productionAuditVulnerabilities}</strong> vulnerabilities in the packaged production dependency audit.</p>
    </div>
  </div>

  <figure>
    <img src="assets/figure_release_pipeline.svg" alt="Release pipeline diagram" />
    <figcaption>Figure 2. The release gate now verifies the flagship product and the satellite lanes in a single reproducible pipeline, while deployment remains a separate release concern.</figcaption>
  </figure>

  <h2>4. Findings</h2>
  <h3>4.1 Product lanes create operational clarity</h3>
  <p>The lane model is the central organizational improvement. Before productionization, the repository contained strong code but weak product boundaries. After restructuring, the lanes are explicit: <code>core-cli-sdk</code>, <code>cloud-control-plane</code>, <code>ide</code>, <code>website-docs</code>, <code>research</code>, <code>labs-python</code>, and <code>generated</code>. This makes it possible to answer a critical release question immediately: which files define product health and which are parallel surfaces?</p>

  <table>
    <thead><tr><th>Lane</th><th>Files</th><th>Share</th></tr></thead>
    <tbody>${laneRows}</tbody>
  </table>

  <p>The core lane accounts for the majority of repository mass, which is desirable for a CLI-first product. Cloud and website/doc surfaces remain meaningful but secondary. The extension is intentionally small, which supports the architectural decision to keep IDE logic thin and CLI-driven rather than creating an independent execution stack inside the editor.</p>

  <figure>
    <img src="assets/figure_lane_distribution.svg" alt="Lane distribution chart" />
    <figcaption>Figure 3. File-distribution evidence supports the claim that ContextOS is now organized around a primary product lane instead of a flat collection of equally weighted surfaces.</figcaption>
  </figure>

  <h3>4.2 Maturity labels reduce ambiguity without hiding experimentation</h3>
  <p>The maturity distribution is also instructive. The repository labels <strong>${metrics.inventory.maturityCounts.stable}</strong> files as stable, <strong>${metrics.inventory.maturityCounts.beta}</strong> as beta, and <strong>${metrics.inventory.maturityCounts.experimental}</strong> as experimental. The important property is not that experimental code disappears; it is that experimental code becomes visible as experimental. This is especially important in AI tooling, where new orchestration paths and autonomous behaviors are frequently present long before they deserve full support guarantees.</p>

  <table>
    <thead><tr><th>Maturity</th><th>Files</th><th>Share</th></tr></thead>
    <tbody>${maturityRows}</tbody>
  </table>

  <p>ContextOS applies this principle directly to the kernel orchestration path, advanced autonomous agent behavior, daemon-backed IDE features, and the Python labs runtime. The stable path remains the local review-first agent and the CLI/SDK surface.</p>

  <h3>4.3 The CLI is now the canonical contract</h3>
  <p>The interface audit shows that the CLI is broad but bounded. There are <strong>${metrics.cli.commandCount}</strong> command groups covering context management, goals, invariants, bundles, performance, agent workflows, plugins, and optional Cloud operations. The key productionization step was not minimizing this surface; it was labeling and stabilizing it. Five command groups are now overtly experimental instead of being informally unstable.</p>
  <p>The repo also makes the shipped boundary legible. The published root package intentionally ships <code>src/cli.ts</code> and <code>src/cad-sdk/index.ts</code>, while Cloud, website, the VS Code extension, and Python labs remain behind separate boundaries. This distinction is what allows the root package to be audited as a real product artifact.</p>

  <h3>4.4 Release engineering is a first-class architectural property</h3>
  <p>A notable result of the productionization is that release engineering is now part of the architecture, not an afterthought. The CI workflow covers core CLI/SDK, Cloud web, Cloud worker, the extension, website/docs, labs Python, and dependency compliance as separate jobs. The release workflow adds packaged release gates, container smoke tests, and staged deployment. This division matches the lane model and creates traceability from file classification to deployment behavior.</p>

  <h2>5. Empirical Results</h2>
  <table>
    <thead><tr><th>Metric</th><th>Observed Value</th><th>Interpretation</th></tr></thead>
    <tbody>
      <tr><td>Indexed repository files</td><td>${metrics.inventory.filesIndexed}</td><td>Repository scale is large enough to require explicit lane governance.</td></tr>
      <tr><td>Concrete workspaces</td><td>${metrics.workspaces.concreteCount}</td><td>Non-core active surfaces now live behind explicit package/app boundaries.</td></tr>
      <tr><td>CLI command groups</td><td>${metrics.cli.commandCount}</td><td>The public surface is extensive but explicit.</td></tr>
      <tr><td>Explicitly experimental commands</td><td>${metrics.cli.experimentalCount}</td><td>Experimental behavior is visible and contained rather than implicit.</td></tr>
      <tr><td>Passing test files / tests</td><td>${metrics.releaseSnapshot.testFilesPassed} / ${metrics.releaseSnapshot.testsPassed}</td><td>Regression protection exists at repository scale.</td></tr>
      <tr><td>Coverage</td><td>${metrics.coverage.statements.pct}% statements; ${metrics.coverage.branches.pct}% branches; ${metrics.coverage.functions.pct}% functions</td><td>The core product has meaningful automated coverage, though not exhaustive coverage.</td></tr>
      <tr><td>Release verification duration</td><td>${releaseMinutes} minutes</td><td>The full gate is non-trivial but still practical for release snapshots.</td></tr>
      <tr><td>OpenAPI operation count</td><td>${metrics.releaseSnapshot.openApiV2OperationCount} in v2; ${metrics.releaseSnapshot.openApiV3OperationCount} in v3</td><td>Cloud evolution is measurable and version-aware.</td></tr>
      <tr><td>Packaged production audit</td><td>${metrics.releaseSnapshot.productionAuditVulnerabilities} vulnerabilities observed</td><td>The shipped CLI/SDK artifact passed a production dependency audit.</td></tr>
    </tbody>
  </table>

  <p>The release gate is especially important as a result, not just as process. The current snapshot shows that the repository can be formatted, linted, typechecked, built, documentation-verified, tested, coverage-checked, packaged, audited, website-built, VSIX-packaged, and Python-smoke-tested in one end-to-end command. For a repository that also contains research and experimental code, that is a strong indicator of operational maturity.</p>

  <h2>6. Discussion</h2>
  <p>Three design principles appear to matter most in this case.</p>
  <ul>
    <li><strong>Boundary honesty.</strong> Separate what ships from what exists. A production product can include experimental code, but it cannot pretend that every directory has the same release status.</li>
    <li><strong>CLI centrality.</strong> When the editor extension and Cloud layer shell out to or wrap the same core logic, logic drift is reduced and debugging becomes simpler.</li>
    <li><strong>Artifact-based verification.</strong> Auditing the packed artifact rather than the entire workspace is a better measure of flagship release health in a multi-lane repository.</li>
  </ul>
  <p>This pattern is broadly useful for AI developer products. Such systems frequently combine inference-time orchestration, persistent state, retrieval, UI layers, and hosted services. Without an explicit lane model, maintainers face constant ambiguity about what must be stable and what may evolve rapidly.</p>

  <h2>7. Threats to Validity</h2>
  <ul>
    <li>The measurements are repository-snapshot metrics, not longitudinal adoption metrics.</li>
    <li>Coverage measures exercised code, not user value.</li>
    <li>The release snapshot was captured on a single verified date and should be treated as a dated empirical observation, not a timeless property.</li>
    <li>No controlled user study was run, so claims about “real developer use” are architectural and release-oriented rather than behavioral.</li>
  </ul>

  <h2>8. Conclusion</h2>
  <p>ContextOS demonstrates that a research-oriented AI tooling repository can become production-ready without flattening its ambition. The effective move is not to delete research, Cloud, or labs surfaces; it is to make their status explicit, move active non-core code behind real boundaries, and force release health to be measured against the shipped artifact. In this case, the result is a repository whose dominant lane is the core CLI/SDK, whose interfaces now distinguish stable from experimental behavior, and whose flagship release can be verified end to end with a passing packaged production audit.</p>

  <h2>References</h2>
  <ol class="refs">
    <li>[R1] <code>README.md</code>, ContextOS project overview and product lanes.</li>
    <li>[R2] <code>docs/ARCHITECTURE.md</code>, canonical architecture and shipping boundaries.</li>
    <li>[R3] <code>docs/API_REFERENCE.md</code>, TypeScript SDK interface documentation.</li>
    <li>[R4] <code>docs/FILE_INVENTORY.md</code>, generated file-by-file inventory and lane classification.</li>
    <li>[R5] <code>cloud/README.md</code>, Cloud control-plane scope and API versioning.</li>
    <li>[R6] <code>.github/workflows/ci.yml</code>, lane-aware CI workflow.</li>
    <li>[R7] <code>.github/workflows/cd.yml</code>, release and deployment workflow.</li>
    <li>[R8] <code>coverage/index.html</code>, measured code-coverage report.</li>
    <li>[R9] Local <code>npm run release:verify</code> snapshot captured on ${metrics.releaseSnapshot.verifiedAt}.</li>
    <li>[R10] <code>package.json</code>, workspace graph, bundled dependencies, and release scripts.</li>
  </ol>

  <p class="small">Reproduction: <code>node research/generate_research_paper.mjs</code> followed by <code>python research/render_research_paper.py</code>.</p>
</main>
</body>
</html>`;
}

function box(x, y, width, height, fill, stroke, title, lines) {
  const lineHeight = 18;
  const titleY = y + 26;
  const text = lines
    .map(
      (line, index) =>
        `<text x="${x + 16}" y="${titleY + 26 + index * lineHeight}" font-family="Arial, sans-serif" font-size="15" fill="#243047">${escapeXml(line)}</text>`
    )
    .join('');
  return `<g><rect x="${x}" y="${y}" width="${width}" height="${height}" rx="16" fill="${fill}" stroke="${stroke}" stroke-width="2"/><text x="${
    x + 16
  }" y="${titleY}" font-family="Georgia, serif" font-size="20" fill="#172033">${escapeXml(
    title
  )}</text>${text}</g>`;
}

function arrow(x1, y1, x2, y2, color) {
  return `<g stroke="${color}" stroke-width="3" fill="none"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><polygon points="${x2 - 12},${
    y2 - 7
  } ${x2},${y2} ${x2 - 12},${y2 + 7}" fill="${color}" stroke="none"/></g>`;
}

function dashedArrow(x1, y1, x2, y2, color) {
  return `<g stroke="${color}" stroke-width="2.5" stroke-dasharray="8 6" fill="none"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><polygon points="${
    x2 - 10
  },${y2 - 6} ${x2},${y2} ${x2 - 10},${y2 + 6}" fill="${color}" stroke="none"/></g>`;
}

function stripTicks(value) {
  return value.replace(/^`|`$/gu, '');
}

function laneColor(lane) {
  const palette = {
    'core-cli-sdk': '#4f7ed8',
    'cloud-control-plane': '#f2994a',
    'website-docs': '#69b37b',
    'labs-python': '#8d6ad9',
    research: '#7f8c99',
    generated: '#d4a373',
    ide: '#d66fa1'
  };
  return palette[lane] ?? '#9aa6b2';
}

function escapeHtml(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function escapeXml(value) {
  return escapeHtml(value);
}

main().catch((error) => {
  process.stderr.write(
    `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`
  );
  process.exitCode = 1;
});
