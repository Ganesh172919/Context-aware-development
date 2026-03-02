/**
 * ContextOS Daemon Client for VS Code Extension
 *
 * Daemon-first, CLI-fallback architecture:
 *   1. Try to connect to the daemon via WebSocket (using daemon.json for port)
 *   2. If daemon is unavailable, fall back to spawning `cad` CLI commands
 *
 * This ensures the extension always works — with or without a running daemon.
 * When the daemon IS running, latency-sensitive operations (search, package,
 * graph) are near-instant instead of paying CLI startup cost each time.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import * as net from 'node:net';
import * as os from 'node:os';
import * as vscode from 'vscode';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface DaemonInfo {
  port: number;
  pid: number;
  projectRoot: string;
  startedAt: string;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id?: string | number | null;
  result?: any;
  error?: { code: number; message: string };
  method?: string;
  params?: any;
}

type NotificationHandler = (method: string, params: any) => void;

// ---------------------------------------------------------------------------
// DaemonClient
// ---------------------------------------------------------------------------

export class DaemonClient implements vscode.Disposable {
  private socket: net.Socket | null = null;
  private projectRoot: string;
  private pendingRequests = new Map<
    string,
    { resolve: (val: any) => void; reject: (err: any) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private buffer = '';
  private connected = false;
  private notificationHandlers: NotificationHandler[] = [];
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(projectRoot: string) {
    this.projectRoot = projectRoot;
  }

  // -----------------------------------------------------------------------
  // Connection
  // -----------------------------------------------------------------------

  /**
   * Attempt to connect to the daemon. Returns true if successful.
   * Non-throwing — returns false if daemon is not running.
   */
  async connect(): Promise<boolean> {
    if (this.connected) return true;

    // Read daemon info to find IPC socket path
    const socketPath = this.getSocketPath();

    return new Promise<boolean>((resolve) => {
      const socket = net.createConnection(socketPath, () => {
        this.socket = socket;
        this.connected = true;
        resolve(true);
      });

      socket.on('data', (data) => {
        this.buffer += data.toString();
        let idx;
        while ((idx = this.buffer.indexOf('\n')) !== -1) {
          const line = this.buffer.slice(0, idx);
          this.buffer = this.buffer.slice(idx + 1);
          if (line.trim()) this.handleMessage(line);
        }
      });

      socket.on('error', () => {
        resolve(false);
      });

      socket.on('close', () => {
        this.connected = false;
        this.socket = null;
        // Reject pending
        for (const [, req] of this.pendingRequests) {
          clearTimeout(req.timer);
          req.reject(new Error('Daemon disconnected'));
        }
        this.pendingRequests.clear();

        // Auto-reconnect after 5s (if not disposed)
        if (!this.disposed) {
          this.reconnectTimer = setTimeout(() => {
            this.connect().catch(() => {});
          }, 5000);
        }
      });

      // Connection timeout
      setTimeout(() => {
        if (!this.connected) {
          socket.destroy();
          resolve(false);
        }
      }, 2000);
    });
  }

  private getSocketPath(): string {
    return process.platform === 'win32'
      ? '\\\\.\\pipe\\contextos-daemon-' + Buffer.from(this.projectRoot).toString('hex')
      : `${os.tmpdir()}/contextos-${Buffer.from(this.projectRoot).toString('hex')}.sock`;
  }

  get isConnected(): boolean {
    return this.connected && this.socket !== null && !this.socket.destroyed;
  }

  // -----------------------------------------------------------------------
  // JSON-RPC
  // -----------------------------------------------------------------------

  /**
   * Send a JSON-RPC request to the daemon.
   * Throws if not connected or request times out.
   */
  async request<T = any>(method: string, params?: Record<string, unknown>): Promise<T> {
    if (!this.isConnected || !this.socket) {
      throw new Error('Not connected to daemon');
    }

    return new Promise<T>((resolve, reject) => {
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        this.pendingRequests.delete(id);
        reject(new Error(`Daemon request timed out: ${method}`));
      }, 30_000);

      this.pendingRequests.set(id, { resolve, reject, timer });

      const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
      this.socket!.write(payload, (err) => {
        if (err) {
          clearTimeout(timer);
          this.pendingRequests.delete(id);
          reject(err);
        }
      });
    });
  }

  /**
   * Register a handler for daemon notifications (broadcasts).
   */
  onNotification(handler: NotificationHandler): vscode.Disposable {
    this.notificationHandlers.push(handler);
    return {
      dispose: () => {
        const idx = this.notificationHandlers.indexOf(handler);
        if (idx >= 0) this.notificationHandlers.splice(idx, 1);
      },
    };
  }

  private handleMessage(msgString: string): void {
    try {
      const msg = JSON.parse(msgString) as JsonRpcResponse;

      // Response to a pending request
      if (msg.id && this.pendingRequests.has(String(msg.id))) {
        const req = this.pendingRequests.get(String(msg.id))!;
        clearTimeout(req.timer);
        this.pendingRequests.delete(String(msg.id));
        if (msg.error) {
          req.reject(new Error(msg.error.message));
        } else {
          req.resolve(msg.result);
        }
        return;
      }

      // Server notification (no id, has method)
      if (msg.method) {
        for (const handler of this.notificationHandlers) {
          try {
            handler(msg.method, msg.params);
          } catch {}
        }
      }
    } catch {
      // Ignore unparseable messages
    }
  }

  // -----------------------------------------------------------------------
  // High-level convenience methods (daemon-first, CLI-fallback)
  // -----------------------------------------------------------------------

  /**
   * Try daemon first, fall back to CLI if daemon is unavailable.
   */
  async requestOrFallback<T>(
    method: string,
    params: Record<string, unknown> | undefined,
    cliFallback: () => Promise<T>,
  ): Promise<T> {
    if (this.isConnected) {
      try {
        return await this.request<T>(method, params);
      } catch {
        // Fall through to CLI
      }
    }
    return cliFallback();
  }

  async ping(): Promise<any> {
    return this.request('daemon.ping');
  }

  async contextPackage(task: string, maxUnits = 10): Promise<any> {
    return this.request('context.package', { task, maxUnits });
  }

  async contextSearch(query: string, topK = 10): Promise<any> {
    return this.request('context.semsearch', { query, topK });
  }

  async graphStats(): Promise<any> {
    return this.request('graph.stats');
  }

  async graphGet(): Promise<any> {
    return this.request('graph.get');
  }

  async runsList(limit = 25): Promise<any> {
    return this.request('runs.list', { limit });
  }

  async runsGet(runId: string): Promise<any> {
    return this.request('runs.get', { run_id: runId });
  }

  async runsDiff(runId: string): Promise<any> {
    return this.request('runs.diff', { run_id: runId });
  }

  // -----------------------------------------------------------------------
  // Dispose
  // -----------------------------------------------------------------------

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    for (const [, req] of this.pendingRequests) {
      clearTimeout(req.timer);
      req.reject(new Error('Client disposed'));
    }
    this.pendingRequests.clear();
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.connected = false;
  }
}
