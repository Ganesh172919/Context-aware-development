/**
 * Agent Stream — SSE streaming for real-time agent output.
 * @module agent/streaming/agentStream
 */

import { createLogger } from '../../core/logging/logger.js';

const log = createLogger('agent-stream');

export type AgentStreamEventType =
  | 'agent:start' | 'agent:plan' | 'agent:tool_call' | 'agent:tool_result'
  | 'agent:progress' | 'agent:code' | 'agent:evaluation'
  | 'agent:complete' | 'agent:error';

export interface AgentStreamChunk {
  event: AgentStreamEventType;
  data: unknown;
  timestamp: number;
  sequenceId: number;
}

export interface StreamConfig {
  heartbeatIntervalMs?: number;
  maxDurationMs?: number;
  bufferSize?: number;
}

export type StreamListener = (chunk: AgentStreamChunk) => void;

export class AgentStream {
  private listeners = new Set<StreamListener>();
  private buffer: AgentStreamChunk[] = [];
  private sequenceCounter = 0;
  private config: Required<StreamConfig>;
  private startedAt: number | null = null;
  private heartbeatId: ReturnType<typeof setInterval> | null = null;
  private totalChunks = 0;
  private closed = false;

  constructor(config?: StreamConfig) {
    this.config = { heartbeatIntervalMs: 15_000, maxDurationMs: 300_000, bufferSize: 100, ...config };
  }

  subscribe(listener: StreamListener): () => void {
    this.listeners.add(listener);
    for (const chunk of this.buffer) listener(chunk);
    return () => { this.listeners.delete(listener); };
  }

  start(): void {
    if (this.startedAt) return;
    this.startedAt = Date.now();
    this.closed = false;
    this.heartbeatId = setInterval(() => {
      if (this.closed) return;
      if (this.startedAt && Date.now() - this.startedAt > this.config.maxDurationMs) {
        this.emit('agent:error', { message: 'Stream max duration exceeded' });
        this.close();
        return;
      }
      this.broadcast({ event: 'agent:progress', data: { type: 'heartbeat' }, timestamp: Date.now(), sequenceId: -1 });
    }, this.config.heartbeatIntervalMs);
    this.emit('agent:start', { startedAt: this.startedAt });
  }

  emit(event: AgentStreamEventType, data: unknown): void {
    if (this.closed) return;
    const chunk: AgentStreamChunk = { event, data, timestamp: Date.now(), sequenceId: this.sequenceCounter++ };
    this.totalChunks++;
    if (this.buffer.length >= this.config.bufferSize) this.buffer.shift();
    this.buffer.push(chunk);
    this.broadcast(chunk);
  }

  emitPlan(plan: { subTasks: Array<{ id: string; description: string }>; totalSteps: number }): void { this.emit('agent:plan', plan); }
  emitToolCall(tool: string, args: Record<string, unknown>): void { this.emit('agent:tool_call', { tool, args }); }
  emitToolResult(tool: string, success: boolean, output: string, durationMs: number): void { this.emit('agent:tool_result', { tool, success, output: output.slice(0, 500), durationMs }); }
  emitCode(code: string, file?: string, language?: string): void { this.emit('agent:code', { code, file, language }); }
  emitProgress(message: string, percentage?: number, phase?: string): void { this.emit('agent:progress', { message, percentage, phase }); }
  emitEvaluation(score: number, passes: boolean, issues: number): void { this.emit('agent:evaluation', { score, passes, issues }); }

  complete(result: { success: boolean; filesModified: string[]; durationMs: number; tokensUsed: number }): void {
    this.emit('agent:complete', result);
    this.close();
  }

  error(message: string, details?: unknown): void {
    this.emit('agent:error', { message, details });
    this.close();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.heartbeatId) { clearInterval(this.heartbeatId); this.heartbeatId = null; }
    log.debug('Agent stream closed', { totalChunks: this.totalChunks });
  }

  static formatSSE(chunk: AgentStreamChunk): string {
    return `event: ${chunk.event}\ndata: ${JSON.stringify(chunk.data)}\nid: ${chunk.sequenceId}\n\n`;
  }

  isOpen(): boolean { return !this.closed; }

  getStats(): { totalChunks: number; listeners: number; bufferSize: number; durationMs: number; closed: boolean } {
    return { totalChunks: this.totalChunks, listeners: this.listeners.size, bufferSize: this.buffer.length, durationMs: this.startedAt ? Date.now() - this.startedAt : 0, closed: this.closed };
  }

  private broadcast(chunk: AgentStreamChunk): void {
    for (const listener of this.listeners) {
      try { listener(chunk); } catch { /* ignore listener errors */ }
    }
  }
}

export class StreamManager {
  private streams = new Map<string, AgentStream>();

  create(runId: string, config?: StreamConfig): AgentStream {
    const existing = this.streams.get(runId);
    if (existing?.isOpen()) existing.close();
    const stream = new AgentStream(config);
    this.streams.set(runId, stream);
    return stream;
  }

  get(runId: string): AgentStream | undefined { return this.streams.get(runId); }
  remove(runId: string): void { this.streams.get(runId)?.close(); this.streams.delete(runId); }
  getActiveCount(): number { let c = 0; for (const s of this.streams.values()) if (s.isOpen()) c++; return c; }
  closeAll(): void { for (const s of this.streams.values()) s.close(); this.streams.clear(); }
}

let _mgr: StreamManager | null = null;
export function getStreamManager(): StreamManager { if (!_mgr) _mgr = new StreamManager(); return _mgr; }
