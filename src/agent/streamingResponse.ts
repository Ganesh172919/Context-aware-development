/**
 * Streaming Response System for Local Agent
 *
 * Provides real-time streaming of agent responses for better UX.
 *
 * Features:
 * - Server-sent events (SSE) for web clients
 * - Real-time token streaming
 * - Progress indicators for long-running tasks
 * - Cancellation support
 * - Multi-turn conversation management
 *
 * Usage:
 * ```typescript
 * const stream = new AgentResponseStream();
 * stream.on('token', (token) => process.stdout.write(token));
 * stream.on('complete', (result) => console.log('\n', result));
 * await agent.runTask(task, { stream });
 * ```
 */

import { EventEmitter } from 'node:events';

export interface StreamChunk {
  type: 'token' | 'thought' | 'action' | 'result' | 'error' | 'progress' | 'complete';
  content: string;
  metadata?: Record<string, any>;
  timestamp: number;
}

export interface StreamOptions {
  enableThoughts?: boolean; // Stream internal reasoning
  enableActions?: boolean; // Stream action descriptions
  bufferSize?: number; // Number of chunks to buffer
  flushInterval?: number; // ms between flushes
}

export interface ConversationTurn {
  id: string;
  role: 'user' | 'agent' | 'system';
  content: string;
  timestamp: number;
  metadata?: Record<string, any>;
}

export class AgentResponseStream extends EventEmitter {
  private buffer: StreamChunk[] = [];
  private readonly options: Required<StreamOptions>;
  private flushTimer: NodeJS.Timeout | null = null;
  private isCancelled = false;
  private totalTokens = 0;
  private conversationHistory: ConversationTurn[] = [];

  constructor(options: StreamOptions = {}) {
    super();
    this.options = {
      enableThoughts: options.enableThoughts ?? true,
      enableActions: options.enableActions ?? true,
      bufferSize: options.bufferSize ?? 10,
      flushInterval: options.flushInterval ?? 50
    };

    this.setupFlushTimer();
  }

  /**
   * Push a token to the stream
   */
  pushToken(token: string, metadata?: Record<string, any>): void {
    if (this.isCancelled) return;

    const chunk: StreamChunk = {
      type: 'token',
      content: token,
      metadata,
      timestamp: Date.now()
    };

    this.buffer.push(chunk);
    this.totalTokens++;

    if (this.buffer.length >= this.options.bufferSize) {
      this.flush();
    }

    this.emit('token', token, metadata);
  }

  /**
   * Push a thought (internal reasoning) to the stream
   */
  pushThought(thought: string, metadata?: Record<string, any>): void {
    if (this.isCancelled || !this.options.enableThoughts) return;

    const chunk: StreamChunk = {
      type: 'thought',
      content: thought,
      metadata,
      timestamp: Date.now()
    };

    this.buffer.push(chunk);
    this.emit('thought', thought, metadata);
  }

  /**
   * Push an action description to the stream
   */
  pushAction(action: string, metadata?: Record<string, any>): void {
    if (this.isCancelled || !this.options.enableActions) return;

    const chunk: StreamChunk = {
      type: 'action',
      content: action,
      metadata,
      timestamp: Date.now()
    };

    this.buffer.push(chunk);
    this.emit('action', action, metadata);
  }

  /**
   * Push progress update
   */
  pushProgress(progress: number, message?: string, metadata?: Record<string, any>): void {
    if (this.isCancelled) return;

    const chunk: StreamChunk = {
      type: 'progress',
      content: message || '',
      metadata: { ...metadata, progress },
      timestamp: Date.now()
    };

    this.buffer.push(chunk);
    this.emit('progress', progress, message, metadata);
  }

  /**
   * Push error
   */
  pushError(error: string | Error, metadata?: Record<string, any>): void {
    const errorMessage = error instanceof Error ? error.message : error;

    const chunk: StreamChunk = {
      type: 'error',
      content: errorMessage,
      metadata,
      timestamp: Date.now()
    };

    this.buffer.push(chunk);
    this.emit('error', errorMessage, metadata);
  }

  /**
   * Mark stream as complete
   */
  complete(result?: string, metadata?: Record<string, any>): void {
    if (this.isCancelled) return;

    const chunk: StreamChunk = {
      type: 'complete',
      content: result || '',
      metadata: { ...metadata, totalTokens: this.totalTokens },
      timestamp: Date.now()
    };

    this.buffer.push(chunk);
    this.flush();
    this.cleanup();
    this.emit('complete', result, metadata);
  }

  /**
   * Cancel the stream
   */
  cancel(): void {
    this.isCancelled = true;
    this.cleanup();
    this.emit('cancelled');
  }

  /**
   * Get all buffered chunks
   */
  getBufferedChunks(): StreamChunk[] {
    return [...this.buffer];
  }

  /**
   * Clear buffer
   */
  clearBuffer(): void {
    this.buffer = [];
  }

  /**
   * Flush buffered chunks
   */
  private flush(): void {
    if (this.buffer.length === 0) return;

    const chunks = [...this.buffer];
    this.buffer = [];
    this.emit('flush', chunks);
  }

  /**
   * Setup automatic flush timer
   */
  private setupFlushTimer(): void {
    this.flushTimer = setInterval(() => {
      this.flush();
    }, this.options.flushInterval);
  }

  /**
   * Cleanup resources
   */
  private cleanup(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  /**
   * Add a turn to conversation history
   */
  addConversationTurn(turn: Omit<ConversationTurn, 'timestamp'>): void {
    const fullTurn: ConversationTurn = {
      ...turn,
      timestamp: Date.now()
    };

    this.conversationHistory.push(fullTurn);
    this.emit('conversation:turn', fullTurn);
  }

  /**
   * Get conversation history
   */
  getConversationHistory(): ConversationTurn[] {
    return [...this.conversationHistory];
  }

  /**
   * Clear conversation history
   */
  clearConversationHistory(): void {
    this.conversationHistory = [];
    this.emit('conversation:cleared');
  }

  /**
   * Get conversation context for next turn
   */
  getConversationContext(maxTurns: number = 10): string {
    const recentTurns = this.conversationHistory.slice(-maxTurns);
    return recentTurns
      .map((turn) => {
        const role = turn.role.toUpperCase();
        return `[${role}]: ${turn.content}`;
      })
      .join('\n\n');
  }

  /**
   * Get statistics
   */
  getStats(): {
    totalTokens: number;
    conversationTurns: number;
    bufferSize: number;
    isCancelled: boolean;
  } {
    return {
      totalTokens: this.totalTokens,
      conversationTurns: this.conversationHistory.length,
      bufferSize: this.buffer.length,
      isCancelled: this.isCancelled
    };
  }
}

/**
 * Server-Sent Events (SSE) formatter for web clients
 */
export class SSEFormatter {
  /**
   * Format a stream chunk as SSE message
   */
  static formatChunk(chunk: StreamChunk): string {
    const data = JSON.stringify(chunk);
    return `event: ${chunk.type}\ndata: ${data}\n\n`;
  }

  /**
   * Format a heartbeat message
   */
  static formatHeartbeat(): string {
    return ': heartbeat\n\n';
  }

  /**
   * Create SSE stream from AgentResponseStream
   */
  static createSSEStream(agentStream: AgentResponseStream): NodeJS.ReadableStream {
    const { Readable } = require('node:stream');

    const readable = new Readable({
      read() {
        // Backpressure handled automatically
      }
    });

    // Forward all chunk types to SSE
    agentStream.on('flush', (chunks: StreamChunk[]) => {
      for (const chunk of chunks) {
        readable.push(this.formatChunk(chunk));
      }
    });

    agentStream.on('complete', () => {
      readable.push(null); // End stream
    });

    agentStream.on('error', (error: string) => {
      readable.destroy(new Error(error));
    });

    agentStream.on('cancelled', () => {
      readable.push(null); // End stream
    });

    // Send heartbeat every 15 seconds to keep connection alive
    const heartbeatInterval = setInterval(() => {
      readable.push(this.formatHeartbeat());
    }, 15000);

    readable.on('close', () => {
      clearInterval(heartbeatInterval);
    });

    return readable;
  }
}

/**
 * Multi-turn conversation manager
 */
export class ConversationManager {
  private streams: Map<string, AgentResponseStream> = new Map();
  private maxConcurrentConversations: number;

  constructor(maxConcurrentConversations: number = 10) {
    this.maxConcurrentConversations = maxConcurrentConversations;
  }

  /**
   * Create or get a conversation stream
   */
  getOrCreateStream(conversationId: string, options?: StreamOptions): AgentResponseStream {
    let stream = this.streams.get(conversationId);

    if (!stream) {
      // Enforce limit
      if (this.streams.size >= this.maxConcurrentConversations) {
        // Remove oldest conversation
        const oldestId = this.streams.keys().next().value;
        this.destroyStream(oldestId);
      }

      stream = new AgentResponseStream(options);
      this.streams.set(conversationId, stream);
    }

    return stream;
  }

  /**
   * Destroy a conversation stream
   */
  destroyStream(conversationId: string): void {
    const stream = this.streams.get(conversationId);
    if (stream) {
      stream.cancel();
      this.streams.delete(conversationId);
    }
  }

  /**
   * Get active conversation count
   */
  getActiveCount(): number {
    return this.streams.size;
  }

  /**
   * Cleanup all streams
   */
  cleanup(): void {
    for (const stream of this.streams.values()) {
      stream.cancel();
    }
    this.streams.clear();
  }
}
