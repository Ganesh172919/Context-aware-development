export interface ContextNode {
  id: string;
  type: 'context' | 'goal' | 'decision' | 'invariant' | 'component';
  content: unknown;
  title: string;
  tags: string[];
}

export interface ContextEdge {
  sourceId: string;
  targetId: string;
  type: 'relates_to' | 'depends_on' | 'achieves' | 'violates';
}

export class ContextGraph {
  private nodes = new Map<string, ContextNode>();
  private edges = new Set<ContextEdge>();
  private indices = {
    byTag: new Map<string, Set<string>>(),
    byType: new Map<string, Set<string>>()
  };

  /**
   * Adds or updates a node in the graph.
   */
  public upsertNode(node: ContextNode) {
    this.nodes.set(node.id, node);

    // Update indices
    if (!this.indices.byType.has(node.type)) {
      this.indices.byType.set(node.type, new Set());
    }
    this.indices.byType.get(node.type)!.add(node.id);

    for (const tag of node.tags) {
      if (!this.indices.byTag.has(tag)) {
        this.indices.byTag.set(tag, new Set());
      }
      this.indices.byTag.get(tag)!.add(node.id);
    }
  }

  /**
   * Removes a node and all of its associated edges.
   */
  public removeNode(id: string) {
    const node = this.nodes.get(id);
    if (!node) return;

    this.nodes.delete(id);

    // Clean up indices
    this.indices.byType.get(node.type)?.delete(id);
    for (const tag of node.tags) {
      this.indices.byTag.get(tag)?.delete(id);
    }

    // Clean up edges
    for (const edge of this.edges) {
      if (edge.sourceId === id || edge.targetId === id) {
        this.edges.delete(edge);
      }
    }
  }

  /**
   * Adds an edge pointing from a source to a target.
   */
  public addEdge(edge: ContextEdge) {
    this.edges.add(edge);
  }

  /**
   * Fast retrieval by ID
   */
  public getNode(id: string): ContextNode | undefined {
    return this.nodes.get(id);
  }

  /**
   * Search nodes by type or tag instantly using the indices
   */
  public searchBy(options: { type?: string; tag?: string }): ContextNode[] {
    let matches: Set<string> | undefined;

    if (options.type) {
      matches = this.indices.byType.get(options.type) || new Set();
    }

    if (options.tag) {
      const tagMatches = this.indices.byTag.get(options.tag) || new Set();
      if (matches) {
        // Intersect
        matches = new Set([...matches].filter((id) => tagMatches.has(id)));
      } else {
        matches = tagMatches;
      }
    }

    if (!matches) {
      return Array.from(this.nodes.values());
    }

    return Array.from(matches)
      .map((id) => this.nodes.get(id)!)
      .filter(Boolean);
  }

  /**
   * Retrieve immediate neighbors of a node
   */
  public getNeighbors(id: string, dir: 'out' | 'in' | 'both' = 'both'): ContextNode[] {
    const neighborIds = new Set<string>();

    for (const edge of this.edges) {
      if ((dir === 'both' || dir === 'out') && edge.sourceId === id) {
        neighborIds.add(edge.targetId);
      }
      if ((dir === 'both' || dir === 'in') && edge.targetId === id) {
        neighborIds.add(edge.sourceId);
      }
    }

    return Array.from(neighborIds)
      .map((nId) => this.nodes.get(nId)!)
      .filter(Boolean);
  }

  /**
   * Empties the graph
   */
  public clear() {
    this.nodes.clear();
    this.edges.clear();
    this.indices.byTag.clear();
    this.indices.byType.clear();
  }

  /**
   * Returns a lightweight summary snapshot of the graph for monitoring
   */
  public getStats() {
    return {
      nodes: this.nodes.size,
      edges: this.edges.size
    };
  }
}
