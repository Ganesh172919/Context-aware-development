"""CodeForge AI — Autonomous AI code generation platform. Single command startup."""

import os
import sys
import time
import signal
import threading
from http.server import HTTPServer
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from config import cfg
from database import init_db, close_db
from session import sessions, meter
from plugins import plugin_manager
from diagnostics import diagnostics
from optimizer import perf
from agent_memory import agent_memory
from safety import containment, resource_monitor
from server import RequestHandler

_server: HTTPServer = None
_shutdown_event = threading.Event()


def _verify_imports():
    errors = []
    modules = [
        "config", "database", "ai_engine", "session", "plugins",
        "templates", "server", "diagnostics", "optimizer", "indexer",
        "context_manager", "agent_memory", "safety", "agent", "validation",
    ]
    for mod in modules:
        try:
            __import__(mod)
        except ImportError as e:
            errors.append(f"  ✗ {mod}: {e}")
    if errors:
        print("FATAL: Broken imports detected:")
        for err in errors:
            print(err)
        sys.exit(1)


def _auto_repair():
    results = diagnostics.run_all(auto_repair=True)
    repairs = [r for r in results if r.get("repaired") or r.get("status") == "repaired"]
    failures = [r for r in results if r.get("status") in ("fail", "error") and r.get("severity") == "critical"]
    if repairs:
        for r in repairs:
            print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"auto_repair","check":"{r["name"]}","action":"{r.get("repair_action","")}"}}', flush=True)
    if failures:
        for f in failures:
            print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"diagnostic_failure","check":"{f["name"]}","msg":"{f["message"]}"}}', flush=True)
    return len(failures) == 0


def _graceful_shutdown(signum=None, frame=None):
    global _server
    print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"shutdown_initiated"}}', flush=True)
    _shutdown_event.set()
    if _server:
        threading.Thread(target=_server.shutdown, daemon=True).start()
    close_db()
    cfg.stop_watcher()
    timeout = cfg.get("server", "graceful_shutdown_timeout", 10)
    _shutdown_event.wait(timeout)
    print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"shutdown_complete"}}', flush=True)


def main():
    global _server
    start = time.time()
    print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"startup_begin"}}', flush=True)

    _verify_imports()

    diag_ok = _auto_repair()
    if not diag_ok:
        print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"startup_warning","msg":"Some diagnostics failed, continuing anyway"}}', flush=True)

    init_db()
    print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"database_ready"}}', flush=True)

    containment.register_subsystem("database")
    containment.register_subsystem("ai_engine")
    containment.register_subsystem("plugins")
    containment.register_subsystem("indexer")
    containment.record_success("database")

    plugin_manager.load_all()
    loaded = plugin_manager.list_plugins()
    print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"plugins_loaded","count":{len(loaded)}}}', flush=True)
    containment.record_success("plugins")

    agent_memory.load_from_db()
    agent_memory.start_maintenance(120.0)
    print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"agent_memory_ready","stats":{__import__("json").dumps(agent_memory.get_stats())}}}', flush=True)

    cfg.start_watcher()
    plugin_manager.start_watcher()
    meter.start_persist_loop()
    perf.start_gc_loop()

    host = cfg.get("server", "host", "127.0.0.1")
    port = cfg.get("server", "port", 8000)

    signal.signal(signal.SIGINT, _graceful_shutdown)
    signal.signal(signal.SIGTERM, _graceful_shutdown)

    class SilentHTTPServer(HTTPServer):
        def handle_error(self, request, client_address):
            exc_type = sys.exc_info()[0]
            if exc_type in (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
                return
            super().handle_error(request, client_address)

    _server = SilentHTTPServer((host, port), RequestHandler)
    elapsed = (time.time() - start) * 1000
    perf.tracker.record("startup", elapsed)

    profile = diagnostics.profile.to_dict()
    print(f'{{"ts":"{time.strftime("%Y-%m-%dT%H:%M:%S")}","event":"server_ready","host":"{host}","port":{port},"startup_ms":{elapsed:.0f}}}', flush=True)
    print(f"\n  ⚡ CodeForge AI running at http://{host}:{port}", flush=True)
    print(f"  📖 API docs at http://{host}:{port}/docs", flush=True)
    print(f"  💚 Health at http://{host}:{port}/health", flush=True)
    print(f"  🔬 Diagnostics at http://{host}:{port}/api/v1/diagnostics", flush=True)
    print(f"  🤖 Agent API at http://{host}:{port}/api/v1/agent/state", flush=True)
    print(f"  📊 Performance at http://{host}:{port}/api/v1/performance", flush=True)
    print(f"  🛡️  Safety at http://{host}:{port}/api/v1/safety", flush=True)
    print(f"  🧩 {len(loaded)} plugin(s) loaded", flush=True)
    print(f"  💻 {profile['os']} {profile['arch']} | {profile['cpu_count']} cores | {profile['memory_mb']}MB RAM", flush=True)
    print(f"  ⏱️  Started in {elapsed:.0f}ms\n", flush=True)

    try:
        _server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        _graceful_shutdown()


if __name__ == "__main__":
    main()
