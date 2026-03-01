import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('invalidation-ripple');

export interface Edge {
    source: string;
    target: string;
    type: 'depends_on' | 'constrains' | 'implements' | 'invalidates' | 'relates_to';
}

export interface Node {
    id: string;
    status: 'ACTIVE' | 'STALE' | 'ARCHIVED';
    invalidationReason?: string;
}

export interface GraphInterface {
    getNode(id: string): Node | undefined;
    getOutgoingEdges(id: string): Edge[];
    updateNodeMetadata(id: string, metadata: Partial<Node>): void;
}

export class InvalidationRipple {
    private graph: GraphInterface;

    constructor(graphAdapter: GraphInterface) {
        this.graph = graphAdapter;
    }

    /**
     * Computes the invalidation ripple effect across the context graph when a node changes.
     * @param rootNodeId The ID of the node that was modified or deleted.
     * @param reason The trigger reason for invalidation.
     * @returns Array of node IDs that were transitioned to STALE.
     */
    propagateInvalidation(rootNodeId: string, reason: string): string[] {
        const visited = new Set<string>();
        const queue: string[] = [rootNodeId];
        const invalidatedNodes: string[] = [];

        log.info(`Starting invalidation ripple from node ${rootNodeId}. Reason: ${reason}`);

        while (queue.length > 0) {
            const current = queue.shift()!;
            if (visited.has(current)) continue;
            visited.add(current);

            const node = this.graph.getNode(current);
            if (!node) continue;

            // Only invalidate if currently ACTIVE
            if (node.status === 'ACTIVE') {
                this.graph.updateNodeMetadata(current, { 
                    status: 'STALE', 
                    invalidationReason: reason 
                });
                invalidatedNodes.push(current);
                log.debug(`Invalidated node: ${current}`);
            }

            // Traverse downstream dependencies
            const edges = this.graph.getOutgoingEdges(current);
            for (const edge of edges) {
                // Determine which edges propagate stale state
                if (edge.type === 'depends_on' || edge.type === 'implements' || edge.type === 'invalidates') {
                    queue.push(edge.target);
                }
            }
        }

        log.info(`Ripple complete. Invalidated ${invalidatedNodes.length} downstream nodes.`);
        return invalidatedNodes;
    }
}
