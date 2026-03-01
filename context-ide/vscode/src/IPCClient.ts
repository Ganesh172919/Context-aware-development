import * as net from 'node:net';
import * as os from 'node:os';
import * as fs from 'node:fs';
import * as crypto from 'node:crypto';
import * as vscode from 'vscode';

export class DaemonIPCClient {
    private socket: net.Socket | null = null;
    private projectRoot: string;
    private pendingRequests = new Map<string, { resolve: (val: any) => void; reject: (err: any) => void }>();
    private buffer = '';

    constructor(projectRoot: string) {
        this.projectRoot = projectRoot;
    }

    async connect(): Promise<boolean> {
        return new Promise((resolve) => {
            const socketPath = process.platform === 'win32'
                ? '\\\\.\\pipe\\contextos-daemon-' + Buffer.from(this.projectRoot).toString('hex')
                : `${os.tmpdir()}/contextos-${Buffer.from(this.projectRoot).toString('hex')}.sock`;

            this.socket = net.createConnection(socketPath, () => {
                console.log('Connected to ContextOS Daemon IPC');
                resolve(true);
            });

            this.socket.on('data', (data) => {
                this.buffer += data.toString();
                let newlineIdx;
                while ((newlineIdx = this.buffer.indexOf('\n')) !== -1) {
                    const msgString = this.buffer.slice(0, newlineIdx);
                    this.buffer = this.buffer.slice(newlineIdx + 1);
                    if (msgString.trim()) {
                        this.handleMessage(msgString);
                    }
                }
            });

            this.socket.on('error', (err) => {
                if ((err as any).code === 'ENOENT' || (err as any).code === 'ECONNREFUSED') {
                    console.log('Daemon is not running or socket not found.');
                } else {
                    console.error('IPC Socket Error:', err);
                }
                resolve(false);
            });

            this.socket.on('close', () => {
                console.log('ContextOS Daemon IPC disconnected');
                this.socket = null;
                // Reject all pending
                for (const [id, req] of this.pendingRequests.entries()) {
                    req.reject(new Error('Daemon disconnected'));
                }
                this.pendingRequests.clear();
            });
        });
    }

    private handleMessage(msgString: string) {
        try {
            const msg = JSON.parse(msgString);
            
            // Handle JSON-RPC response
            if (msg.id && this.pendingRequests.has(msg.id)) {
                const req = this.pendingRequests.get(msg.id)!;
                if (msg.error) {
                    req.reject(new Error(msg.error.message));
                } else {
                    req.resolve(msg.result);
                }
                this.pendingRequests.delete(msg.id);
            } 
            // Handle broadcast events
            else if (msg.method) {
                vscode.commands.executeCommand('contextos.internal.handleDaemonMessage', msg);
            }
        } catch (e) {
            console.error('Failed to parse IPC message:', msgString, e);
        }
    }

    public isConnected(): boolean {
        return this.socket !== null && !this.socket.destroyed;
    }

    public async sendRequest(method: string, params: any): Promise<any> {
        if (!this.isConnected()) {
            throw new Error('Not connected to ContextOS Daemon');
        }

        return new Promise((resolve, reject) => {
            const id = crypto.randomUUID();
            this.pendingRequests.set(id, { resolve, reject });

            const payload = JSON.stringify({
                jsonrpc: '2.0',
                id,
                method,
                params
            }) + '\n';

            this.socket!.write(payload, (err) => {
                if (err) {
                    this.pendingRequests.delete(id);
                    reject(err);
                }
            });
            
            // Timeout after 60 seconds
            setTimeout(() => {
                if (this.pendingRequests.has(id)) {
                    this.pendingRequests.get(id)!.reject(new Error('Request timed out'));
                    this.pendingRequests.delete(id);
                }
            }, 60000);
        });
    }

    public close() {
        if (this.socket) {
            this.socket.destroy();
            this.socket = null;
        }
    }
}
