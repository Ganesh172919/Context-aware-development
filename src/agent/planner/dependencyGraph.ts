/**
 * Dependency Graph — DAG-based task dependency resolver.
 *
 * Builds and manages a Directed Acyclic Graph (DAG) of task dependencies:
 *   - Topological ordering for sequential execution
 *   - Parallel group detection (independent tasks)
 *   - Critical path computation
 *   - Cycle detection with helpful error messages
 *   - Dynamic re-planning when tasks fail
 *
 * Usage:
 *   const graph = new DependencyGraph<Task>();
 *   graph.addNode('a', taskA);
 *   graph.addNode('b', taskB);
 *   graph.addEdge('b', 'a');  // b depends on a
 *   const order = graph.topologicalSort();
 *   const parallel = graph.getParallelGroups();
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('dependency-graph');

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface GraphNode<T> {
  id: string;
  data: T;
  dependencies: Set<string>;
  dependents: Set<string>;
  status: 'pending' | 'ready' | 'running' | 'completed' | 'failed' | 'skipped';
  weight: number;
}

export interface ParallelGroup<T> {
  level: number;
  nodes: GraphNode<T>[];
}

export interface CriticalPathResult<T> {
  path: GraphNode<T>[];
  totalWeight: number;
}

export interface GraphDiagnostics {
  nodeCount: number;
  edgeCount: number;
  maxDepth: number;
  rootNodes: string[];
  leafNodes: string[];
  hasCycles: boolean;
  completionPercentage: number;
}

// ---------------------------------------------------------------------------
// Dependency Graph implementation
// ---------------------------------------------------------------------------

export class DependencyGraph<T> {
  private nodes = new Map<string, GraphNode<T>>();

  /**
   * Add a node to the graph.
   */
  addNode(id: string, data: T, weight: number = 1): void {
    if (this.nodes.has(id)) {
      log.warn('Node already exists, updating data', { id });
      const existing = this.nodes.get(id)!;
      existing.data = data;
      existing.weight = weight;
      return;
    }

    this.nodes.set(id, {
      id,
      data,
      dependencies: new Set(),
      dependents: new Set(),
      status: 'pending',
      weight,
    });
  }

  /**
   * Add a dependency edge: `from` depends on `to`.
   * The `to` node must complete before `from` can start.
   *
   * @throws Error if adding the edge would create a cycle
   */
  addEdge(from: string, to: string): void {
    const fromNode = this.nodes.get(from);
    const toNode = this.nodes.get(to);

    if (!fromNode) throw new Error(`Node not found: ${from}`);
    if (!toNode) throw new Error(`Node not found: ${to}`);
    if (from === to) throw new Error(`Self-dependency not allowed: ${from}`);

    // Check for cycle before adding
    if (this.wouldCreateCycle(from, to)) {
      throw new Error(
        `Adding edge ${from} → ${to} would create a cycle. ` +
        `${to} already depends (transitively) on ${from}.`
      );
    }

    fromNode.dependencies.add(to);
    toNode.dependents.add(from);
  }

  /**
   * Remove a node and all its edges.
   */
  removeNode(id: string): boolean {
    const node = this.nodes.get(id);
    if (!node) return false;

    // Remove from dependents' dependency lists
    for (const depId of node.dependents) {
      const dep = this.nodes.get(depId);
      if (dep) dep.dependencies.delete(id);
    }

    // Remove from dependencies' dependent lists
    for (const depId of node.dependencies) {
      const dep = this.nodes.get(depId);
      if (dep) dep.dependents.delete(id);
    }

    this.nodes.delete(id);
    return true;
  }

  /**
   * Get a node by ID.
   */
  getNode(id: string): GraphNode<T> | undefined {
    return this.nodes.get(id);
  }

  /**
   * Get all nodes.
   */
  getAllNodes(): GraphNode<T>[] {
    return [...this.nodes.values()];
  }

  /**
   * Get root nodes (no dependencies).
   */
  getRootNodes(): GraphNode<T>[] {
    return [...this.nodes.values()].filter((n) => n.dependencies.size === 0);
  }

  /**
   * Get leaf nodes (no dependents).
   */
  getLeafNodes(): GraphNode<T>[] {
    return [...this.nodes.values()].filter((n) => n.dependents.size === 0);
  }

  // -------------------------------------------------------------------------
  // Topological sort (Kahn's algorithm)
  // -------------------------------------------------------------------------

  /**
   * Return nodes in topological order (dependencies before dependents).
   *
   * @throws Error if the graph contains a cycle
   */
  topologicalSort(): GraphNode<T>[] {
    const inDegree = new Map<string, number>();
    const queue: string[] = [];
    const result: GraphNode<T>[] = [];

    // Initialize in-degrees
    for (const [id, node] of this.nodes) {
      const deg = node.dependencies.size;
      inDegree.set(id, deg);
      if (deg === 0) queue.push(id);
    }

    while (queue.length > 0) {
      const id = queue.shift()!;
      const node = this.nodes.get(id)!;
      result.push(node);

      for (const depId of node.dependents) {
        const newDeg = (inDegree.get(depId) ?? 0) - 1;
        inDegree.set(depId, newDeg);
        if (newDeg === 0) queue.push(depId);
      }
    }

    if (result.length !== this.nodes.size) {
      const remaining = [...this.nodes.keys()].filter((id) => !result.some((n) => n.id === id));
      throw new Error(
        `Cycle detected in dependency graph. Nodes involved: ${remaining.join(', ')}`
      );
    }

    return result;
  }

  // -------------------------------------------------------------------------
  // Parallel groups
  // -------------------------------------------------------------------------

  /**
   * Compute parallel execution groups (levels).
   * Nodes at the same level have no mutual dependencies and can run in parallel.
   */
  getParallelGroups(): ParallelGroup<T>[] {
    const sorted = this.topologicalSort();
    const levels = new Map<string, number>();

    // Compute level for each node (max dependency level + 1)
    for (const node of sorted) {
      let maxDepLevel = -1;
      for (const depId of node.dependencies) {
        const depLevel = levels.get(depId) ?? 0;
        if (depLevel > maxDepLevel) maxDepLevel = depLevel;
      }
      levels.set(node.id, maxDepLevel + 1);
    }

    // Group by level
    const groupMap = new Map<number, GraphNode<T>[]>();
    for (const node of sorted) {
      const level = levels.get(node.id) ?? 0;
      const group = groupMap.get(level) ?? [];
      group.push(node);
      groupMap.set(level, group);
    }

    return [...groupMap.entries()]
      .sort(([a], [b]) => a - b)
      .map(([level, nodes]) => ({ level, nodes }));
  }

  // -------------------------------------------------------------------------
  // Critical path
  // -------------------------------------------------------------------------

  /**
   * Compute the critical path (longest weighted path through the graph).
   */
  getCriticalPath(): CriticalPathResult<T> {
    const sorted = this.topologicalSort();
    const dist = new Map<string, number>();
    const prev = new Map<string, string | null>();

    // Initialize
    for (const node of sorted) {
      dist.set(node.id, 0);
      prev.set(node.id, null);
    }

    // Forward pass — compute longest path
    for (const node of sorted) {
      const currentDist = dist.get(node.id)!;
      for (const depId of node.dependents) {
        const depNode = this.nodes.get(depId)!;
        const newDist = currentDist + depNode.weight;
        if (newDist > (dist.get(depId) ?? 0)) {
          dist.set(depId, newDist);
          prev.set(depId, node.id);
        }
      }
    }

    // Find the end node with greatest distance
    let maxDist = 0;
    let endId: string | null = null;
    for (const [id, d] of dist) {
      if (d >= maxDist) {
        maxDist = d;
        endId = id;
      }
    }

    // Trace back the path
    const path: GraphNode<T>[] = [];
    let current = endId;
    while (current) {
      path.unshift(this.nodes.get(current)!);
      current = prev.get(current) ?? null;
    }

    return { path, totalWeight: maxDist + (path[0]?.weight ?? 0) };
  }

  // -------------------------------------------------------------------------
  // Execution state management
  // -------------------------------------------------------------------------

  /**
   * Get nodes that are ready to execute (all dependencies completed).
   */
  getReadyNodes(): GraphNode<T>[] {
    return [...this.nodes.values()].filter((node) => {
      if (node.status !== 'pending') return false;
      return [...node.dependencies].every((depId) => {
        const dep = this.nodes.get(depId);
        return dep?.status === 'completed' || dep?.status === 'skipped';
      });
    });
  }

  /**
   * Mark a node as started.
   */
  markRunning(id: string): void {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`Node not found: ${id}`);
    node.status = 'running';
  }

  /**
   * Mark a node as completed.
   */
  markCompleted(id: string): void {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`Node not found: ${id}`);
    node.status = 'completed';
  }

  /**
   * Mark a node as failed and optionally skip dependents.
   */
  markFailed(id: string, skipDependents: boolean = false): string[] {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`Node not found: ${id}`);
    node.status = 'failed';

    const skipped: string[] = [];
    if (skipDependents) {
      this.skipTransitiveDependents(id, skipped);
    }

    return skipped;
  }

  /**
   * Mark a node as skipped.
   */
  markSkipped(id: string): void {
    const node = this.nodes.get(id);
    if (!node) throw new Error(`Node not found: ${id}`);
    node.status = 'skipped';
  }

  /**
   * Check if the entire graph is complete (all nodes completed/skipped/failed).
   */
  isComplete(): boolean {
    return [...this.nodes.values()].every(
      (n) => n.status === 'completed' || n.status === 'skipped' || n.status === 'failed'
    );
  }

  /**
   * Reset all node statuses to 'pending'.
   */
  resetStatus(): void {
    for (const node of this.nodes.values()) {
      node.status = 'pending';
    }
  }

  // -------------------------------------------------------------------------
  // Diagnostics
  // -------------------------------------------------------------------------

  /**
   * Get diagnostic information about the graph.
   */
  diagnostics(): GraphDiagnostics {
    let edgeCount = 0;
    for (const node of this.nodes.values()) {
      edgeCount += node.dependencies.size;
    }

    const levels = this.nodes.size > 0 ? this.getParallelGroups() : [];
    const completed = [...this.nodes.values()].filter(
      (n) => n.status === 'completed' || n.status === 'skipped'
    ).length;

    return {
      nodeCount: this.nodes.size,
      edgeCount,
      maxDepth: levels.length,
      rootNodes: this.getRootNodes().map((n) => n.id),
      leafNodes: this.getLeafNodes().map((n) => n.id),
      hasCycles: false, // If we got here without error, no cycles
      completionPercentage: this.nodes.size > 0 ? (completed / this.nodes.size) * 100 : 0,
    };
  }

  // -------------------------------------------------------------------------
  // Private helpers
  // -------------------------------------------------------------------------

  private wouldCreateCycle(from: string, to: string): boolean {
    // Check if `from` is reachable from `to` (BFS)
    const visited = new Set<string>();
    const queue = [to];

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (current === from) return true;
      if (visited.has(current)) continue;
      visited.add(current);

      const node = this.nodes.get(current);
      if (node) {
        for (const depId of node.dependencies) {
          queue.push(depId);
        }
      }
    }

    return false;
  }

  private skipTransitiveDependents(id: string, skipped: string[]): void {
    const node = this.nodes.get(id);
    if (!node) return;

    for (const depId of node.dependents) {
      const dep = this.nodes.get(depId);
      if (dep && dep.status === 'pending') {
        dep.status = 'skipped';
        skipped.push(depId);
        this.skipTransitiveDependents(depId, skipped);
      }
    }
  }
}
