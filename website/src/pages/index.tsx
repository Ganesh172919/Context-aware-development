import type {ReactNode} from 'react';
import clsx from 'clsx';
import Link from '@docusaurus/Link';
import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import Heading from '@theme/Heading';
import HomepageFeatures from '@site/src/components/HomepageFeatures';

import styles from './index.module.css';

function HomepageHeader(): ReactNode {
  const {siteConfig} = useDocusaurusContext();
  return (
    <header className={clsx('hero hero--primary', styles.heroBanner)}>
      <div className="container">
        <Heading as="h1" className="hero__title">
          {siteConfig.title}
        </Heading>
        <p className="hero__subtitle">{siteConfig.tagline}</p>
        <div className={styles.buttons}>
          <Link className="button button--secondary button--lg" to="/docs">
            Get started
          </Link>
          <Link className="button button--outline button--secondary button--lg" to="/docs/CLI_REFERENCE">
            View CLI reference
          </Link>
          <Link className="button button--outline button--secondary button--lg" to="/docs/ARCHITECTURE">
            Read architecture
          </Link>
        </div>
      </div>
    </header>
  );
}

export default function Home(): ReactNode {
  const {siteConfig} = useDocusaurusContext();
  return (
    <Layout
      title={siteConfig.title}
      description="ContextOS is a CLI-first product for local-first AI-assisted coding workflows.">
      <HomepageHeader />
      <main>
        <HomepageFeatures />

        <section className={styles.section}>
          <div className="container">
            <Heading as="h2">Start with the local product</Heading>
            <ul className={styles.list}>
              <li>
                <code>npm i -g context-aware-development</code>
              </li>
              <li>
                <code>cad check</code>
              </li>
              <li>
                <code>cad ctx package --task "Trace this repo" --budget-tokens 1200 --format summary</code>
              </li>
              <li>
                <code>cad agent local profile --requirement "..." --budget-tokens 1200</code>
              </li>
              <li>
                <code>cad agent local run --requirement "..." --budget-tokens 1200 --emit-trace</code>
              </li>
              <li>
                <code>cad optimize report --id &lt;run-id&gt;</code>
              </li>
              <li>
                <code>cad cloud login</code> only when you need the optional hosted control plane
              </li>
            </ul>
          </div>
        </section>

        <section className={clsx(styles.section, styles.sectionAlt)}>
          <div className="container">
            <Heading as="h2">Secondary lanes</Heading>
            <div className="row">
              {[
                {title: 'VS Code Wrapper', to: '/project/context-ide-vscode'},
                {title: 'Cloud Control Plane', to: '/cloud'},
                {title: 'Website + Docs', to: '/docs'},
                {title: 'Research Corpus', to: '/research'},
                {title: 'Python Labs Runtime', to: '/project/platform-runtime'},
              ].map((item) => (
                <div key={item.title} className="col col--4 margin-bottom--md">
                  <div className={styles.card}>
                    <Heading as="h3" className={styles.cardTitle}>
                      {item.title}
                    </Heading>
                    <Link to={item.to}>Open lane</Link>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
    </Layout>
  );
}

