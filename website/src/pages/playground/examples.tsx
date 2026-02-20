import type {ReactNode} from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import CodeBlock from '@theme/CodeBlock';
import {useCliExamples} from '@site/src/lib/playgroundData';

export default function PlaygroundExamples(): ReactNode {
  const examples = useCliExamples();

  return (
    <Layout title="CLI JSON examples" description="Snapshots of JSON outputs for common cad commands.">
      <main className="container margin-vert--lg">
        <Heading as="h1">CLI JSON examples</Heading>
        <p className="margin-bottom--lg">
          Back to <Link to="/playground">Playground</Link>.
        </p>

        {examples.status === 'loading' && <p>Loading examples...</p>}
        {examples.status === 'error' && (
          <p>
            Examples not found or failed to load: <code>{examples.error}</code>
          </p>
        )}
        {examples.status === 'ready' && (
          <>
            <p className="margin-bottom--md">
              Loaded <strong>{examples.data.examples.length}</strong> example payloads.
            </p>
            {examples.data.examples.map((ex) => (
              <details key={ex.name} className="margin-bottom--md">
                <summary>
                  <code>{ex.name}</code>
                </summary>
                <div className="margin-top--sm">
                  <CodeBlock language="json">{JSON.stringify(ex.payload, null, 2)}</CodeBlock>
                </div>
              </details>
            ))}
          </>
        )}
      </main>
    </Layout>
  );
}

