/**
 * ContextOS Local Daemon
 * 
 * Provides a long-running background process that maintains the unified ContextGraph
 * in memory and exposes an IPC / WebSocket interface for IDE extensions to
 * connect and interact with the Agent Swarm.
 */

import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { ContextGraph } from '@contextos/core-engine';
import { getEventBus } from '../core/events/eventBus.js';
import { createLogger } from '../core/logging/logger.js';

const log = createLogger('contextos-daemon');

export interface DaemonConfig {
  port?: number;
}

export class ContextDaemon {
  private readonly config: Required<DaemonConfig>;
  private readonly graph: ContextGraph;
  private httpServer: ReturnType<typeof createServer> | null = null;
  private wss: WebSocketServer | null = null;
  private isRunning: boolean = false;

  constructor(config?: DaemonConfig) {
    this.config = {
      port: config?.port ?? 4321
    };
    this.graph = new ContextGraph();
    this.setupListeners();
  }

  private setupListeners(): void {
    const bus = getEventBus();
    
    // Wire orchestrator events to WebSocket clients
    bus.on('orchestrator.task.started', (evt) => this.broadcast({ type: 'task_started', payload: evt }));
    bus.on('orchestrator.task.completed', (evt) => this.broadcast({ type: 'task_completed', payload: evt }));
    bus.on('orchestrator.files.modified', (evt) => {
      this.broadcast({ type: 'files_modified', payload: evt });
      // Here TesterAgent could be kicked off
    });
  }

  public async start(): Promise<void> {
    if (this.isRunning) return;

    return new Promise((resolve) => {
      this.httpServer = createServer((req, res) => {
        if (req.url === '/health') {
          res.writeHead(200);
          res.end(JSON.stringify({ status: 'ok', graphNodes: this.graph.getStats().nodes }));
        } else {
          res.writeHead(404);
          res.end();
        }
      });

      this.wss = new WebSocketServer({ server: this.httpServer });

      this.wss.on('connection', (ws) => {
        log.info('IDE Client connected via WebSocket');
        
        ws.on('message', (message) => {
          try {
            const data = JSON.parse(message.toString());
            this.handleClientCommand(ws, data);
          } catch (e) {
            log.error('Invalid message from IDE client', e instanceof Error ? e : new Error(String(e)));
          }
        });
      });

      this.httpServer.listen(this.config.port, () => {
        this.isRunning = true;
        log.info(`ContextOS Daemon started on port ${this.config.port}`);
        resolve();
      });
    });
  }

  private handleClientCommand(ws: any, command: any): void {
    if (command.type === 'query_graph') {
      const nodes = this.graph.searchBy(command.query || {});
      ws.send(JSON.stringify({ type: 'graph_results', payload: nodes }));
    }
  }

  private broadcast(message: any): void {
    if (!this.wss) return;
    const msgString = JSON.stringify(message);
    for (const client of this.wss.clients) {
      if (client.readyState === 1) { // OPEN
        client.send(msgString);
      }
    }
  }

  public async stop(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!this.isRunning || !this.httpServer) return resolve();
      
      this.wss?.close();
      this.httpServer.close((err) => {
        if (err) return reject(err);
        this.isRunning = false;
        log.info('ContextOS Daemon stopped');
        resolve();
      });
    });
  }
}

// ---------------------------------------------------------------------------
// Singleton / Start command
// ---------------------------------------------------------------------------

let _instance: ContextDaemon | null = null;

export function getDaemon(config?: DaemonConfig): ContextDaemon {
  if (!_instance) _instance = new ContextDaemon(config);
  return _instance;
}
