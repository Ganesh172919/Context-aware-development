import {useEffect, useMemo, useState} from 'react';
import useBaseUrl from '@docusaurus/useBaseUrl';

export type BundleContextUnit = {
  id: string;
  type: string;
  scope?: {
    level?: string;
    components?: string[];
    applies_to?: string[];
  };
  statement?: string;
  tags?: string[];
  validity?: {state?: string};
};

export type BundleGoal = {
  id: string;
  statement?: string;
  level?: string;
  status?: string;
  priority?: number;
};

export type BundleInvariant = {
  id: string;
  name?: string;
  category?: string;
  subcategory?: string;
  statement?: {formal?: string; informal?: string};
};

export type BundleDecision = {
  id: string;
  title?: string;
  type?: string;
  status?: string;
  decision?: {statement?: string};
};

export type BundleComponent = {
  id: string;
  name?: string;
  type?: string;
  status?: string;
  stability?: string;
};

export type BundleIteration = {
  id: string;
  objective?: string;
  status?: string;
  timestamps?: {started?: string; completed?: string};
};

export type CadBundle = {
  schema_version: number;
  generated_at: string;
  context_units?: BundleContextUnit[];
  goals?: BundleGoal[];
  invariants?: BundleInvariant[];
  decisions?: BundleDecision[];
  components?: BundleComponent[];
  iterations?: BundleIteration[];
};

export type CliExamples = {
  generated_at: string;
  examples: Array<{name: string; payload: unknown}>;
};

type LoadState<T> =
  | {status: 'loading'}
  | {status: 'error'; error: string}
  | {status: 'ready'; data: T};

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} (${res.statusText})`);
  return (await res.json()) as T;
}

function useJson<T>(path: string): LoadState<T> {
  const url = useBaseUrl(path);
  const [state, setState] = useState<LoadState<T>>({status: 'loading'});

  useEffect(() => {
    let alive = true;
    setState({status: 'loading'});
    fetchJson<T>(url)
      .then((data) => {
        if (!alive) return;
        setState({status: 'ready', data});
      })
      .catch((err: unknown) => {
        if (!alive) return;
        const message = err instanceof Error ? err.message : String(err);
        setState({status: 'error', error: message});
      });
    return () => {
      alive = false;
    };
  }, [url]);

  return state;
}

export function useRepoBundle(): LoadState<CadBundle> {
  return useJson<CadBundle>('/data/repo-bundle.json');
}

export function useCliExamples(): LoadState<CliExamples> {
  return useJson<CliExamples>('/data/cli-examples.json');
}

export function useBundleCounts(bundle: CadBundle | undefined): Record<string, number> {
  return useMemo(() => {
    if (!bundle) return {};
    return {
      context_units: bundle.context_units?.length ?? 0,
      goals: bundle.goals?.length ?? 0,
      invariants: bundle.invariants?.length ?? 0,
      decisions: bundle.decisions?.length ?? 0,
      components: bundle.components?.length ?? 0,
      iterations: bundle.iterations?.length ?? 0,
    };
  }, [bundle]);
}

