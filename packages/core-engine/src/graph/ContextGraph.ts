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

  public upsertNode(node: ContextNode) {
    this.nodes.set(node.id, node);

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

  public removeNode(id: string) {
    const node = this.nodes.get(id);
    if (!node) return;

    this.nodes.delete(id);
    this.indices.byType.get(node.type)?.delete(id);
    for (const tag of node.tags) {
      this.indices.byTag.get(tag)?.delete(id);
    }

    for (const edge of this.edges) {
      if (edge.sourceId === id || edge.targetId === id) {
        this.edges.delete(edge);
      }
    }
  }

  public addEdge(edge: ContextEdge) {
    this.edges.add(edge);
  }

  public getNode(id: string): ContextNode | undefined {
    return this.nodes.get(id);
  }

  public getAllNodes(): ContextNode[] {
    return Array.from(this.nodes.values());
  }

  public searchBy(options: { type?: string; tag?: string }): ContextNode[] {
    let matches: Set<string> | undefined;

    if (options.type) {
      matches = this.indices.byType.get(options.type) || new Set();
    }

    if (options.tag) {
      const tagMatches = this.indices.byTag.get(options.tag) || new Set();
      if (matches) {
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

  public clear() {
    this.nodes.clear();
    this.edges.clear();
    this.indices.byTag.clear();
    this.indices.byType.clear();
  }

  public getStats() {
    return {
      nodes: this.nodes.size,
      edges: this.edges.size
    };
  }
}
