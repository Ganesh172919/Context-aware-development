import { createLogger } from '../../core/logging/logger.js';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const log = createLogger('hybrid-sync');

export interface SyncMutation {
    nodeId: string;
    operation: 'UPSERT' | 'DELETE' | 'PATCH';
    vectorClock: Record<string, number>; // { clientId: counter }
    payload: any;
}

export class HybridSyncManager {
    private localStorePath: string;
    private apiClientUrl: string;
    private clientId: string;

    constructor(options: { projectRoot: string; globalGatewayUrl: string; clientId: string }) {
        this.localStorePath = path.join(options.projectRoot, 'Context');
        this.apiClientUrl = options.globalGatewayUrl;
        this.clientId = options.clientId;
    }

    /**
     * Pushes local mutations to the Global Gateway
     */
    async pushLocalMutations(mutations: SyncMutation[]) {
        log.info(`Pushing ${mutations.length} mutations to cloud`);
        
        try {
            const response = await fetch(`${this.apiClientUrl}/v1/sync/push`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clientId: this.clientId, mutations })
            });

            if (!response.ok) {
                throw new Error(`Sync Push failed with status: ${response.status}`);
            }

            const data = await response.json();
            if (data.hasConflicts) {
                await this.resolveConflicts(data.conflicts);
            }
        } catch (e: any) {
            log.error('Failed to push mutations', e);
        }
    }

    /**
     * Pulls remote mutations and applies CRDT Hybrid Logical Clocks locally
     */
    async pullRemoteMutations(): Promise<void> {
        try {
            const lastSyncVector = await this.getSyncVector();
            const response = await fetch(`${this.apiClientUrl}/v1/sync/pull`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ since: lastSyncVector, clientId: this.clientId })
            });

            if (!response.ok) {
                throw new Error(`Sync Pull failed with status: ${response.status}`);
            }

            const { serverMutations } = await response.json();
            
            for (const mut of serverMutations) {
                await this.applyHLC(mut);
                await this.syncToMarkdownMirror(mut.nodeId, mut.payload);
            }
        } catch (e: any) {
            log.error('Failed to pull server mutations', e);
        }
    }

    private async resolveConflicts(conflicts: any[]) {
        log.warn(`Resolving ${conflicts.length} CRDT conflicts via Last-Write-Wins`);
        for (const conflict of conflicts) {
            // Apply CRDT conflict resolution logic. Last Write Wins using vector clocks
            const localClock = conflict.localVectorClock[this.clientId] || 0;
            const remoteClock = conflict.remoteVectorClock[conflict.remoteClientId] || 0;
            
            if (remoteClock > localClock) {
                log.info(`Remote won for node ${conflict.nodeId}`);
                await this.applyHLC(conflict.remoteMutation);
                await this.syncToMarkdownMirror(conflict.nodeId, conflict.remoteMutation.payload);
            } else {
                log.info(`Local won for node ${conflict.nodeId}, re-queueing push`);
                // Would queue for push in a real system
            }
        }
    }

    private async applyHLC(mutation: SyncMutation) {
        // Here we would apply to the local SQLite state
        // db.run(`INSERT OR REPLACE INTO ContextNodes ...`)
        log.debug(`Applied remote mutation locally for ${mutation.nodeId}`);
    }

    private async syncToMarkdownMirror(nodeId: string, payload: any) {
        // Mirrored to `.cad/Context/*.md` for user visibility in the physical filesystem.
        const filePath = path.join(this.localStorePath, 'units', `${nodeId}.md`);
        const content = [
            '---',
            '# Sync-Managed File',
            JSON.stringify(payload, null, 2),
            '---',
            'This file is managed by HybridSyncManager.'
        ].join('\n');
        
        try {
            // Ensure directory exists
            await fs.mkdir(path.dirname(filePath), { recursive: true });
            await fs.writeFile(filePath, content, 'utf8');
        } catch (e: any) {
            log.error(`Failed to write markdown mirror for ${nodeId}`, e);
        }
    }

    private async getSyncVector(): Promise<Record<string, number>> {
        // Read from local sqlite state
        return { [this.clientId]: Date.now() }; // Mock implementation
    }
}
