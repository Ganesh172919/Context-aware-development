export type CognitionNodeType =
  | 'CTX'
  | 'GOAL'
  | 'DEC'
  | 'INV'
  | 'COMP'
  | 'ITER'
  | 'TSK'
  | 'FDB'
  | 'SUG';

export type CognitionEdgeType =
  | 'GOAL_RELATED_CONTEXT'
  | 'CTX_RELATED'
  | 'CTX_SCOPED_TO_COMPONENT'
  | 'COMP_DEPENDENCY'
  | 'COMP_RELATED'
  | 'ITER_GOAL_LINK'
  | 'ITER_DECISION_LINK'
  | 'ITER_COMPONENT_LINK'
  | 'ITER_CONTEXT_LINK'
  | 'TSK_PACKAGE_CONTEXT'
  | 'TSK_PRODUCED_CONTEXT'
  | 'FDB_ACCEPTED_CONTEXT'
  | 'FDB_REJECTED_CONTEXT'
  | 'SUG_DRAFT_RELATED'
  | 'SUG_APPLIED_CONTEXT';

export type CognitionMetadata = Record<string, string | number | boolean | null>;

export type CognitionGraphNode = {
  id: string;
  type: CognitionNodeType;
  label: string;
  metadata: CognitionMetadata;
};

export type CognitionGraphEdge = {
  id: string;
  type: CognitionEdgeType;
  from: string;
  to: string;
  metadata: CognitionMetadata;
};

export type CognitionGraph = {
  version: 'cognition-graph.v1';
  generated_at: string;
  nodes: CognitionGraphNode[];
  edges: CognitionGraphEdge[];
};

export type GraphContextInput = {
  id: string;
  type: string;
  related: string[];
  scope_components: string[];
};

export type GraphGoalInput = {
  id: string;
  status: string;
  related_context: string[];
};

export type GraphDecisionInput = {
  id: string;
  status: string;
  type: string;
};

export type GraphInvariantInput = {
  id: string;
  category: string;
  severity: string;
};

export type GraphComponentInput = {
  id: string;
  status: string;
  dependencies: string[];
  related: string[];
};

export type GraphIterationInput = {
  id: string;
  status: string;
  goals_served: string[];
  decisions_created: string[];
  components_touched: string[];
  context_updated: string[];
};

export type GraphTaskSessionInput = {
  id: string;
  status: string;
  context_package_ids: string[];
  context_ids: string[];
};

export type GraphFeedbackInput = {
  id: string;
  accepted_ids: string[];
  rejected_ids: string[];
};

export type GraphSuggestionInput = {
  id: string;
  status: string;
  draft_related: string[];
  applied_context_id?: string;
};

export type BuildCognitionGraphInput = {
  context_units: GraphContextInput[];
  goals: GraphGoalInput[];
  decisions: GraphDecisionInput[];
  invariants: GraphInvariantInput[];
  components: GraphComponentInput[];
  iterations: GraphIterationInput[];
  runtime?: {
    task_sessions?: GraphTaskSessionInput[];
    feedback_events?: GraphFeedbackInput[];
    suggestions?: GraphSuggestionInput[];
  };
  generatedAt?: string;
};

export type GraphHotspot = {
  id: string;
  type: CognitionNodeType;
  in_degree: number;
  out_degree: number;
  total_degree: number;
};

export type CognitionGraphMetrics = {
  node_counts: Record<CognitionNodeType, number>;
  edge_counts: Record<CognitionEdgeType, number>;
  orphan_context_ids: string[];
  coverage: {
    active_goals_total: number;
    active_goals_with_context: number;
    components_total: number;
    components_with_context: number;
  };
  hotspots: GraphHotspot[];
};

export type GraphNeighborsResult = {
  start_id: string;
  depth: number;
  nodes: CognitionGraphNode[];
  edges: CognitionGraphEdge[];
};

const EMPTY_NODE_COUNTS: Record<CognitionNodeType, number> = {
  CTX: 0,
  GOAL: 0,
  DEC: 0,
  INV: 0,
  COMP: 0,
  ITER: 0,
  TSK: 0,
  FDB: 0,
  SUG: 0
};

const EMPTY_EDGE_COUNTS: Record<CognitionEdgeType, number> = {
  GOAL_RELATED_CONTEXT: 0,
  CTX_RELATED: 0,
  CTX_SCOPED_TO_COMPONENT: 0,
  COMP_DEPENDENCY: 0,
  COMP_RELATED: 0,
  ITER_GOAL_LINK: 0,
  ITER_DECISION_LINK: 0,
  ITER_COMPONENT_LINK: 0,
  ITER_CONTEXT_LINK: 0,
  TSK_PACKAGE_CONTEXT: 0,
  TSK_PRODUCED_CONTEXT: 0,
  FDB_ACCEPTED_CONTEXT: 0,
  FDB_REJECTED_CONTEXT: 0,
  SUG_DRAFT_RELATED: 0,
  SUG_APPLIED_CONTEXT: 0
};

function edgeId(type: CognitionEdgeType, from: string, to: string): string {
  return `${type}:${from}->${to}`;
}

function sortNodes(nodes: CognitionGraphNode[]): CognitionGraphNode[] {
  return nodes
    .slice()
    .sort((left, right) => left.type.localeCompare(right.type) || left.id.localeCompare(right.id));
}

function sortEdges(edges: CognitionGraphEdge[]): CognitionGraphEdge[] {
  return edges
    .slice()
    .sort(
      (left, right) =>
        left.type.localeCompare(right.type) ||
        left.from.localeCompare(right.from) ||
        left.to.localeCompare(right.to)
    );
}

function ensureNode(store: Map<string, CognitionGraphNode>, node: CognitionGraphNode): void {
  if (store.has(node.id)) return;
  store.set(node.id, node);
}

function addEdge(
  store: Map<string, CognitionGraphEdge>,
  edge: Omit<CognitionGraphEdge, 'id'>
): void {
  const id = edgeId(edge.type, edge.from, edge.to);
  if (store.has(id)) return;
  store.set(id, { id, ...edge });
}

function createNode(
  id: string,
  type: CognitionNodeType,
  metadata: CognitionMetadata
): CognitionGraphNode {
  return {
    id,
    type,
    label: id,
    metadata
  };
}

export function buildCognitionGraph(input: BuildCognitionGraphInput): CognitionGraph {
  const nodes = new Map<string, CognitionGraphNode>();
  const edges = new Map<string, CognitionGraphEdge>();

  for (const unit of input.context_units) {
    ensureNode(nodes, createNode(unit.id, 'CTX', { type: unit.type }));
  }
  for (const goal of input.goals) {
    ensureNode(nodes, createNode(goal.id, 'GOAL', { status: goal.status }));
  }
  for (const decision of input.decisions) {
    ensureNode(
      nodes,
      createNode(decision.id, 'DEC', { status: decision.status, type: decision.type })
    );
  }
  for (const invariant of input.invariants) {
    ensureNode(
      nodes,
      createNode(invariant.id, 'INV', {
        category: invariant.category,
        severity: invariant.severity
      })
    );
  }
  for (const component of input.components) {
    ensureNode(nodes, createNode(component.id, 'COMP', { status: component.status }));
  }
  for (const iteration of input.iterations) {
    ensureNode(nodes, createNode(iteration.id, 'ITER', { status: iteration.status }));
  }
  for (const session of input.runtime?.task_sessions ?? []) {
    ensureNode(nodes, createNode(session.id, 'TSK', { status: session.status }));
  }
  for (const event of input.runtime?.feedback_events ?? []) {
    ensureNode(nodes, createNode(event.id, 'FDB', {}));
  }
  for (const suggestion of input.runtime?.suggestions ?? []) {
    ensureNode(nodes, createNode(suggestion.id, 'SUG', { status: suggestion.status }));
  }

  for (const goal of input.goals) {
    for (const contextId of goal.related_context) {
      if (!nodes.has(contextId)) continue;
      addEdge(edges, {
        type: 'GOAL_RELATED_CONTEXT',
        from: goal.id,
        to: contextId,
        metadata: {}
      });
    }
  }

  for (const unit of input.context_units) {
    for (const relatedId of unit.related) {
      if (!nodes.has(relatedId)) continue;
      addEdge(edges, {
        type: 'CTX_RELATED',
        from: unit.id,
        to: relatedId,
        metadata: {}
      });
    }
    for (const componentId of unit.scope_components) {
      if (!nodes.has(componentId)) continue;
      addEdge(edges, {
        type: 'CTX_SCOPED_TO_COMPONENT',
        from: componentId,
        to: unit.id,
        metadata: {}
      });
    }
  }

  for (const component of input.components) {
    for (const dependencyId of component.dependencies) {
      if (!nodes.has(dependencyId)) continue;
      addEdge(edges, {
        type: 'COMP_DEPENDENCY',
        from: component.id,
        to: dependencyId,
        metadata: {}
      });
    }
    for (const relatedId of component.related) {
      if (!nodes.has(relatedId)) continue;
      addEdge(edges, {
        type: 'COMP_RELATED',
        from: component.id,
        to: relatedId,
        metadata: {}
      });
    }
  }

  for (const iteration of input.iterations) {
    for (const goalId of iteration.goals_served) {
      if (!nodes.has(goalId)) continue;
      addEdge(edges, {
        type: 'ITER_GOAL_LINK',
        from: iteration.id,
        to: goalId,
        metadata: {}
      });
    }
    for (const decisionId of iteration.decisions_created) {
      if (!nodes.has(decisionId)) continue;
      addEdge(edges, {
        type: 'ITER_DECISION_LINK',
        from: iteration.id,
        to: decisionId,
        metadata: {}
      });
    }
    for (const componentId of iteration.components_touched) {
      if (!nodes.has(componentId)) continue;
      addEdge(edges, {
        type: 'ITER_COMPONENT_LINK',
        from: iteration.id,
        to: componentId,
        metadata: {}
      });
    }
    for (const contextId of iteration.context_updated) {
      if (!nodes.has(contextId)) continue;
      addEdge(edges, {
        type: 'ITER_CONTEXT_LINK',
        from: iteration.id,
        to: contextId,
        metadata: {}
      });
    }
  }

  for (const session of input.runtime?.task_sessions ?? []) {
    for (const contextId of session.context_package_ids) {
      if (!nodes.has(contextId)) continue;
      addEdge(edges, {
        type: 'TSK_PACKAGE_CONTEXT',
        from: session.id,
        to: contextId,
        metadata: {}
      });
    }
    for (const contextId of session.context_ids) {
      if (!nodes.has(contextId)) continue;
      addEdge(edges, {
        type: 'TSK_PRODUCED_CONTEXT',
        from: session.id,
        to: contextId,
        metadata: {}
      });
    }
  }

  for (const event of input.runtime?.feedback_events ?? []) {
    for (const contextId of event.accepted_ids) {
      if (!nodes.has(contextId)) continue;
      addEdge(edges, {
        type: 'FDB_ACCEPTED_CONTEXT',
        from: event.id,
        to: contextId,
        metadata: {}
      });
    }
    for (const contextId of event.rejected_ids) {
      if (!nodes.has(contextId)) continue;
      addEdge(edges, {
        type: 'FDB_REJECTED_CONTEXT',
        from: event.id,
        to: contextId,
        metadata: {}
      });
    }
  }

  for (const suggestion of input.runtime?.suggestions ?? []) {
    for (const contextId of suggestion.draft_related) {
      if (!nodes.has(contextId)) continue;
      addEdge(edges, {
        type: 'SUG_DRAFT_RELATED',
        from: suggestion.id,
        to: contextId,
        metadata: {}
      });
    }
    if (suggestion.applied_context_id && nodes.has(suggestion.applied_context_id)) {
      addEdge(edges, {
        type: 'SUG_APPLIED_CONTEXT',
        from: suggestion.id,
        to: suggestion.applied_context_id,
        metadata: {}
      });
    }
  }

  return {
    version: 'cognition-graph.v1',
    generated_at: input.generatedAt ?? new Date().toISOString(),
    nodes: sortNodes([...nodes.values()]),
    edges: sortEdges([...edges.values()])
  };
}

function buildAdjacency(graph: CognitionGraph): Map<string, string[]> {
  const adjacency = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    adjacency.set(node.id, new Set<string>());
  }
  for (const edge of graph.edges) {
    const from = adjacency.get(edge.from) ?? new Set<string>();
    from.add(edge.to);
    adjacency.set(edge.from, from);
  }
  return new Map(
    [...adjacency.entries()].map(([key, value]) => [
      key,
      [...value].sort((a, b) => a.localeCompare(b))
    ])
  );
}

function computeReachable(adjacency: Map<string, string[]>, startIds: string[]): Set<string> {
  const visited = new Set<string>();
  const queue: string[] = [];
  for (const id of startIds) {
    if (visited.has(id)) continue;
    visited.add(id);
    queue.push(id);
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;
    const next = adjacency.get(current) ?? [];
    for (const id of next) {
      if (visited.has(id)) continue;
      visited.add(id);
      queue.push(id);
    }
  }
  return visited;
}

export function computeGraphMetrics(graph: CognitionGraph): CognitionGraphMetrics {
  const nodeCounts: Record<CognitionNodeType, number> = { ...EMPTY_NODE_COUNTS };
  const edgeCounts: Record<CognitionEdgeType, number> = { ...EMPTY_EDGE_COUNTS };
  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();

  for (const node of graph.nodes) {
    nodeCounts[node.type] += 1;
    inDegree.set(node.id, 0);
    outDegree.set(node.id, 0);
  }
  for (const edge of graph.edges) {
    edgeCounts[edge.type] += 1;
    outDegree.set(edge.from, (outDegree.get(edge.from) ?? 0) + 1);
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }

  const activeGoalIds = graph.nodes
    .filter((node) => node.type === 'GOAL' && node.metadata.status === 'active')
    .map((node) => node.id);
  const componentIds = graph.nodes.filter((node) => node.type === 'COMP').map((node) => node.id);
  const iterationIds = graph.nodes.filter((node) => node.type === 'ITER').map((node) => node.id);
  const reachable = computeReachable(buildAdjacency(graph), [
    ...activeGoalIds,
    ...componentIds,
    ...iterationIds
  ]);

  const orphanContextIds = graph.nodes
    .filter((node) => node.type === 'CTX' && !reachable.has(node.id))
    .map((node) => node.id)
    .sort((a, b) => a.localeCompare(b));

  const componentsWithContext = new Set(
    graph.edges.filter((edge) => edge.type === 'CTX_SCOPED_TO_COMPONENT').map((edge) => edge.from)
  );
  const activeGoalsWithContext = new Set(
    graph.edges.filter((edge) => edge.type === 'GOAL_RELATED_CONTEXT').map((edge) => edge.from)
  );

  const hotspots = graph.nodes
    .map((node) => {
      const inbound = inDegree.get(node.id) ?? 0;
      const outbound = outDegree.get(node.id) ?? 0;
      return {
        id: node.id,
        type: node.type,
        in_degree: inbound,
        out_degree: outbound,
        total_degree: inbound + outbound
      };
    })
    .sort(
      (left, right) =>
        right.total_degree - left.total_degree ||
        right.out_degree - left.out_degree ||
        left.id.localeCompare(right.id)
    )
    .slice(0, 20);

  return {
    node_counts: nodeCounts,
    edge_counts: edgeCounts,
    orphan_context_ids: orphanContextIds,
    coverage: {
      active_goals_total: activeGoalIds.length,
      active_goals_with_context: activeGoalIds.filter((id) => activeGoalsWithContext.has(id))
        .length,
      components_total: componentIds.length,
      components_with_context: componentIds.filter((id) => componentsWithContext.has(id)).length
    },
    hotspots
  };
}

export function queryGraphNeighbors(
  graph: CognitionGraph,
  id: string,
  depth = 1
): GraphNeighborsResult {
  if (!Number.isFinite(depth) || depth <= 0) {
    throw new Error(`Invalid depth ${String(depth)}; expected a positive integer`);
  }
  const startId = id.trim();
  if (startId.length === 0) {
    throw new Error('id must not be empty');
  }
  const nodeById = new Map(graph.nodes.map((node) => [node.id, node]));
  if (!nodeById.has(startId)) {
    throw new Error(`Node not found: ${startId}`);
  }

  const outgoing = new Map<string, Set<string>>();
  const incoming = new Map<string, Set<string>>();
  for (const node of graph.nodes) {
    outgoing.set(node.id, new Set<string>());
    incoming.set(node.id, new Set<string>());
  }
  for (const edge of graph.edges) {
    outgoing.get(edge.from)?.add(edge.to);
    incoming.get(edge.to)?.add(edge.from);
  }

  const visited = new Set<string>([startId]);
  const queue: Array<{ id: string; depth: number }> = [{ id: startId, depth: 0 }];
  while (queue.length > 0) {
    const next = queue.shift();
    if (!next) break;
    if (next.depth >= depth) continue;
    const neighbors = new Set<string>([
      ...(outgoing.get(next.id) ?? new Set<string>()),
      ...(incoming.get(next.id) ?? new Set<string>())
    ]);
    for (const neighborId of neighbors) {
      if (visited.has(neighborId)) continue;
      visited.add(neighborId);
      queue.push({ id: neighborId, depth: next.depth + 1 });
    }
  }

  const subNodes = sortNodes(graph.nodes.filter((node) => visited.has(node.id)));
  const subEdges = sortEdges(
    graph.edges.filter((edge) => visited.has(edge.from) && visited.has(edge.to))
  );
  return {
    start_id: startId,
    depth: Math.floor(depth),
    nodes: subNodes,
    edges: subEdges
  };
}
