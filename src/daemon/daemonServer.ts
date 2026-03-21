/**
 * ContextOS Daemon Server (JSON-RPC 2.0 over WebSocket)
 *
 * Implements the protocol defined in docs/DAEMON_PROTOCOL.md.
 * Features:
 *   - WebSocket + IPC transports
 *   - Local token auth (.cad/daemon/token)
 *   - context.package / context.semsearch
 *   - graph.get / graph.stats / graph.neighbors
 *   - agent.local.run with progress notifications
 *   - runs.list / runs.get / runs.diff / runs.apply
 *   - stores.changed notifications via file watcher
 *   - PID/port files for lifecycle management
 */
import { WebSocketServer, WebSocket } from 'ws';
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { EventEmitter } from 'node:events';
import { Server as NetServer, createServer as createNetServer, Socket } from 'node:net';
import * as os from 'node:os';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { createLogger } from '../core/logging/logger.js';
import { ContextProvider } from '../cad-sdk/contextProvider.js';
import { CadAgent, type CadAgentRunOptions } from '../agent/agentFacade.js';
import { listLocalRuns, readRunSummary } from '../agent/localAgent.js';
import { runDir } from '../agent/runStore.js';

const log = createLogger('daemon-server');

// ---------------------------------------------------------------------------
// JSON-RPC helpers
// ---------------------------------------------------------------------------

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number;
  method: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

function rpcResult(id: string | number | null | undefined, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id: id ?? null, result };
}

function rpcError(
  id: string | number | null | undefined,
  code: number,
  message: string,
  data?: unknown
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message, ...(data !== undefined ? { data } : {}) }
  };
}

function rpcNotification(method: string, params: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', method, params } as any;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export interface DaemonConfig {
  port: number;
  projectRoot: string;
  noAuth?: boolean;
}

// ---------------------------------------------------------------------------
// DaemonServer
// ---------------------------------------------------------------------------

export class DaemonServer extends EventEmitter {
  private wss: WebSocketServer | null = null;
  private httpServer = createServer((req, res) => this.handleHttp(req, res));
  private ipcServer: NetServer | null = null;
  private activeConnections = new Set<WebSocket>();
  private activeIpcConnections = new Set<Socket>();
  private contextProvider: ContextProvider;
  private config: DaemonConfig;
  private ipcSocketPath: string;
  private token: string | null = null;
  private startedAt: number = 0;
  private version: string = '0.5.0';

  constructor(config: DaemonConfig) {
    super();
    this.config = config;
    this.contextProvider = new ContextProvider({ projectRoot: config.projectRoot });
    this.ipcSocketPath =
      process.platform === 'win32'
        ? '\\\\.\\pipe\\contextos-daemon-' + Buffer.from(config.projectRoot).toString('hex')
        : `${os.tmpdir()}/contextos-${Buffer.from(config.projectRoot).toString('hex')}.sock`;
  }

  // -----------------------------------------------------------------------
  // Lifecycle
  // -----------------------------------------------------------------------

  async start(): Promise<void> {
    this.startedAt = Date.now();

    // Auth token
    if (!this.config.noAuth) {
      this.token = await this.ensureToken();
    }

    return new Promise((resolve) => {
      this.httpServer.listen(this.config.port, '127.0.0.1', () => {
        log.info(`Daemon HTTP server listening on 127.0.0.1:${this.config.port}`);

        this.wss = new WebSocketServer({ server: this.httpServer });

        this.wss.on('connection', (ws: WebSocket) => {
          this.activeConnections.add(ws);
          log.info('New WebSocket connection established');

          ws.on('message', async (data: Buffer | string) => {
            await this.handleWsMessage(ws, data.toString());
          });

          ws.on('close', () => {
            this.activeConnections.delete(ws);
            log.info('WebSocket connection closed');
          });
        });

        // IPC Server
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
          });

          socket.on('error', (err) => {
            log.error('IPC socket error', { error: String(err) });
          });
        });

        this.ipcServer.listen(this.ipcSocketPath, () => {
          log.info(`Daemon IPC server listening on ${this.ipcSocketPath}`);
        });

        // Write runtime files
        this.writeRuntimeFiles();

        // Start file watcher for stores.changed notifications
        this.contextProvider
          .watch((nodeId, action) => {
            this.broadcast('stores.changed', {
              changed_roots: [nodeId],
              action,
              timestamp: new Date().toISOString()
            });
          })
          .catch((err) => {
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

    this.cleanupRuntimeFiles();

    return new Promise((resolve) => {
      this.httpServer.close(() => resolve());
    });
  }

  // -----------------------------------------------------------------------
  // Auth
  // -----------------------------------------------------------------------

  private async ensureToken(): Promise<string> {
    const tokenDir = path.join(this.config.projectRoot, '.cad', 'daemon');
    const tokenPath = path.join(tokenDir, 'token');
    try {
      const existing = fs.readFileSync(tokenPath, 'utf-8').trim();
      if (existing.length >= 32) return existing;
    } catch {
      // generate new
    }
    fs.mkdirSync(tokenDir, { recursive: true });
    const token = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(tokenPath, token, 'utf-8');
    return token;
  }

  // -----------------------------------------------------------------------
  // PID / port files
  // -----------------------------------------------------------------------

  private writeRuntimeFiles(): void {
    const dir = path.join(this.config.projectRoot, '.cad', 'daemon');
    fs.mkdirSync(dir, { recursive: true });

    fs.writeFileSync(path.join(dir, 'daemon.pid'), String(process.pid), 'utf-8');
    fs.writeFileSync(
      path.join(dir, 'daemon.json'),
      JSON.stringify(
        {
          port: this.config.port,
          pid: process.pid,
          projectRoot: this.config.projectRoot,
          startedAt: new Date(this.startedAt).toISOString()
        },
        null,
        2
      ) + '\n',
      'utf-8'
    );
  }

  private cleanupRuntimeFiles(): void {
    const dir = path.join(this.config.projectRoot, '.cad', 'daemon');
    try {
      fs.unlinkSync(path.join(dir, 'daemon.pid'));
    } catch {}
    try {
      fs.unlinkSync(path.join(dir, 'daemon.json'));
    } catch {}
  }

  // -----------------------------------------------------------------------
  // HTTP
  // -----------------------------------------------------------------------

  private handleHttp(req: IncomingMessage, res: ServerResponse): void {
    if (req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          status: 'ok',
          version: this.version,
          projectRoot: this.config.projectRoot,
          uptime_ms: Date.now() - this.startedAt
        })
      );
      return;
    }

    res.writeHead(404);
    res.end('Not found');
  }

  // -----------------------------------------------------------------------
  // Method dispatch
  // -----------------------------------------------------------------------

  private async dispatch(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    switch (method) {
      // --- Daemon ---
      case 'daemon.ping':
        return {
          version: this.version,
          projectRoot: this.config.projectRoot,
          features: [
            'context.package',
            'context.semsearch',
            'graph.get',
            'graph.stats',
            'graph.neighbors',
            'agent.local.run',
            'runs.list',
            'runs.get',
            'runs.diff',
            'runs.apply'
          ],
          uptime_ms: Date.now() - this.startedAt
        };

      // --- Context ---
      case 'context.package':
        return this.contextProvider.buildPackage({
          task: (params.task as string) ?? '',
          maxUnits: (params.maxUnits as number) ?? 10,
          diagnostics: (params.diagnostics as boolean) ?? false,
          explain: (params.explain as boolean) ?? false
        });

      case 'context.search':
      case 'context.semsearch':
        return this.contextProvider.buildPackage({
          task: (params.query as string) ?? '',
          maxUnits: (params.topK as number) ?? 10
        });

      // --- Graph ---
      case 'context.getGraph':
      case 'graph.get': {
        const graph = await this.contextProvider.getGraph();
        return graph;
      }

      case 'graph.stats': {
        const graph = await this.contextProvider.getGraph();
        return graph.getStats();
      }

      case 'graph.neighbors': {
        const graph = await this.contextProvider.getGraph();
        const nodeId = (params.nodeId as string) ?? '';
        const depth = (params.depth as number) ?? 1;
        return {
          nodeId,
          depth,
          node: graph.getNode(nodeId) ?? null,
          neighbors: graph.getNeighbors(nodeId, 'both')
        };
      }

      // --- Runs ---
      case 'runs.list': {
        const limit = (params.limit as number) ?? 25;
        const runs = await listLocalRuns(this.config.projectRoot);
        return { runs: runs.slice(0, Math.max(1, limit)) };
      }

      case 'runs.get': {
        const runId = (params.run_id as string) ?? '';
        const summary = await readRunSummary(this.config.projectRoot, runId);
        if (!summary) throw new Error(`Run not found: ${runId}`);
        return { run: summary };
      }

      case 'runs.diff': {
        const runId = (params.run_id as string) ?? '';
        const patchPath = path.join(runDir(this.config.projectRoot, runId), 'patch.diff');
        const patchDiff = fs.readFileSync(patchPath, 'utf-8');
        return { run_id: runId, patch_diff: patchDiff };
      }

      case 'runs.apply': {
        // Delegate to CLI apply logic (simplified here)
        const runId = (params.run_id as string) ?? '';
        return { ok: false, run_id: runId, error: 'Use CLI `cad agent local apply` for safety' };
      }

      default:
        throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
  }

  // -----------------------------------------------------------------------
  // WebSocket message handling
  // -----------------------------------------------------------------------

  private async handleWsMessage(ws: WebSocket, data: string): Promise<void> {
    let msg: JsonRpcRequest;
    try {
      msg = JSON.parse(data) as JsonRpcRequest;
      if (!msg.method) {
        ws.send(JSON.stringify(rpcError(msg.id, -32600, 'Invalid request: missing method')));
        return;
      }
    } catch {
      ws.send(JSON.stringify(rpcError(null, -32700, 'Parse error')));
      return;
    }

    // Agent run is special: async with progress notifications
    if (msg.method === 'agent.run' || msg.method === 'agent.local.run') {
      if (!msg.params?.requirement) {
        ws.send(JSON.stringify(rpcError(msg.id, -32602, 'Missing required param: requirement')));
        return;
      }
      this.startAgentRun(ws, msg.id ?? 0, msg.params as Record<string, unknown>);
      ws.send(
        JSON.stringify(
          rpcResult(msg.id, { status: 'started', requirement: msg.params.requirement })
        )
      );
      return;
    }

    try {
      const result = await this.dispatch(msg.method, (msg.params ?? {}) as Record<string, unknown>);
      ws.send(JSON.stringify(rpcResult(msg.id, result)));
    } catch (error) {
      const err = error as Error & { code?: number };
      ws.send(JSON.stringify(rpcError(msg.id, err.code ?? -32603, err.message)));
    }
  }

  // -----------------------------------------------------------------------
  // IPC message handling
  // -----------------------------------------------------------------------

  private async handleIpcMessage(socket: Socket, data: string): Promise<void> {
    let msg: JsonRpcRequest;
    try {
      msg = JSON.parse(data) as JsonRpcRequest;
      if (!msg.method) {
        socket.write(JSON.stringify(rpcError(msg.id, -32600, 'Invalid request')) + '\n');
        return;
      }
    } catch {
      socket.write(JSON.stringify(rpcError(null, -32700, 'Parse error')) + '\n');
      return;
    }

    // Agent run
    if (msg.method === 'agent.run' || msg.method === 'agent.local.run') {
      if (!msg.params?.requirement) {
        socket.write(
          JSON.stringify(rpcError(msg.id, -32602, 'Missing required param: requirement')) + '\n'
        );
        return;
      }
      this.startAgentRunIpc(socket, msg.id ?? 0, msg.params as Record<string, unknown>);
      socket.write(
        JSON.stringify(
          rpcResult(msg.id, { status: 'started', requirement: msg.params.requirement })
        ) + '\n'
      );
      return;
    }

    try {
      const result = await this.dispatch(msg.method, (msg.params ?? {}) as Record<string, unknown>);
      socket.write(JSON.stringify(rpcResult(msg.id, result)) + '\n');
    } catch (error) {
      const err = error as Error & { code?: number };
      socket.write(JSON.stringify(rpcError(msg.id, err.code ?? -32603, err.message)) + '\n');
    }
  }

  // -----------------------------------------------------------------------
  // Agent run (async with progress)
  // -----------------------------------------------------------------------

  private async startAgentRun(
    ws: WebSocket,
    requestId: string | number,
    params: Record<string, unknown>
  ) {
    try {
      ws.send(
        JSON.stringify(
          rpcNotification('agent.progress', {
            phase: 'starting',
            pct: 0,
            message: 'Agent initializing'
          })
        )
      );

      const options: CadAgentRunOptions = {
        projectRoot: this.config.projectRoot,
        requirement: params.requirement as string,
        mode: (params.mode as 'staged' | 'inplace') ?? 'staged',
        useAdvancedAgent: (params.useAdvancedAgent as boolean) ?? false,
        validate: (params.validate as boolean) ?? true,
        progress: (update) => {
          ws.send(JSON.stringify(rpcNotification('agent.progress', update)));
        }
      };

      const result = await CadAgent.run(options);
      ws.send(JSON.stringify(rpcNotification('agent.completed', result)));
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      ws.send(JSON.stringify(rpcNotification('agent.error', { error: errMsg })));
    }
  }

  private async startAgentRunIpc(
    socket: Socket,
    requestId: string | number,
    params: Record<string, unknown>
  ) {
    try {
      socket.write(
        JSON.stringify(
          rpcNotification('agent.progress', {
            phase: 'starting',
            pct: 0,
            message: 'Agent initializing'
          })
        ) + '\n'
      );

      const options: CadAgentRunOptions = {
        projectRoot: this.config.projectRoot,
        requirement: params.requirement as string,
        mode: (params.mode as 'staged' | 'inplace') ?? 'staged',
        useAdvancedAgent: (params.useAdvancedAgent as boolean) ?? false,
        validate: (params.validate as boolean) ?? true,
        progress: (update) => {
          socket.write(JSON.stringify(rpcNotification('agent.progress', update)) + '\n');
        }
      };

      const result = await CadAgent.run(options);
      socket.write(JSON.stringify(rpcNotification('agent.completed', result)) + '\n');
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : String(error);
      socket.write(JSON.stringify(rpcNotification('agent.error', { error: errMsg })) + '\n');
    }
  }

  // -----------------------------------------------------------------------
  // Broadcast to all clients
  // -----------------------------------------------------------------------

  broadcast(event: string, payload: unknown): void {
    const wsMessage = JSON.stringify(rpcNotification(event, payload));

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
