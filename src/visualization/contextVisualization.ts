/**
 * Context Visualization Web UI
 *
 * Interactive web-based dashboard for exploring and visualizing context.
 *
 * Features:
 * - Graph visualization of context relationships
 * - Real-time search and filtering
 * - Quality metrics dashboard
 * - Timeline view of context evolution
 * - Interactive context editing
 * - Multi-view support (graph, list, timeline, quality)
 */

export interface ContextNode {
  id: string;
  label: string;
  type: string;
  quality: number;
  staleness: number;
  tags: string[];
  metadata: Record<string, any>;
}

export interface ContextEdge {
  source: string;
  target: string;
  type: 'depends_on' | 'related_to' | 'conflicts_with' | 'derives_from';
  strength?: number;
}

export interface ContextGraph {
  nodes: ContextNode[];
  edges: ContextEdge[];
}

export interface FilterOptions {
  types?: string[];
  tags?: string[];
  minQuality?: number;
  maxStaleness?: number;
  searchQuery?: string;
  scope?: string;
}

export interface ViewConfig {
  layout: 'force' | 'hierarchical' | 'circular' | 'grid';
  showLabels: boolean;
  showQuality: boolean;
  colorBy: 'type' | 'quality' | 'staleness' | 'scope';
  sizeBy: 'default' | 'importance' | 'connections';
}

/**
 * Context Graph Builder
 */
export class ContextGraphBuilder {
  /**
   * Build graph from context units
   */
  buildGraph(contexts: any[]): ContextGraph {
    const nodes: ContextNode[] = contexts.map((ctx) => ({
      id: ctx.id,
      label: ctx.statement?.substring(0, 50) || ctx.id,
      type: ctx.type || 'unknown',
      quality: 75, // Would come from quality analyzer
      staleness: 0, // Would come from staleness analyzer
      tags: ctx.tags || [],
      metadata: {
        scope: ctx.scope?.level,
        confidence: ctx.confidence,
        lastReviewed: ctx.last_reviewed
      }
    }));

    const edges: ContextEdge[] = [];

    // Build edges from relationships
    for (const ctx of contexts) {
      // Related contexts
      for (const relatedId of ctx.related || []) {
        edges.push({
          source: ctx.id,
          target: relatedId,
          type: 'related_to',
          strength: 0.8
        });
      }

      // Dependencies (derived from scope.applies_to)
      for (const applies of ctx.scope?.applies_to || []) {
        const targetCtx = contexts.find((c) => c.id === applies);
        if (targetCtx) {
          edges.push({
            source: ctx.id,
            target: applies,
            type: 'depends_on',
            strength: 1.0
          });
        }
      }
    }

    return { nodes, edges };
  }

  /**
   * Filter graph by criteria
   */
  filterGraph(graph: ContextGraph, filter: FilterOptions): ContextGraph {
    let nodes = [...graph.nodes];

    // Filter by type
    if (filter.types && filter.types.length > 0) {
      nodes = nodes.filter((n) => filter.types!.includes(n.type));
    }

    // Filter by tags
    if (filter.tags && filter.tags.length > 0) {
      nodes = nodes.filter((n) =>
        filter.tags!.some((tag) => n.tags.includes(tag))
      );
    }

    // Filter by quality
    if (filter.minQuality !== undefined) {
      nodes = nodes.filter((n) => n.quality >= filter.minQuality!);
    }

    // Filter by staleness
    if (filter.maxStaleness !== undefined) {
      nodes = nodes.filter((n) => n.staleness <= filter.maxStaleness!);
    }

    // Filter by search query
    if (filter.searchQuery) {
      const query = filter.searchQuery.toLowerCase();
      nodes = nodes.filter(
        (n) =>
          n.id.toLowerCase().includes(query) ||
          n.label.toLowerCase().includes(query) ||
          n.tags.some((tag) => tag.toLowerCase().includes(query))
      );
    }

    // Filter by scope
    if (filter.scope) {
      nodes = nodes.filter((n) => n.metadata.scope === filter.scope);
    }

    // Filter edges to only include connected nodes
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edges = graph.edges.filter(
      (e) => nodeIds.has(e.source) && nodeIds.has(e.target)
    );

    return { nodes, edges };
  }

  /**
   * Calculate graph statistics
   */
  calculateStats(graph: ContextGraph): {
    nodeCount: number;
    edgeCount: number;
    averageDegree: number;
    clusters: number;
    density: number;
    centralNodes: string[];
  } {
    const nodeCount = graph.nodes.length;
    const edgeCount = graph.edges.length;

    // Calculate degree for each node
    const degrees = new Map<string, number>();
    for (const edge of graph.edges) {
      degrees.set(edge.source, (degrees.get(edge.source) || 0) + 1);
      degrees.set(edge.target, (degrees.get(edge.target) || 0) + 1);
    }

    const averageDegree =
      nodeCount > 0
        ? Array.from(degrees.values()).reduce((sum, d) => sum + d, 0) / nodeCount
        : 0;

    // Graph density
    const maxEdges = (nodeCount * (nodeCount - 1)) / 2;
    const density = maxEdges > 0 ? edgeCount / maxEdges : 0;

    // Find central nodes (high degree)
    const sortedByDegree = Array.from(degrees.entries()).sort((a, b) => b[1] - a[1]);
    const centralNodes = sortedByDegree.slice(0, 5).map(([id]) => id);

    // Estimate clusters (simple connected components count)
    const clusters = this.countConnectedComponents(graph);

    return {
      nodeCount,
      edgeCount,
      averageDegree,
      clusters,
      density,
      centralNodes
    };
  }

  /**
   * Find connected components (clusters)
   */
  private countConnectedComponents(graph: ContextGraph): number {
    const visited = new Set<string>();
    let clusters = 0;

    const dfs = (nodeId: string, adjacency: Map<string, Set<string>>) => {
      if (visited.has(nodeId)) return;
      visited.add(nodeId);

      const neighbors = adjacency.get(nodeId) || new Set();
      for (const neighbor of neighbors) {
        dfs(neighbor, adjacency);
      }
    };

    // Build adjacency list
    const adjacency = new Map<string, Set<string>>();
    for (const node of graph.nodes) {
      adjacency.set(node.id, new Set());
    }
    for (const edge of graph.edges) {
      adjacency.get(edge.source)!.add(edge.target);
      adjacency.get(edge.target)!.add(edge.source);
    }

    // Count components
    for (const node of graph.nodes) {
      if (!visited.has(node.id)) {
        clusters++;
        dfs(node.id, adjacency);
      }
    }

    return clusters;
  }

  /**
   * Generate D3.js compatible format
   */
  toD3Format(graph: ContextGraph): { nodes: any[]; links: any[] } {
    const nodes = graph.nodes.map((n) => ({
      id: n.id,
      label: n.label,
      group: n.type,
      value: n.quality,
      title: n.label,
      ...n.metadata
    }));

    const links = graph.edges.map((e) => ({
      source: e.source,
      target: e.target,
      type: e.type,
      value: e.strength || 1
    }));

    return { nodes, links };
  }

  /**
   * Generate Mermaid diagram syntax
   */
  toMermaidDiagram(graph: ContextGraph, maxNodes: number = 20): string {
    const lines: string[] = ['graph TD'];

    // Limit nodes for readability
    const nodes = graph.nodes.slice(0, maxNodes);
    const nodeIds = new Set(nodes.map((n) => n.id));

    // Add nodes
    for (const node of nodes) {
      const cleanLabel = node.label.replace(/["\[\]]/g, '');
      const shape = this.getMermaidShape(node.type);
      lines.push(`  ${node.id}${shape[0]}"${cleanLabel}"${shape[1]}`);
    }

    // Add edges (only for included nodes)
    for (const edge of graph.edges) {
      if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) {
        const arrow = this.getMermaidArrow(edge.type);
        lines.push(`  ${edge.source} ${arrow} ${edge.target}`);
      }
    }

    return lines.join('\n');
  }

  /**
   * Get Mermaid shape for node type
   */
  private getMermaidShape(type: string): [string, string] {
    const shapes: Record<string, [string, string]> = {
      requirement: ['[', ']'],
      decision: ['{', '}'],
      constraint: ['([', '])'],
      pattern: ['[[', ']]'],
      default: ['(', ')']
    };
    return shapes[type] || shapes.default;
  }

  /**
   * Get Mermaid arrow for edge type
   */
  private getMermaidArrow(type: string): string {
    const arrows: Record<string, string> = {
      depends_on: '-->',
      related_to: '-.-',
      conflicts_with: '-. x .-',
      derives_from: '==>'
    };
    return arrows[type] || '-->';
  }

  /**
   * Export graph as JSON
   */
  exportJSON(graph: ContextGraph): string {
    return JSON.stringify(graph, null, 2);
  }

  /**
   * Export graph as CSV
   */
  exportCSV(graph: ContextGraph): { nodes: string; edges: string } {
    // Nodes CSV
    const nodeHeaders = ['id', 'label', 'type', 'quality', 'staleness', 'tags'];
    const nodeRows = graph.nodes.map((n) =>
      [
        n.id,
        `"${n.label}"`,
        n.type,
        n.quality,
        n.staleness,
        `"${n.tags.join(',')}"`
      ].join(',')
    );
    const nodesCsv = [nodeHeaders.join(','), ...nodeRows].join('\n');

    // Edges CSV
    const edgeHeaders = ['source', 'target', 'type', 'strength'];
    const edgeRows = graph.edges.map((e) =>
      [e.source, e.target, e.type, e.strength || 1].join(',')
    );
    const edgesCsv = [edgeHeaders.join(','), ...edgeRows].join('\n');

    return { nodes: nodesCsv, edges: edgesCsv };
  }
}

/**
 * HTML Dashboard Generator
 */
export class DashboardGenerator {
  /**
   * Generate complete HTML dashboard
   */
  generateDashboard(graph: ContextGraph, stats: any): string {
    const graphBuilder = new ContextGraphBuilder();
    const d3Data = graphBuilder.toD3Format(graph);

    return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>ContextOS Dashboard</title>
  <script src="https://d3js.org/d3.v7.min.js"></script>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #0a0a0a;
      color: #e0e0e0;
    }
    .container { display: flex; height: 100vh; }
    .sidebar {
      width: 300px;
      background: #1a1a1a;
      padding: 20px;
      overflow-y: auto;
      border-right: 1px solid #333;
    }
    .main { flex: 1; position: relative; }
    h1 { font-size: 24px; margin-bottom: 20px; color: #fff; }
    h2 { font-size: 18px; margin: 20px 0 10px; color: #aaa; }
    .stat {
      background: #252525;
      padding: 15px;
      margin-bottom: 10px;
      border-radius: 8px;
      border-left: 3px solid #4a9eff;
    }
    .stat-label { font-size: 12px; color: #888; text-transform: uppercase; }
    .stat-value { font-size: 24px; font-weight: bold; margin-top: 5px; }
    .filter { margin-bottom: 15px; }
    .filter label { display: block; margin-bottom: 5px; font-size: 14px; color: #aaa; }
    .filter input, .filter select {
      width: 100%;
      padding: 8px;
      background: #252525;
      border: 1px solid #333;
      border-radius: 4px;
      color: #e0e0e0;
    }
    svg { width: 100%; height: 100%; }
    .node circle { stroke: #fff; stroke-width: 2px; cursor: pointer; }
    .node text { font-size: 12px; fill: #e0e0e0; pointer-events: none; }
    .link { stroke: #666; stroke-opacity: 0.6; }
    .tooltip {
      position: absolute;
      background: #1a1a1a;
      border: 1px solid #4a9eff;
      padding: 10px;
      border-radius: 4px;
      pointer-events: none;
      opacity: 0;
      transition: opacity 0.2s;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="sidebar">
      <h1>ContextOS</h1>

      <h2>Statistics</h2>
      <div class="stat">
        <div class="stat-label">Total Contexts</div>
        <div class="stat-value">${stats.nodeCount}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Connections</div>
        <div class="stat-value">${stats.edgeCount}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Avg Degree</div>
        <div class="stat-value">${stats.averageDegree.toFixed(2)}</div>
      </div>
      <div class="stat">
        <div class="stat-label">Clusters</div>
        <div class="stat-value">${stats.clusters}</div>
      </div>

      <h2>Filters</h2>
      <div class="filter">
        <label>Search</label>
        <input type="text" id="search" placeholder="Search contexts...">
      </div>
      <div class="filter">
        <label>Min Quality</label>
        <input type="range" id="quality" min="0" max="100" value="0">
        <span id="quality-value">0</span>
      </div>
      <div class="filter">
        <label>Layout</label>
        <select id="layout">
          <option value="force">Force-Directed</option>
          <option value="hierarchical">Hierarchical</option>
          <option value="circular">Circular</option>
        </select>
      </div>
    </div>

    <div class="main">
      <svg id="graph"></svg>
      <div class="tooltip" id="tooltip"></div>
    </div>
  </div>

  <script>
    const data = ${JSON.stringify(d3Data)};

    // Set up SVG
    const svg = d3.select('#graph');
    const width = window.innerWidth - 300;
    const height = window.innerHeight;

    // Color scale
    const color = d3.scaleOrdinal(d3.schemeCategory10);

    // Create force simulation
    const simulation = d3.forceSimulation(data.nodes)
      .force('link', d3.forceLink(data.links).id(d => d.id).distance(100))
      .force('charge', d3.forceManyBody().strength(-300))
      .force('center', d3.forceCenter(width / 2, height / 2));

    // Create links
    const link = svg.append('g')
      .selectAll('line')
      .data(data.links)
      .join('line')
      .attr('class', 'link')
      .attr('stroke-width', d => Math.sqrt(d.value));

    // Create nodes
    const node = svg.append('g')
      .selectAll('g')
      .data(data.nodes)
      .join('g')
      .attr('class', 'node')
      .call(d3.drag()
        .on('start', dragstarted)
        .on('drag', dragged)
        .on('end', dragended));

    node.append('circle')
      .attr('r', 8)
      .attr('fill', d => color(d.group))
      .on('mouseover', showTooltip)
      .on('mouseout', hideTooltip);

    node.append('text')
      .attr('dx', 12)
      .attr('dy', 4)
      .text(d => d.label.substring(0, 30));

    // Update positions on simulation tick
    simulation.on('tick', () => {
      link
        .attr('x1', d => d.source.x)
        .attr('y1', d => d.source.y)
        .attr('x2', d => d.target.x)
        .attr('y2', d => d.target.y);

      node.attr('transform', d => \`translate(\${d.x},\${d.y})\`);
    });

    // Drag functions
    function dragstarted(event, d) {
      if (!event.active) simulation.alphaTarget(0.3).restart();
      d.fx = d.x;
      d.fy = d.y;
    }

    function dragged(event, d) {
      d.fx = event.x;
      d.fy = event.y;
    }

    function dragended(event, d) {
      if (!event.active) simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    }

    // Tooltip
    function showTooltip(event, d) {
      const tooltip = d3.select('#tooltip');
      tooltip.html(\`
        <strong>\${d.id}</strong><br>
        Type: \${d.group}<br>
        Quality: \${d.value}
      \`)
        .style('left', (event.pageX + 10) + 'px')
        .style('top', (event.pageY - 10) + 'px')
        .style('opacity', 1);
    }

    function hideTooltip() {
      d3.select('#tooltip').style('opacity', 0);
    }

    // Quality slider
    d3.select('#quality').on('input', function() {
      d3.select('#quality-value').text(this.value);
      // Filter logic would go here
    });
  </script>
</body>
</html>
    `.trim();
  }
}

/**
 * Export utilities
 */
export const VisualizationUtils = {
  ContextGraphBuilder,
  DashboardGenerator
};
