import type {ReactNode} from 'react';
import clsx from 'clsx';
import Link from '@docusaurus/Link';
import Heading from '@theme/Heading';
import styles from './styles.module.css';

type FeatureItem = {
  title: string;
  Svg: React.ComponentType<React.ComponentProps<'svg'>>;
  description: ReactNode;
};

const FeatureList: FeatureItem[] = [
  {
    title: 'Retrieve',
    Svg: require('@site/static/img/undraw_docusaurus_mountain.svg').default,
    description: (
      <>
        Build the smallest useful context package with token-aware budgets, diagnostics, and cache
        reuse. <Link to="/docs/TOKEN_INTELLIGENCE">Read how token reduction works</Link>.
      </>
    ),
  },
  {
    title: 'Run',
    Svg: require('@site/static/img/undraw_docusaurus_tree.svg').default,
    description: (
      <>
        Execute review-first local agent runs with staged worktrees, validation, task sessions, and
        versioned `.cad/runs/` artifacts. <Link to="/docs/LOCAL_AGENT_WALKTHROUGH">See the walkthrough</Link>.
      </>
    ),
  },
  {
    title: 'Optimize',
    Svg: require('@site/static/img/undraw_docusaurus_react.svg').default,
    description: (
      <>
        Inspect token/cost traces, waste drivers, and savings recommendations locally before moving to
        optional Cloud or IDE lanes. <Link to="/docs/TRACE_SCHEMA">Open the trace schema</Link>.
      </>
    ),
  },
];

function Feature({title, Svg, description}: FeatureItem) {
  return (
    <div className={clsx('col col--4')}>
      <div className="text--center">
        <Svg className={styles.featureSvg} role="img" />
      </div>
      <div className="text--center padding-horiz--md">
        <Heading as="h3">{title}</Heading>
        <p>{description}</p>
      </div>
    </div>
  );
}

export default function HomepageFeatures(): ReactNode {
  return (
    <section className={styles.features}>
      <div className="container">
        <div className="row">
          {FeatureList.map((props, idx) => (
            <Feature key={idx} {...props} />
          ))}
        </div>
      </div>
    </section>
  );
}
