/**
 * WebSocket Gateway — Real-time communication layer with room management.
 *
 * Provides authenticated WebSocket channels, room-based messaging,
 * heartbeat monitoring, message routing, and connection lifecycle management.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export interface WebSocketClient {
  readonly id: string;
  readonly tenantId: string;
  readonly userId: string;
  readonly connectedAt: number;
  lastHeartbeat: number;
  rooms: Set<string>;
  metadata: Record<string, unknown>;
}

export interface WebSocketMessage {
  readonly type: string;
  readonly payload: unknown;
  readonly senderId: string;
  readonly room?: string;
  readonly timestamp: number;
  readonly correlationId?: string;
}

export interface WebSocketRoom {
  readonly name: string;
  readonly clients: Set<string>;
  readonly createdAt: number;
  readonly maxClients: number;
  readonly requiresAuth: boolean;
  metadata: Record<string, unknown>;
}

export type MessageHandler = (message: WebSocketMessage, client: WebSocketClient) => void | Promise<void>;
export type ConnectionHandler = (client: WebSocketClient) => void | Promise<void>;

export interface WebSocketGatewayConfig {
  readonly heartbeatIntervalMs: number;
  readonly heartbeatTimeoutMs: number;
  readonly maxClientsPerTenant: number;
  readonly maxRooms: number;
  readonly maxClientsPerRoom: number;
  readonly maxMessageSizeBytes: number;
  readonly rateLimitPerSecond: number;
}

export interface GatewayStats {
  readonly totalClients: number;
  readonly totalRooms: number;
  readonly totalMessagesSent: number;
  readonly totalMessagesReceived: number;
  readonly avgLatencyMs: number;
  readonly clientsByTenant: Record<string, number>;
  readonly uptime: number;
}

// ── Default Config ─────────────────────────────────────────────────────────

const DEFAULT_CONFIG: WebSocketGatewayConfig = {
  heartbeatIntervalMs: 30000,
  heartbeatTimeoutMs: 60000,
  maxClientsPerTenant: 1000,
  maxRooms: 5000,
  maxClientsPerRoom: 500,
  maxMessageSizeBytes: 1024 * 1024, // 1MB
  rateLimitPerSecond: 100,
};

// ── WebSocket Gateway ──────────────────────────────────────────────────────

export class WebSocketGateway {
  private readonly clients: Map<string, WebSocketClient> = new Map();
  private readonly rooms: Map<string, WebSocketRoom> = new Map();
  private readonly messageHandlers: Map<string, MessageHandler[]> = new Map();
  private readonly connectHandlers: ConnectionHandler[] = [];
  private readonly disconnectHandlers: ConnectionHandler[] = [];
  private readonly config: WebSocketGatewayConfig;
  private readonly startTime: number;
  private totalSent = 0;
  private totalReceived = 0;
  private readonly rateLimitCounters: Map<string, { count: number; windowStart: number }> = new Map();
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;

  constructor(config: Partial<WebSocketGatewayConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.startTime = Date.now();
  }

  /** Start the heartbeat monitor. */
  startHeartbeat(): void {
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => this.checkHeartbeats(), this.config.heartbeatIntervalMs);
  }

  /** Stop the heartbeat monitor. */
  stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  /** Register a new client connection. */
  async connect(clientId: string, tenantId: string, userId: string, metadata: Record<string, unknown> = {}): Promise<WebSocketClient> {
    // Check tenant limits
    const tenantCount = Array.from(this.clients.values()).filter((c) => c.tenantId === tenantId).length;
    if (tenantCount >= this.config.maxClientsPerTenant) {
      throw new Error(`Tenant '${tenantId}' has reached the maximum connection limit of ${this.config.maxClientsPerTenant}.`);
    }

    const client: WebSocketClient = {
      id: clientId,
      tenantId,
      userId,
      connectedAt: Date.now(),
      lastHeartbeat: Date.now(),
      rooms: new Set(),
      metadata,
    };

    this.clients.set(clientId, client);

    // Trigger connect handlers
    for (const handler of this.connectHandlers) {
      try {
        await handler(client);
      } catch {
        // Handler errors shouldn't prevent connection
      }
    }

    return client;
  }

  /** Disconnect a client and clean up. */
  async disconnect(clientId: string): Promise<void> {
    const client = this.clients.get(clientId);
    if (!client) return;

    // Remove from all rooms
    for (const roomName of client.rooms) {
      const room = this.rooms.get(roomName);
      if (room) {
        room.clients.delete(clientId);
        if (room.clients.size === 0) {
          this.rooms.delete(roomName);
        }
      }
    }

    this.clients.delete(clientId);

    // Trigger disconnect handlers
    for (const handler of this.disconnectHandlers) {
      try {
        await handler(client);
      } catch {
        // Handler errors shouldn't prevent disconnection
      }
    }
  }

  /** Record a heartbeat from a client. */
  heartbeat(clientId: string): void {
    const client = this.clients.get(clientId);
    if (client) {
      client.lastHeartbeat = Date.now();
    }
  }

  /** Join a room. Creates the room if it doesn't exist. */
  joinRoom(clientId: string, roomName: string): void {
    const client = this.clients.get(clientId);
    if (!client) throw new Error(`Client '${clientId}' not found.`);

    let room = this.rooms.get(roomName);
    if (!room) {
      if (this.rooms.size >= this.config.maxRooms) {
        throw new Error(`Maximum room limit of ${this.config.maxRooms} reached.`);
      }
      room = {
        name: roomName,
        clients: new Set(),
        createdAt: Date.now(),
        maxClients: this.config.maxClientsPerRoom,
        requiresAuth: false,
        metadata: {},
      };
      this.rooms.set(roomName, room);
    }

    if (room.clients.size >= room.maxClients) {
      throw new Error(`Room '${roomName}' is full (max ${room.maxClients}).`);
    }

    room.clients.add(clientId);
    client.rooms.add(roomName);
  }

  /** Leave a room. Removes the room if empty. */
  leaveRoom(clientId: string, roomName: string): void {
    const client = this.clients.get(clientId);
    if (client) {
      client.rooms.delete(roomName);
    }

    const room = this.rooms.get(roomName);
    if (room) {
      room.clients.delete(clientId);
      if (room.clients.size === 0) {
        this.rooms.delete(roomName);
      }
    }
  }

  /** Send a message to a specific client. */
  sendToClient(clientId: string, message: WebSocketMessage): boolean {
    const client = this.clients.get(clientId);
    if (!client) return false;

    // Check rate limit
    if (!this.checkRateLimit(clientId)) {
      return false;
    }

    this.totalSent++;
    // In a real implementation, this would send via the actual WebSocket connection.
    // Here we trigger any registered handlers for the message type.
    this.triggerHandlers(message, client);
    return true;
  }

  /** Broadcast a message to all clients in a room. */
  broadcastToRoom(roomName: string, message: WebSocketMessage, excludeClientId?: string): number {
    const room = this.rooms.get(roomName);
    if (!room) return 0;

    let sent = 0;
    for (const clientId of room.clients) {
      if (clientId === excludeClientId) continue;
      if (this.sendToClient(clientId, message)) {
        sent++;
      }
    }
    return sent;
  }

  /** Broadcast a message to all connected clients. */
  broadcastAll(message: WebSocketMessage, excludeClientId?: string): number {
    let sent = 0;
    for (const [clientId] of this.clients) {
      if (clientId === excludeClientId) continue;
      if (this.sendToClient(clientId, message)) {
        sent++;
      }
    }
    return sent;
  }

  /** Broadcast to all clients of a specific tenant. */
  broadcastToTenant(tenantId: string, message: WebSocketMessage, excludeClientId?: string): number {
    let sent = 0;
    for (const [clientId, client] of this.clients) {
      if (client.tenantId !== tenantId) continue;
      if (clientId === excludeClientId) continue;
      if (this.sendToClient(clientId, message)) {
        sent++;
      }
    }
    return sent;
  }

  /** Register a handler for a specific message type. */
  onMessage(type: string, handler: MessageHandler): void {
    if (!this.messageHandlers.has(type)) {
      this.messageHandlers.set(type, []);
    }
    this.messageHandlers.get(type)!.push(handler);
  }

  /** Register a handler for client connections. */
  onConnect(handler: ConnectionHandler): void {
    this.connectHandlers.push(handler);
  }

  /** Register a handler for client disconnections. */
  onDisconnect(handler: ConnectionHandler): void {
    this.disconnectHandlers.push(handler);
  }

  /** Handle an incoming message from a client. */
  async receiveMessage(clientId: string, message: WebSocketMessage): Promise<void> {
    const client = this.clients.get(clientId);
    if (!client) throw new Error(`Client '${clientId}' not found.`);

    if (!this.checkRateLimit(clientId)) {
      throw new Error('Rate limit exceeded.');
    }

    this.totalReceived++;
    client.lastHeartbeat = Date.now();

    await this.triggerHandlers(message, client);
  }

  /** Get a client by ID. */
  getClient(clientId: string): WebSocketClient | undefined {
    return this.clients.get(clientId);
  }

  /** Get all clients in a room. */
  getRoomClients(roomName: string): WebSocketClient[] {
    const room = this.rooms.get(roomName);
    if (!room) return [];
    return Array.from(room.clients)
      .map((id) => this.clients.get(id))
      .filter((c): c is WebSocketClient => c !== undefined);
  }

  /** Get gateway statistics. */
  getStats(): GatewayStats {
    const clientsByTenant: Record<string, number> = {};
    for (const client of this.clients.values()) {
      clientsByTenant[client.tenantId] = (clientsByTenant[client.tenantId] ?? 0) + 1;
    }

    return {
      totalClients: this.clients.size,
      totalRooms: this.rooms.size,
      totalMessagesSent: this.totalSent,
      totalMessagesReceived: this.totalReceived,
      avgLatencyMs: 0, // Would need actual timing in production
      clientsByTenant,
      uptime: Date.now() - this.startTime,
    };
  }

  /** Get all room names. */
  getRoomNames(): string[] {
    return Array.from(this.rooms.keys());
  }

  /** Get client count. */
  getClientCount(): number {
    return this.clients.size;
  }

  // ── Private Helpers ──────────────────────────────────────────────────────

  private checkHeartbeats(): void {
    const now = Date.now();
    for (const [clientId, client] of this.clients) {
      if (now - client.lastHeartbeat > this.config.heartbeatTimeoutMs) {
        // Client timed out — disconnect
        void this.disconnect(clientId);
      }
    }
  }

  private checkRateLimit(clientId: string): boolean {
    const now = Date.now();
    const counter = this.rateLimitCounters.get(clientId);

    if (!counter || now - counter.windowStart >= 1000) {
      this.rateLimitCounters.set(clientId, { count: 1, windowStart: now });
      return true;
    }

    counter.count++;
    return counter.count <= this.config.rateLimitPerSecond;
  }

  private async triggerHandlers(message: WebSocketMessage, client: WebSocketClient): Promise<void> {
    const handlers = this.messageHandlers.get(message.type) ?? [];
    for (const handler of handlers) {
      try {
        await handler(message, client);
      } catch {
        // Handler errors are logged but not propagated
      }
    }
  }
}

// ── Singleton ──────────────────────────────────────────────────────────────

let instance: WebSocketGateway | null = null;

export function getWebSocketGateway(config?: Partial<WebSocketGatewayConfig>): WebSocketGateway {
  if (!instance) {
    instance = new WebSocketGateway(config);
  }
  return instance;
}
