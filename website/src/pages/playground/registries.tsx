import type {ReactNode} from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import {useRepoBundle} from '@site/src/lib/playgroundData';

export default function PlaygroundRegistries(): ReactNode {
  const bundle = useRepoBundle();

  if (bundle.status === 'loading') {
    return (
      <Layout title="Registries">
        <main className="container margin-vert--lg">
          <Heading as="h1">Registries</Heading>
          <p>Loading bundle...</p>
        </main>
      </Layout>
    );
  }

  if (bundle.status === 'error') {
    return (
      <Layout title="Registries">
        <main className="container margin-vert--lg">
          <Heading as="h1">Registries</Heading>
          <p>
            Bundle not found or failed to load: <code>{bundle.error}</code>
          </p>
        </main>
      </Layout>
    );
  }

  const goals = bundle.data.goals ?? [];
  const invariants = bundle.data.invariants ?? [];
  const decisions = bundle.data.decisions ?? [];
  const components = bundle.data.components ?? [];
  const iterations = bundle.data.iterations ?? [];

  return (
    <Layout title="Registries" description="Explore Goals, Invariants, Decisions, and Components.">
      <main className="container margin-vert--lg">
        <Heading as="h1">Registries</Heading>
        <p className="margin-bottom--lg">
          Back to <Link to="/playground">Playground</Link>.
        </p>

        <Heading as="h2">Goals ({goals.length})</Heading>
        <div style={{overflowX: 'auto'}}>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Status</th>
                <th>Priority</th>
                <th>Statement</th>
              </tr>
            </thead>
            <tbody>
              {goals.map((g) => (
                <tr key={g.id}>
                  <td>
                    <code>{g.id}</code>
                  </td>
                  <td>{g.status}</td>
                  <td>{g.priority ?? ''}</td>
                  <td style={{minWidth: 420}}>{g.statement}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Heading as="h2" className="margin-top--lg">
          Invariants ({invariants.length})
        </Heading>
        <div style={{overflowX: 'auto'}}>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Category</th>
                <th>Statement (informal)</th>
              </tr>
            </thead>
            <tbody>
              {invariants.map((inv) => (
                <tr key={inv.id}>
                  <td>
                    <code>{inv.id}</code>
                  </td>
                  <td>{inv.name}</td>
                  <td>{inv.category}</td>
                  <td style={{minWidth: 420}}>{inv.statement?.informal ?? inv.statement?.formal}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Heading as="h2" className="margin-top--lg">
          Components ({components.length})
        </Heading>
        <div style={{overflowX: 'auto'}}>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Name</th>
                <th>Type</th>
                <th>Status</th>
                <th>Stability</th>
              </tr>
            </thead>
            <tbody>
              {components.map((c) => (
                <tr key={c.id}>
                  <td>
                    <code>{c.id}</code>
                  </td>
                  <td>{c.name}</td>
                  <td>{c.type}</td>
                  <td>{c.status}</td>
                  <td>{c.stability}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Heading as="h2" className="margin-top--lg">
          Decisions ({decisions.length})
        </Heading>
        <div style={{overflowX: 'auto'}}>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Type</th>
                <th>Status</th>
                <th>Title</th>
              </tr>
            </thead>
            <tbody>
              {decisions.map((d) => (
                <tr key={d.id}>
                  <td>
                    <code>{d.id}</code>
                  </td>
                  <td>{d.type}</td>
                  <td>{d.status}</td>
                  <td style={{minWidth: 420}}>{d.title ?? d.decision?.statement}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <Heading as="h2" className="margin-top--lg">
          Iterations ({iterations.length})
        </Heading>
        <div style={{overflowX: 'auto'}}>
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Status</th>
                <th>Started</th>
                <th>Completed</th>
                <th>Objective</th>
              </tr>
            </thead>
            <tbody>
              {iterations.map((it) => (
                <tr key={it.id}>
                  <td>
                    <code>{it.id}</code>
                  </td>
                  <td>{it.status}</td>
                  <td>{it.timestamps?.started ?? ''}</td>
                  <td>{it.timestamps?.completed ?? ''}</td>
                  <td style={{minWidth: 420}}>{it.objective}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </main>
    </Layout>
  );
}

