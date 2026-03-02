# ContextOS Daemon Protocol v1

## Overview

The ContextOS daemon is a long-running local process that maintains warm caches
(context store snapshots, cognition graph, embedding indexes) and exposes a
**JSON-RPC 2.0** interface over **WebSocket** for low-latency IDE integration.

## Transport

- **Protocol:** WebSocket
- **Default bind:** `127.0.0.1:7483`
- **Message format:** JSON-RPC 2.0 (text frames)

## Authentication

- **Default:** local token file `.cad/daemon/token` (random 64-char hex)
- **Dev/test:** `--no-auth` flag disables token verification
- Token must be sent as `Authorization: Bearer <token>` header during the
  WebSocket upgrade, or as the first `auth` message after connection.

## Runtime Files

| File                      | Purpose                                 |
| ------------------------- | --------------------------------------- |
| `.cad/daemon/daemon.pid`  | PID of the running daemon process       |
| `.cad/daemon/daemon.json` | `{ port, pid, projectRoot, startedAt }` |
| `.cad/daemon/token`       | Auth token (hex string)                 |

## Methods

### `daemon.ping`

Returns daemon metadata. No parameters.

**Response:**

```json
{
  "version": "0.5.0",
  "projectRoot": "/path/to/project",
  "features": ["context.package", "context.semsearch", "graph.get", "agent.local.run"],
  "uptime_ms": 12345
}
```

### `context.package`

Build a context package for a task. Equivalent to `cad ctx package`.

**Parameters:**

```json
{
  "task": "implement user login",
  "format": "summary",
  "maxUnits": 10,
  "explain": false,
  "diagnostics": false
}
```

**Response:** A `ContextPackage` object with `units`, `goals`, `metadata`.

### `context.semsearch`

Semantic search over context units.

**Parameters:**

```json
{
  "query": "authentication flow",
  "topK": 10
}
```

**Response:** Array of ranked results with scores.

### `graph.get`

Return the full cognition graph snapshot.

**Parameters:** (optional)

```json
{
  "includeRuntime": false
}
```

**Response:** `CognitionGraph` object (`nodes`, `edges`, `version`, `generated_at`).

### `graph.stats`

Return graph metrics without the full graph payload.

**Response:** `CognitionGraphMetrics` object.

### `graph.neighbors`

Return neighbors of a node up to a given depth.

**Parameters:**

```json
{
  "nodeId": "CTX-001",
  "depth": 2
}
```

**Response:** `GraphNeighborsResult` object.

### `agent.local.run`

Start a local agent run. Returns immediately with a `run_id`; progress is
streamed via notifications.

**Parameters:**

```json
{
  "requirement": "Add input validation to the login form",
  "mode": "staged",
  "validate": true,
  "provider": "gemini",
  "model": "gemini-2.5-flash"
}
```

**Response:**

```json
{
  "run_id": "abc123",
  "status": "started"
}
```

### `runs.list`

List recent local agent runs.

**Parameters:**

```json
{
  "limit": 25
}
```

### `runs.get`

Get details for a specific run.

**Parameters:**

```json
{
  "run_id": "abc123"
}
```

### `runs.diff`

Get the patch diff for a run.

**Parameters:**

```json
{
  "run_id": "abc123"
}
```

### `runs.apply`

Apply a run's patch to the project root.

**Parameters:**

```json
{
  "run_id": "abc123",
  "validate": true
}
```

## Notifications (server → client)

Notifications have no `id` field and do not expect a response.

### `agent.progress`

```json
{
  "run_id": "abc123",
  "phase": "planning",
  "pct": 25,
  "message": "Analyzing requirements"
}
```

### `agent.completed`

```json
{
  "run_id": "abc123",
  "ok": true,
  "summary": { ... }
}
```

### `agent.error`

```json
{
  "run_id": "abc123",
  "error": "LLM provider returned 429"
}
```

### `stores.changed`

Emitted when watched store files change.

```json
{
  "changed_roots": ["Context", "Iterations"],
  "snapshot_key": "sha256:abc..."
}
```

## Error Codes

| Code   | Meaning          |
| ------ | ---------------- |
| -32700 | Parse error      |
| -32600 | Invalid request  |
| -32601 | Method not found |
| -32602 | Invalid params   |
| -32603 | Internal error   |
| -32000 | Auth required    |
| -32001 | Auth failed      |

## CLI Commands

```bash
cad daemon start [--port <n>] [--no-auth]   # Start daemon (foreground or detached)
cad daemon status                            # Show daemon status
cad daemon stop                              # Stop running daemon
```
