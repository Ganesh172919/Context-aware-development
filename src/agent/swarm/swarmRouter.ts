import { EventEmitter } from 'node:events';
import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('swarm-router');

export interface SwarmMessage {
    type: 'PROPOSE_CHANGE' | 'EVALUATE_CHANGE' | 'COMMIT_CHANGE';
    payload: any;
    originAgent: string;
    targetTopic?: string;
}

export class SwarmRouter extends EventEmitter {
    private agentSubscriptions = new Map<string, Set<string>>();

    constructor() {
        super();
        this.setMaxListeners(100);
    }

    /**
     * Agents subscribe to specific topics (e.g. 'node_changed:Decision')
     */
    subscribe(agentId: string, topics: string[]) {
        if (!this.agentSubscriptions.has(agentId)) {
            this.agentSubscriptions.set(agentId, new Set());
        }
        for (const topic of topics) {
            this.agentSubscriptions.get(agentId)!.add(topic);
            log.info(`Agent ${agentId} subscribed to topic: ${topic}`);
        }
    }

    /**
     * Publishes a message to the swarm. Agents listening to the topic will process it.
     */
    publish(message: SwarmMessage) {
        log.debug(`Swarm routing message [${message.type}] from ${message.originAgent}`);
        
        if (message.targetTopic) {
            this.emit(message.targetTopic, message);
        } else {
            // Broadcast to all Swarm listeners
            this.emit('broadcast', message);
        }
    }

    /**
     * Await an evaluation from specialized agents (e.g. Security Guardian)
     */
    async requestEvaluation(payload: any, requiredAgent: string): Promise<boolean> {
        return new Promise((resolve) => {
            const tempTopic = `eval_response_${Date.now()}`;
            
            // Timeout mechanism
            const timer = setTimeout(() => {
                this.removeAllListeners(tempTopic);
                log.warn(`Timeout waiting for evaluation from ${requiredAgent}`);
                resolve(false); 
            }, 5000);

            this.once(tempTopic, (responseMsg: SwarmMessage) => {
                clearTimeout(timer);
                resolve(responseMsg.payload?.isApproved || false);
            });

            this.publish({
                type: 'EVALUATE_CHANGE',
                originAgent: 'Orchestrator',
                targetTopic: `eval_request_${requiredAgent}`,
                payload: { ...payload, replyTo: tempTopic }
            });
        });
    }
}
