---
doc_id: DOC-DAEMON-PROTOCOL
owner: ContextOS Maintainers
audience:
  - engineer
  - maintainer
status: active
last_verified: 2026-03-20
review_cycle_days: 30
source_of_truth: hybrid
depends_on:
  - docs/CLI_REFERENCE.md
  - context-ide/vscode/README.md
---

# ContextOS Daemon Protocol

The ContextOS daemon is an experimental local service used primarily by opt-in IDE workflows. It keeps retrieval state warm and exposes a JSON-RPC 2.0 interface over local transports.

The daemon is intentionally not part of the stable v1 contract. Use the CLI for release-grade workflows and treat the daemon as a local performance helper for editor integrations.

## Lifecycle

CLI entrypoints:

```powershell
cad daemon start [--port <number>] [--project <path>] [--no-auth]
cad daemon status [--json]
cad daemon stop [--json]
```

Behavior:

- default bind: `127.0.0.1:7483`
- default mode: foreground process
- project root: resolved from the current repository unless `--project` is provided
- status output: human-readable by default, JSON with `--json`
- stop command: sends `SIGTERM` when possible and cleans stale runtime files

## Transports

The daemon exposes three local endpoints:

- WebSocket JSON-RPC on `ws://127.0.0.1:<port>`
- newline-delimited JSON-RPC over a project-derived local IPC endpoint
- HTTP health probe on `http://127.0.0.1:<port>/health`

IPC addressing is platform-specific:

- Windows: named pipe derived from the project root
- Unix-like systems: a socket path under the OS temp directory

## Runtime files

The daemon persists local state under `.cad/daemon/`:

| File                      | Purpose                                                     |
| ------------------------- | ----------------------------------------------------------- |
| `.cad/daemon/daemon.pid`  | PID of the running daemon process                           |
| `.cad/daemon/daemon.json` | runtime metadata: `port`, `pid`, `projectRoot`, `startedAt` |
| `.cad/daemon/token`       | generated local token when auth is enabled                  |

## Authentication and safety

When started without `--no-auth`, the daemon generates a local token file at `.cad/daemon/token`.

Current implementation note:

- the token is materialized for local client coordination
- the daemon binds only to loopback by default
- request rejection based on the token is not yet enforced in the current server implementation

Do not expose the daemon beyond the local machine or treat it as a hardened remote API.

## JSON-RPC envelope

Request:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "daemon.ping",
  "params": {}
}
```

Response:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": {
    "version": "0.5.0"
  }
}
```

Notification:

```json
{
  "jsonrpc": "2.0",
  "method": "stores.changed",
  "params": {
    "changed_roots": ["CTX-001"],
    "action": "updated",
    "timestamp": "2026-03-20T12:00:00.000Z"
  }
}
```

## Methods

### `daemon.ping`

Returns daemon metadata and advertised feature names.

Example result:

```json
{
  "version": "0.5.0",
  "projectRoot": "C:/repo",
  "features": [
    "context.package",
    "context.semsearch",
    "graph.get",
    "graph.stats",
    "graph.neighbors",
    "agent.local.run",
    "runs.list",
    "runs.get",
    "runs.diff",
    "runs.apply"
  ],
  "uptime_ms": 12345
}
```

### `context.package`

Builds a budgeted context package for a task, similar to `cad ctx package`.

Parameters:

```json
{
  "task": "trace the release verification flow",
  "maxUnits": 10,
  "diagnostics": false,
  "explain": false
}
```

Returns a `ContextPackage` payload.

### `context.search` and `context.semsearch`

Compatibility aliases that currently delegate to package-building retrieval rather than returning a low-level match list.

Parameters:

```json
{
  "query": "release verification",
  "topK": 10
}
```

Returns the same package-style retrieval result used by the daemon's current context lookup path.

### `context.getGraph` and `graph.get`

Aliases for returning the full cognition graph snapshot.

Parameters: none required.

### `graph.stats`

Returns graph metrics without the full graph payload.

### `graph.neighbors`

Returns a node, the requested traversal depth, and neighboring graph nodes.

Parameters:

```json
{
  "nodeId": "CTX-001",
  "depth": 2
}
```

Example result:

```json
{
  "nodeId": "CTX-001",
  "depth": 2,
  "node": {
    "id": "CTX-001"
  },
  "neighbors": []
}
```

### `agent.run` and `agent.local.run`

Aliases for starting a local agent run through the daemon.

Parameters:

```json
{
  "requirement": "Add a smoke test for package install",
  "mode": "staged",
  "validate": true,
  "useAdvancedAgent": false,
  "provider": "gemini",
  "model": "gemini-2.5-flash"
}
```

Immediate response:

```json
{
  "status": "started",
  "requirement": "Add a smoke test for package install"
}
```

The run id arrives later in the `agent.completed` notification payload.

### `runs.list`

Lists recent local-agent runs.

Parameters:

```json
{
  "limit": 25
}
```

Result shape:

```json
{
  "runs": []
}
```

### `runs.get`

Returns the stored run summary for a specific run id.

Parameters:

```json
{
  "run_id": "00000000-0000-4000-8000-000000000000"
}
```

### `runs.diff`

Returns `patch.diff` for a stored run.

Parameters:

```json
{
  "run_id": "00000000-0000-4000-8000-000000000000"
}
```

Result shape:

```json
{
  "run_id": "00000000-0000-4000-8000-000000000000",
  "patch_diff": "diff --git ..."
}
```

### `runs.apply`

Placeholder compatibility method. The current daemon implementation does not apply patches directly.

Parameters:

```json
{
  "run_id": "00000000-0000-4000-8000-000000000000"
}
```

Current result:

```json
{
  "ok": false,
  "run_id": "00000000-0000-4000-8000-000000000000",
  "error": "Use CLI `cad agent local apply` for safety"
}
```

## Notifications

Notifications have no `id` and do not expect a reply.

### `agent.progress`

Emitted during local-agent execution.

Example:

```json
{
  "phase": "validation",
  "pct": 80,
  "message": "npm test"
}
```

### `agent.completed`

Emitted when the local agent finishes. The payload is the full `CadAgent.run(...)` result and includes `ok`, `runId`, optional `artifactsDir`, and `summary`.

Example:

```json
{
  "ok": true,
  "runId": "00000000-0000-4000-8000-000000000000",
  "artifactsDir": "C:/repo/.cad/runs/00000000-0000-4000-8000-000000000000",
  "summary": {
    "status": "completed"
  }
}
```

### `agent.error`

Emitted when daemon-side agent execution fails before completion.

```json
{
  "error": "LLM call failed"
}
```

### `stores.changed`

Emitted by the context-store watcher when a root changes.

```json
{
  "changed_roots": ["CTX-001"],
  "action": "updated",
  "timestamp": "2026-03-20T12:00:00.000Z"
}
```

## HTTP health endpoint

`GET /health` returns local process status:

```json
{
  "status": "ok",
  "version": "0.5.0",
  "projectRoot": "C:/repo",
  "uptime_ms": 12345
}
```

## Error codes

| Code   | Meaning          |
| ------ | ---------------- |
| -32700 | Parse error      |
| -32600 | Invalid request  |
| -32601 | Method not found |
| -32602 | Invalid params   |
| -32603 | Internal error   |
