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
      description="ContextOS treats context as a managed, validated asset for long-horizon agentic development.">
      <HomepageHeader />
      <main>
        <HomepageFeatures />

        <section className={styles.section}>
          <div className="container">
            <Heading as="h2">What&apos;s in this repo</Heading>
            <ul className={styles.list}>
              <li>
                <code>src/</code> - CLI, stores, retrieval, analytics, and SDK
              </li>
              <li>
                <code>Context/</code> - validated context unit store (YAML-in-Markdown)
              </li>
              <li>
                <code>agent-cognition-research/</code> - theory, protocols, registries, prompts
              </li>
              <li>
                <code>docs/</code> - architecture, references, evals, governance
              </li>
              <li>
                <code>cloud/</code> - optional Next.js + Supabase Cloud scaffold
              </li>
              <li>
                <code>context-ide/</code> - VS Code extension scaffold (shells out to <code>cad</code>)
              </li>
            </ul>
          </div>
        </section>

        <section className={clsx(styles.section, styles.sectionAlt)}>
          <div className="container">
            <Heading as="h2">Core primitives</Heading>
            <div className="row">
              {[
                {title: 'Context Units', to: '/docs/SCHEMA_REFERENCE'},
                {title: 'Goals', to: '/docs/THEORY_TO_PRACTICE'},
                {title: 'Decisions', to: '/docs/THEORY_TO_PRACTICE'},
                {title: 'Invariants', to: '/docs/EDGE_CASES'},
                {title: 'Components', to: '/docs/ARCHITECTURE'},
                {title: 'Iterations', to: '/docs/EXPERIMENTS'},
              ].map((item) => (
                <div key={item.title} className="col col--4 margin-bottom--md">
                  <div className={styles.card}>
                    <Heading as="h3" className={styles.cardTitle}>
                      {item.title}
                    </Heading>
                    <Link to={item.to}>Learn more</Link>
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

