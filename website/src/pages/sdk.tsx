import type {ReactNode} from 'react';
import {useState} from 'react';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import Link from '@docusaurus/Link';

type Lang = 'typescript' | 'python' | 'curl';

const installSnippets: Record<Lang, string> = {
  typescript: `npm install context-aware-development`,
  python: `pip install contextos-sdk`,
  curl: `# No installation needed — use the REST API directly`,
};

const quickstartSnippets: Record<Lang, string> = {
  typescript: `import {
  bootstrapPlatform,
  getCodeGenerationEngine,
  getTaskOrchestrator,
  getObservabilityEngine,
} from 'context-aware-development';

// 1. Bootstrap the platform
const platform = await bootstrapPlatform({
  tier: 'pro',
  apiKey: process.env.COS_API_KEY,
  region: 'us-east-1',
});

// 2. Generate code from natural language
const codegen = getCodeGenerationEngine();
const result = await codegen.generate({
  requirement: 'Create a REST API with CRUD for user management',
  framework: 'express',
  database: 'postgresql',
  includeTests: true,
  includeAuth: true,
});
console.log(\`Generated \${result.files.length} files\`);

// 3. Orchestrate complex AI tasks
const orchestrator = getTaskOrchestrator();
const taskResult = await orchestrator.executeTask({
  description: 'Analyze codebase for security vulnerabilities',
  priority: 'high',
  tools: ['static-analysis', 'dependency-scan'],
});
console.log(\`Found \${taskResult.findings.length} issues\`);

// 4. Monitor everything
const obs = getObservabilityEngine();
obs.recordMetric('api.requests', 1, { endpoint: '/users' });`,

  python: `from contextos import ContextOS, Config

# 1. Initialize the SDK
cos = ContextOS(
    api_key=os.environ['COS_API_KEY'],
    tier='pro',
    region='us-east-1',
)

# 2. Generate code from natural language
result = cos.codegen.generate(
    requirement='Create a REST API with CRUD for user management',
    framework='fastapi',
    database='postgresql',
    include_tests=True,
)
print(f"Generated {len(result.files)} files")

# 3. Run AI task orchestration
task = cos.agent.execute_task(
    description='Analyze codebase for security vulnerabilities',
    priority='high',
    tools=['static-analysis', 'dependency-scan'],
)
print(f"Found {len(task.findings)} issues")

# 4. Query context units
units = cos.context.list(type='requirement', tags=['billing'])
for unit in units:
    print(f"  {unit.id}: {unit.statement}")`,

  curl: `# 1. Authenticate and get token
TOKEN=$(curl -s -X POST https://api.contextos.dev/v1/auth/login \\
  -H "Content-Type: application/json" \\
  -d '{"api_key": "YOUR_API_KEY"}' | jq -r '.token')

# 2. List context units
curl -s https://api.contextos.dev/v1/context-units \\
  -H "Authorization: Bearer $TOKEN" \\
  -H "Content-Type: application/json" | jq '.data'

# 3. Submit AI code generation task
curl -s -X POST https://api.contextos.dev/v1/agent/generate \\
  -H "Authorization: Bearer $TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '{
    "requirement": "Create a REST API for user management",
    "framework": "express",
    "include_tests": true
  }' | jq '.result'

# 4. Check platform health
curl -s https://api.contextos.dev/v1/health \\
  -H "Authorization: Bearer $TOKEN" | jq '.'`,
};

const advancedExamples: Array<{title: string; desc: string; code: string}> = [
  {
    title: 'Plugin Development',
    desc: 'Create and register a custom plugin for the marketplace.',
    code: `import { PluginMarketplaceEngine, getPluginMarketplace } from 'context-aware-development';

const marketplace = getPluginMarketplace();

// Register a custom plugin
const plugin = await marketplace.registerPlugin({
  name: 'my-code-reviewer',
  version: '1.0.0',
  type: 'analyzer',
  hooks: {
    onContextCreated: async (ctx) => {
      // Run custom analysis on new context units
      const issues = await analyzeContext(ctx);
      return { findings: issues };
    },
    onCodeGenerated: async (code) => {
      // Review generated code
      return { approved: true, suggestions: [] };
    },
  },
});`,
  },
  {
    title: 'Workflow Automation',
    desc: 'Build a DAG-based automation workflow with triggers.',
    code: `import { getWorkflowEngine } from 'context-aware-development';

const workflow = getWorkflowEngine();

// Define a daily code quality workflow
const wf = await workflow.createWorkflow({
  name: 'daily-quality-check',
  trigger: { type: 'schedule', cron: '0 9 * * *' },
  steps: [
    { id: 'scan', action: 'agent.analyze', input: { scope: 'src/**' } },
    { id: 'report', action: 'analytics.generate', dependsOn: ['scan'] },
    { id: 'notify', action: 'notification.send', dependsOn: ['report'],
      input: { channel: 'slack', template: 'quality-report' } },
  ],
});`,
  },
  {
    title: 'Feature Flags & A/B Testing',
    desc: 'Implement feature flags with user segmentation.',
    code: `import { getFeatureFlagEngine } from 'context-aware-development';

const flags = getFeatureFlagEngine();

// Create a feature flag with percentage rollout
await flags.createFlag({
  key: 'new-ai-model',
  description: 'Enable GPT-5 for code generation',
  type: 'boolean',
  defaultValue: false,
  rules: [
    { segment: 'enterprise', value: true },       // All enterprise
    { segment: 'beta-testers', value: true },      // Beta group
    { segment: 'all', value: false, rollout: 25 }, // 25% of free users
  ],
});

// Check flag for current user
const enabled = await flags.evaluate('new-ai-model', { userId, tier });
if (enabled) {
  // Use new AI model
}`,
  },
];

export default function SdkPage(): ReactNode {
  const [lang, setLang] = useState<Lang>('typescript');

  return (
    <Layout title="SDK & Quickstart" description="Get started with ContextOS in minutes — SDK installation, quickstart guides, and advanced examples.">
      <main>
        {/* ─── Hero ─── */}
        <section className="cos-hero" style={{minHeight: '35vh', padding: '5rem 0 3rem'}}>
          <div className="cos-orb cos-orb--1" />
          <div className="cos-orb cos-orb--2" />
          <div className="cos-hero__content">
            <div className="cos-hero__badge">
              <span className="cos-hero__badge-dot" />
              SDK v0.5.0
            </div>
            <h1 className="cos-hero__title" style={{fontSize: 'clamp(2rem, 5vw, 3.5rem)'}}>
              <span className="cos-hero__title-gradient">SDK & Quickstart</span>
            </h1>
            <p className="cos-hero__subtitle">
              Install the SDK, authenticate, and start generating code in under 5 minutes.
            </p>
          </div>
        </section>

        {/* ─── Language Selector + Install ─── */}
        <section className="cos-section">
          <div className="container" style={{maxWidth: 800, margin: '0 auto'}}>
            {/* Language Tabs */}
            <div style={{display: 'flex', gap: '0.5rem', justifyContent: 'center', marginBottom: '2rem'}}>
              {(['typescript', 'python', 'curl'] as const).map((l) => (
                <button
                  key={l}
                  className={`cos-btn cos-btn--sm ${lang === l ? 'cos-btn--primary' : 'cos-btn--outline'}`}
                  onClick={() => setLang(l)}
                  id={`sdk-lang-${l}`}
                >
                  {l === 'typescript' ? '🟦 TypeScript' : l === 'python' ? '🐍 Python' : '💻 cURL'}
                </button>
              ))}
            </div>

            {/* Install */}
            <div className="cos-section__header" style={{marginBottom: '1.5rem'}}>
              <Heading as="h2" className="cos-section__title" style={{fontSize: '1.5rem'}}>1. Install</Heading>
            </div>
            <CodeBlock code={installSnippets[lang]} lang={lang === 'curl' ? 'bash' : lang} />

            {/* Quickstart */}
            <div className="cos-section__header" style={{marginBottom: '1.5rem', marginTop: '3rem'}}>
              <Heading as="h2" className="cos-section__title" style={{fontSize: '1.5rem'}}>2. Quickstart</Heading>
              <p className="cos-section__description">Full working example — from bootstrap to monitoring.</p>
            </div>
            <CodeBlock code={quickstartSnippets[lang]} lang={lang === 'curl' ? 'bash' : lang} />
          </div>
        </section>

        {/* ─── Advanced Examples ─── */}
        <section className="cos-section cos-section--alt">
          <div className="container" style={{maxWidth: 800, margin: '0 auto'}}>
            <div className="cos-section__header">
              <span className="cos-section__eyebrow">🔥 Advanced</span>
              <Heading as="h2" className="cos-section__title">Advanced Examples</Heading>
            </div>
            {advancedExamples.map((ex) => (
              <div key={ex.title} style={{marginBottom: '2.5rem'}}>
                <Heading as="h3">{ex.title}</Heading>
                <p style={{color: 'var(--cos-gray-500)', fontSize: '0.9375rem', marginBottom: '1rem'}}>
                  {ex.desc}
                </p>
                <CodeBlock code={ex.code} lang="typescript" />
              </div>
            ))}
          </div>
        </section>

        {/* ─── CTA ─── */}
        <section className="cos-cta">
          <div className="cos-cta__content">
            <h2 className="cos-cta__title">Ready to Build?</h2>
            <p className="cos-cta__description">
              Get your free API key and start building with ContextOS.
            </p>
            <div className="cos-hero__actions">
              <Link className="cos-btn cos-btn--cta" to="/docs" id="sdk-cta">
                🚀 Get Started
              </Link>
              <Link className="cos-btn cos-btn--secondary" to="/api-reference" id="sdk-api-cta">
                ⚡ API Reference
              </Link>
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}

function CodeBlock({code, lang}: {code: string; lang: string}): ReactNode {
  return (
    <div style={{
      borderRadius: 'var(--cos-radius-xl)', overflow: 'hidden',
      border: '1px solid rgba(99,102,241,0.15)',
      boxShadow: 'var(--cos-shadow-md)',
    }}>
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        padding: '0.5rem 1rem',
        background: 'rgba(30,41,59,0.95)',
        borderBottom: '1px solid rgba(99,102,241,0.1)',
      }}>
        <div style={{display: 'flex', gap: '0.375rem'}}>
          <span style={{width: 10, height: 10, borderRadius: '50%', background: '#ef4444'}} />
          <span style={{width: 10, height: 10, borderRadius: '50%', background: '#f59e0b'}} />
          <span style={{width: 10, height: 10, borderRadius: '50%', background: '#10b981'}} />
        </div>
        <span style={{fontSize: '0.6875rem', color: 'var(--cos-gray-400)', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: 600}}>
          {lang}
        </span>
      </div>
      <pre style={{
        margin: 0, padding: '1.25rem', fontSize: '0.8125rem',
        lineHeight: 1.65, overflow: 'auto', background: 'var(--cos-gray-950)',
        color: '#e2e8f0', maxHeight: 500,
      }}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
