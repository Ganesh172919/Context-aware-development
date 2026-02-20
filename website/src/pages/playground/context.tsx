import type {ReactNode} from 'react';
import {useMemo, useState} from 'react';
import Link from '@docusaurus/Link';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import {useRepoBundle} from '@site/src/lib/playgroundData';

function unitToSearchText(unit: {
  id: string;
  type?: string;
  statement?: string;
  tags?: string[];
  scope?: {level?: string; components?: string[]; applies_to?: string[]};
}): string {
  return [
    unit.id,
    unit.type ?? '',
    unit.scope?.level ?? '',
    ...(unit.scope?.components ?? []),
    ...(unit.scope?.applies_to ?? []),
    ...(unit.tags ?? []),
    unit.statement ?? '',
  ]
    .join('\n')
    .toLowerCase();
}

export default function PlaygroundContext(): ReactNode {
  const bundle = useRepoBundle();
  const [query, setQuery] = useState('');
  const [includeDeprecated, setIncludeDeprecated] = useState(false);

  const units = bundle.status === 'ready' ? bundle.data.context_units ?? [] : [];

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return units
      .filter((u) => (includeDeprecated ? true : u.validity?.state !== 'deprecated'))
      .filter((u) => (q ? unitToSearchText(u).includes(q) : true));
  }, [units, query, includeDeprecated]);

  return (
    <Layout title="Context Explorer" description="Browse and filter ContextOS context units.">
      <main className="container margin-vert--lg">
        <Heading as="h1">Context Explorer</Heading>
        <p className="margin-bottom--lg">
          Back to <Link to="/playground">Playground</Link>.
        </p>

        {bundle.status === 'loading' && <p>Loading bundle...</p>}
        {bundle.status === 'error' && (
          <p>
            Bundle not found or failed to load: <code>{bundle.error}</code>
          </p>
        )}
        {bundle.status === 'ready' && (
          <>
            <div className="row margin-bottom--md">
              <div className="col col--8">
                <label>
                  Search
                  <input
                    className="margin-top--xs"
                    style={{width: '100%'}}
                    value={query}
                    onChange={(e) => setQuery(e.currentTarget.value)}
                    placeholder="id, type, tag, scope, text..."
                  />
                </label>
              </div>
              <div className="col col--4">
                <label>
                  <input
                    type="checkbox"
                    checked={includeDeprecated}
                    onChange={(e) => setIncludeDeprecated(e.currentTarget.checked)}
                    style={{marginRight: 8}}
                  />
                  Include deprecated
                </label>
              </div>
            </div>

            <p className="margin-bottom--sm">
              Showing <strong>{filtered.length}</strong> of <strong>{units.length}</strong> units.
            </p>

            <div style={{overflowX: 'auto'}}>
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Type</th>
                    <th>Scope</th>
                    <th>Tags</th>
                    <th>Statement</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((u) => (
                    <tr key={u.id}>
                      <td>
                        <code>{u.id}</code>
                      </td>
                      <td>{u.type}</td>
                      <td>
                        {(u.scope?.level ?? 'n/a') +
                          (u.scope?.components?.length ? ` (${u.scope.components.join(', ')})` : '')}
                      </td>
                      <td>{(u.tags ?? []).join(', ')}</td>
                      <td style={{minWidth: 360}}>{u.statement}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </main>
    </Layout>
  );
}

