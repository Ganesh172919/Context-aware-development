import type {ReactNode} from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import {useBundleCounts, useRepoBundle} from '@site/src/lib/playgroundData';

export default function PlaygroundHome(): ReactNode {
  const bundle = useRepoBundle();
  const counts = useBundleCounts(bundle.status === 'ready' ? bundle.data : undefined);

  return (
    <Layout title="Playground" description="Deterministic demos built from the current repository state.">
      <main className="container margin-vert--lg">
        <Heading as="h1">Playground</Heading>
        <p className="margin-bottom--lg">
          This area demonstrates ContextOS primitives using deterministic exports from the local CLI.
        </p>

        <ul>
          <li>
            <Link to="/playground/context">Context Explorer</Link> - browse and filter context units
          </li>
          <li>
            <Link to="/playground/registries">Registries</Link> - goals, invariants, components, decisions
          </li>
          <li>
            <Link to="/playground/examples">CLI JSON examples</Link> - snapshots from <code>docs/examples/cli</code>
          </li>
        </ul>

        <Heading as="h2">Data status</Heading>
        {bundle.status === 'loading' && <p>Loading bundle...</p>}
        {bundle.status === 'error' && (
          <>
            <p>
              Bundle not found or failed to load: <code>{bundle.error}</code>
            </p>
            <p className="margin-top--sm">
              Generate it by running <code>npm run build</code> at the repo root, then{' '}
              <code>cd website && npm run export-data</code>.
            </p>
          </>
        )}
        {bundle.status === 'ready' && (
          <div>
            <p className="margin-bottom--sm">
              Loaded bundle (schema v{bundle.data.schema_version}) generated_at: <code>{bundle.data.generated_at}</code>
            </p>
            <ul>
              <li>
                Context units: <strong>{counts.context_units}</strong>
              </li>
              <li>
                Goals: <strong>{counts.goals}</strong>
              </li>
              <li>
                Invariants: <strong>{counts.invariants}</strong>
              </li>
              <li>
                Decisions: <strong>{counts.decisions}</strong>
              </li>
              <li>
                Components: <strong>{counts.components}</strong>
              </li>
              <li>
                Iterations: <strong>{counts.iterations}</strong>
              </li>
            </ul>
          </div>
        )}
      </main>
    </Layout>
  );
}

