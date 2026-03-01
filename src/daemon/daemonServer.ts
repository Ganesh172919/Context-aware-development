import { WebSocketServer, WebSocket } from 'ws';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { EventEmitter } from 'node:events';
import { Server as NetServer, createServer as createNetServer, Socket } from 'node:net';
import * as os from 'node:os';
import * as fs from 'node:fs';
import { createLogger } from '../core/logging/logger.js';
import { ContextProvider } from '../cad-sdk/contextProvider.js';
import { CadAgent, type CadAgentRunOptions } from '../agent/agentFacade.js';

const log = createLogger('daemon-server');

export interface DaemonConfig {
  port: number;
  projectRoot: string;
}

export class DaemonServer extends EventEmitter {
  private wss: WebSocketServer | null = null;
  private httpServer = createServer((req, res) => this.handleHttp(req, res));
  private ipcServer: NetServer | null = null;
  private activeConnections = new Set<WebSocket>();
  private activeIpcConnections = new Set<Socket>();
  private contextProvider: ContextProvider;
  private config: DaemonConfig;
  private ipcSocketPath: string;

  constructor(config: DaemonConfig) {
    super();
    this.config = config;
    this.contextProvider = new ContextProvider({ projectRoot: config.projectRoot });
  }

  async start(): Promise<void> {
    return new Promise((resolve) => {
      this.httpServer.listen(this.config.port, () => {
        log.info(`Daemon HTTP server listening on port ${this.config.port}`);
        
        this.wss = new WebSocketServer({ server: this.httpServer });
        
        this.wss.on('connection', (ws: WebSocket) => {
          this.activeConnections.add(ws);
          log.info('New WebSocket connection established');

          ws.on('message', async (data: string) => {
            await this.handleWsMessage(ws, data);
          });

          ws.on('close', () => {
            this.activeConnections.delete(ws);
            log.info('WebSocket connection closed');
          });
        });

        // Setup IPC Server
        this.ipcSocketPath = process.platform === 'win32' 
          ? '\\\\.\\pipe\\contextos-daemon-' + Buffer.from(this.config.projectRoot).toString('hex')
          : `${os.tmpdir()}/contextos-${Buffer.from(this.config.projectRoot).toString('hex')}.sock`;

        if (process.platform !== 'win32' && fs.existsSync(this.ipcSocketPath)) {
          fs.unlinkSync(this.ipcSocketPath);
        }

        this.ipcServer = createNetServer((socket: Socket) => {
          this.activeIpcConnections.add(socket);
          log.info('New IPC connection established');

          let buffer = '';
          socket.on('data', async (data: Buffer) => {
            buffer += data.toString();
            let newlineIdx;
            while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
              const msgString = buffer.slice(0, newlineIdx);
              buffer = buffer.slice(newlineIdx + 1);
              if (msgString.trim()) {
                await this.handleIpcMessage(socket, msgString);
              }
            }
          });

          socket.on('close', () => {
            this.activeIpcConnections.delete(socket);
            log.info('IPC connection closed');
          });

          socket.on('error', (err) => {
            log.error('IPC socket error', { error: String(err) });
          });
        });

        this.ipcServer.listen(this.ipcSocketPath, () => {
          log.info(`Daemon IPC server listening on ${this.ipcSocketPath}`);
        });

        // Initialize ContextGraph and start watching for changes
        this.contextProvider.watch((nodeId, action) => {
          this.broadcast('graph.updated', { nodeId, action });
        }).catch(err => {
          log.error('Failed to start file watcher', { error: String(err) });
        });

        resolve();
      });
    });
  }

  async stop(): Promise<void> {
    for (const ws of this.activeConnections) {
      ws.close();
    }
    this.activeConnections.clear();

    for (const socket of this.activeIpcConnections) {
      socket.destroy();
    }
    this.activeIpcConnections.clear();

    if (this.wss) {
      this.wss.close();
    }

    if (this.ipcServer) {
        this.ipcServer.close();
        if (process.platform !== 'win32' && fs.existsSync(this.ipcSocketPath)) {
            fs.unlinkSync(this.ipcSocketPath);
        }
    }

    if (this.wss) {
      this.wss.close();
    }

    return new Promise((resolve) => {
      this.httpServer.close(() => resolve());
    });
  }

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', projectRoot: this.config.projectRoot }));
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  }

  private async handleWsMessage(ws: WebSocket, data: string): Promise<void> {
    try {
      const msg = JSON.parse(data);
      if (!msg.id || !msg.method) {
        throw new Error('Invalid JSON-RPC format');
      }

      let result: any;

      switch (msg.method) {
        case 'context.getGraph': {
          const graph = await this.contextProvider.getGraph();
          result = graph;
          break;
        }
        case 'context.search': {
          result = await this.contextProvider.buildPackage({
            task: msg.params?.query ?? '',
            maxUnits: msg.params?.topK ?? 10
          });
          break;
        }
        case 'agent.run': {
          if (!msg.params?.requirement) {
            throw new Error('Requirement is required for agent.run');
          }
          
          this.startAgentRun(ws, msg.id, msg.params);
          result = { status: 'started', requirement: msg.params.requirement };
          break;
        }
        default:
          throw new Error(`Method not found: ${msg.method}`);
      }

      ws.send(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result
      }));

    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      ws.send(JSON.stringify({
        jsonrpc: '2.0',
        error: { code: -32603, message: errMsg }
      }));
    }
  }

  private async handleIpcMessage(socket: Socket, data: string): Promise<void> {
    try {
      const msg = JSON.parse(data);
      if (!msg.id || !msg.method) {
        throw new Error('Invalid JSON-RPC format');
      }

      let result: any;

      switch (msg.method) {
        case 'context.getGraph': {
          const graph = await this.contextProvider.getGraph();
          result = graph;
          break;
        }
        case 'context.search': {
          result = await this.contextProvider.buildPackage({
            task: msg.params?.query ?? '',
            maxUnits: msg.params?.topK ?? 10
          });
          break;
        }
        case 'context.package': {
            // New IPC command for VS Code package request
            result = await this.contextProvider.buildPackage({
              task: msg.params?.task ?? '',
              format: msg.params?.format ?? 'summary',
              maxUnits: msg.params?.maxUnits ?? 10
            });
            break;
        }
        case 'agent.run': {
          if (!msg.params?.requirement) {
            throw new Error('Requirement is required for agent.run');
          }
          
          this.startAgentRunIpc(socket, msg.id, msg.params);
          result = { status: 'started', requirement: msg.params.requirement };
          break;
        }
        default:
          throw new Error(`Method not found: ${msg.method}`);
      }

      socket.write(JSON.stringify({
        jsonrpc: '2.0',
        id: msg.id,
        result
      }) + '\n');

    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      try {
        const msg = JSON.parse(data);
        socket.write(JSON.stringify({
          jsonrpc: '2.0',
          id: msg?.id,
          error: { code: -32603, message: errMsg }
        }) + '\n');
      } catch {
        socket.write(JSON.stringify({
          jsonrpc: '2.0',
          error: { code: -32700, message: 'Parse error' }
        }) + '\n');
      }
    }
  }

  private async startAgentRun(ws: WebSocket, requestId: string | number, params: any) {
    try {
      ws.send(JSON.stringify({
        jsonrpc: '2.0',
        method: 'agent.progress',
        params: { phase: 'starting', pct: 0, message: 'Agent initializing' }
      }));

      const options: CadAgentRunOptions = {
        projectRoot: this.config.projectRoot,
        requirement: params.requirement,
        mode: params.mode ?? 'staged',
        useAdvancedAgent: params.useAdvancedAgent ?? false,
        validate: params.validate ?? true,
        progress: (update) => {
          ws.send(JSON.stringify({
            jsonrpc: '2.0',
            method: 'agent.progress',
            params: update
          }));
        }
      };

      const result = await CadAgent.run(options);

      // Final notification
      ws.send(JSON.stringify({
        jsonrpc: '2.0',
        method: 'agent.completed',
        params: result
      }));

    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      ws.send(JSON.stringify({
        jsonrpc: '2.0',
        method: 'agent.error',
        params: { error: errMsg }
      }));
    }
  }

  private async startAgentRunIpc(socket: Socket, requestId: string | number, params: any) {
    try {
      socket.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'agent.progress',
        params: { phase: 'starting', pct: 0, message: 'Agent initializing' }
      }) + '\n');

      const options: CadAgentRunOptions = {
        projectRoot: this.config.projectRoot,
        requirement: params.requirement,
        mode: params.mode ?? 'staged',
        useAdvancedAgent: params.useAdvancedAgent ?? false,
        validate: params.validate ?? true,
        progress: (update) => {
          socket.write(JSON.stringify({
            jsonrpc: '2.0',
            method: 'agent.progress',
            params: update
          }) + '\n');
        }
      };

      const result = await CadAgent.run(options);

      // Final notification
      socket.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'agent.completed',
        params: result
      }) + '\n');

    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      socket.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'agent.error',
        params: { error: errMsg }
      }) + '\n');
    }
  }

  // Allow external modules to broadcast events to all connected clients
  broadcast(event: string, payload: any): void {
    const wsMessage = JSON.stringify({
      jsonrpc: '2.0',
      method: event,
      params: payload
    });

    for (const ws of this.activeConnections) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(wsMessage);
      }
    }
    
    const ipcMessage = wsMessage + '\n';
    for (const socket of this.activeIpcConnections) {
        if (!socket.destroyed) {
            socket.write(ipcMessage);
        }
    }
  }
}
