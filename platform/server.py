"""HTTP request handler with all REST API routes and UI page routing."""

import sys
import json
import time
import gzip
import uuid
import traceback
from http.server import BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
from typing import Any

from config import cfg
from ai_engine import engine
from session import sessions, rate_limiter, meter
from plugins import plugin_manager, registry
import database as db
import templates as tpl
from diagnostics import diagnostics
from optimizer import perf
from indexer import indexer
from context_manager import context_window
from agent_memory import agent_memory
from safety import guard, resource_monitor, containment, loop_detector, state_rollback
from agent import agent
from validation import validator

_FEATURE_MAP = {
    "/api/v1/generate": "code_generation",
    "/api/v1/scaffold": "project_scaffold",
    "/api/v1/multifile": "multi_file",
    "/api/v1/review": "code_review",
    "/api/v1/refactor": "refactoring",
    "/api/v1/explain": "explain_code",
    "/api/v1/convert": "convert_language",
    "/api/v1/fix": "fix_code",
    "/api/v1/api-from-schema": "api_from_schema",
    "/api/v1/nl-to-sql": "nl_to_sql",
    "/api/v1/regex": "regex_builder",
    "/api/v1/diff-summary": "git_diff_summary",
    "/api/v1/doc-gen": "doc_generator",
    "/api/v1/profile": "performance_profiler",
    "/api/v1/shell": "shell_command",
    "/api/v1/strip": "boilerplate_stripper",
    "/api/v1/deps": "dependency_analyzer",
    "/api/v1/learn": "learning_mode",
}

_UI_MAP = {
    "/": ("home", None),
    "/ui/generate": ("generate", tpl.generate_page),
    "/ui/scaffold": ("scaffold", tpl.scaffold_page),
    "/ui/multifile": ("multifile", tpl.multifile_page),
    "/ui/review": ("review", tpl.review_page),
    "/ui/refactor": ("refactor", tpl.refactor_page),
    "/ui/explain": ("explain", tpl.explain_page),
    "/ui/convert": ("convert", tpl.convert_page),
    "/ui/fix": ("fix", tpl.fix_page),
    "/ui/api-from-schema": ("apischema", tpl.api_schema_page),
    "/ui/sql": ("sql", tpl.sql_page),
    "/ui/regex": ("regex", tpl.regex_page),
    "/ui/shell": ("shell", tpl.shell_page),
    "/ui/docs": ("docs", tpl.docs_page),
    "/ui/profile": ("profile", tpl.profile_page),
    "/ui/deps": ("deps", tpl.deps_page),
    "/ui/diff": ("diff", tpl.diff_page),
    "/ui/strip": ("strip", tpl.strip_page),
    "/ui/learn": ("learn", tpl.learn_page),
}


def _request_id() -> str:
    return uuid.uuid4().hex[:12]


class RequestHandler(BaseHTTPRequestHandler):
    server_version = "ContextOSLabs/0.1"

    def log_message(self, fmt, *args):
        rid = getattr(self, "_rid", "")
        ts = time.strftime("%Y-%m-%dT%H:%M:%S")
        method = args[0] if args else ""
        status = args[1] if len(args) > 1 else ""
        msg = json.dumps({"ts": ts, "rid": rid, "method": str(method), "status": str(status), "client": self.client_address[0]})
        print(msg, flush=True)

    def _send_json(self, data: Any, status: int = 200):
        body = json.dumps(data, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self._cors_headers()
        if cfg.get("server", "response_compression", True) and len(body) > 1024:
            accept = self.headers.get("Accept-Encoding", "")
            if "gzip" in accept:
                body = gzip.compress(body)
                self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(body)))
        try:
            self.end_headers()
            self.wfile.write(body)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            pass

    def _send_html(self, html: str, status: int = 200):
        body = html.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self._cors_headers()
        if cfg.get("server", "response_compression", True) and len(body) > 1024:
            accept = self.headers.get("Accept-Encoding", "")
            if "gzip" in accept:
                body = gzip.compress(body)
                self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(body)))
        try:
            self.end_headers()
            self.wfile.write(body)
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            pass

    def _send_error(self, status: int, code: str, message: str):
        self._send_json({"error": {"code": code, "message": message, "status": status}}, status)

    def _cors_headers(self):
        origin = self.headers.get("Origin", "")
        allowed = cfg.get("server", "cors_origins", [])
        if origin in allowed or "*" in allowed:
            self.send_header("Access-Control-Allow-Origin", origin or "*")
        else:
            self.send_header("Access-Control-Allow-Origin", "http://127.0.0.1:8000")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, X-Session-ID")

    def _read_body(self) -> dict:
        length = int(self.headers.get("Content-Length", 0))
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, UnicodeDecodeError):
            return {}

    def _get_session_id(self) -> str:
        sid = self.headers.get("X-Session-ID", "")
        if not sid:
            cookies = self.headers.get("Cookie", "")
            for part in cookies.split(";"):
                part = part.strip()
                if part.startswith("session_id="):
                    sid = part.split("=", 1)[1]
                    break
        if not sid:
            sid = str(uuid.uuid4())
        sessions.get_or_create(sid)
        return sid

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        self._rid = _request_id()
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        try:
            if path == "/health":
                self._handle_health()
            elif path == "/docs":
                self._send_html(tpl.openapi_docs())
            elif path == "/openapi.json":
                self._handle_openapi_json()
            elif path in _UI_MAP:
                self._handle_ui_page(path)
            elif path == "/ui/history":
                self._handle_history_page()
            elif path == "/ui/snippets":
                self._handle_snippets_page()
            elif path == "/ui/plugins":
                self._handle_plugins_page()
            elif path == "/ui/settings":
                self._handle_settings_page()
            elif path == "/ui/metrics":
                self._handle_metrics_page()
            elif path == "/api/v1/export":
                self._send_json(db.export_all_data())
            elif path == "/api/v1/metrics":
                self._send_json({"usage": meter.get_global_usage(), "db": db.get_metrics_summary()})
            elif path == "/api/v1/plugins":
                self._send_json({"plugins": plugin_manager.list_plugins(), "registry": registry.summary()})
            elif path == "/api/v1/snippets":
                qs = parse_qs(parsed.query)
                self._send_json(db.search_snippets(
                    query=qs.get("q", [""])[0], language=qs.get("lang", [""])[0],
                    feature=qs.get("feature", [""])[0],
                    limit=int(qs.get("limit", ["50"])[0]), offset=int(qs.get("offset", ["0"])[0])))
            elif path == "/api/v1/preferences":
                sid = self._get_session_id()
                self._send_json(sessions.get_preferences(sid))
            elif path == "/api/v1/memory":
                cat = parse_qs(parsed.query).get("category", [""])[0]
                self._send_json(db.get_memories(cat))
            elif path == "/api/v1/diagnostics":
                self._send_json(diagnostics.run_all())
            elif path == "/api/v1/system-info":
                self._send_json(diagnostics.get_system_info())
            elif path == "/api/v1/performance":
                self._send_json(perf.get_report())
            elif path == "/api/v1/index/structure":
                self._send_json(indexer.get_project_structure())
            elif path == "/api/v1/index/search":
                qs = parse_qs(parsed.query)
                q = qs.get("q", [""])[0]
                lang = qs.get("lang", [""])[0]
                self._send_json(indexer.search(q, lang))
            elif path == "/api/v1/index/symbols":
                qs = parse_qs(parsed.query)
                name = qs.get("name", [""])[0]
                kind = qs.get("kind", [""])[0]
                self._send_json(indexer.search_symbols(name, kind))
            elif path.startswith("/api/v1/index/file/"):
                file_path = path.replace("/api/v1/index/file/", "")
                info = indexer.get_file_info(file_path)
                if info:
                    self._send_json(info)
                else:
                    self._send_error(404, "NOT_FOUND", f"File not indexed: {file_path}")
            elif path.startswith("/api/v1/index/deps/"):
                file_path = path.replace("/api/v1/index/deps/", "")
                self._send_json(indexer.get_dependencies(file_path))
            elif path == "/api/v1/context":
                self._send_json(context_window.token_usage)
            elif path == "/api/v1/context/entries":
                self._send_json(context_window.list_entries())
            elif path == "/api/v1/agent/state":
                self._send_json(agent.get_execution_state())
            elif path == "/api/v1/agent/tasks":
                qs = parse_qs(parsed.query)
                status = qs.get("status", [""])[0]
                self._send_json(agent.list_tasks(status))
            elif path.startswith("/api/v1/agent/task/"):
                task_id = path.replace("/api/v1/agent/task/", "")
                result = agent.get_task(task_id)
                if result:
                    self._send_json(result)
                else:
                    self._send_error(404, "NOT_FOUND", f"Task not found: {task_id}")
            elif path == "/api/v1/agent-memory":
                self._send_json(agent_memory.get_stats())
            elif path == "/api/v1/agent-memory/search":
                qs = parse_qs(parsed.query)
                q = qs.get("q", [""])[0]
                cat = qs.get("category", [""])[0]
                self._send_json(agent_memory.search(q, cat))
            elif path == "/api/v1/agent-memory/summary":
                self._send_json(agent_memory.get_context_summary())
            elif path == "/api/v1/safety":
                self._send_json({
                    "resources": resource_monitor.check_all(),
                    "containment": containment.get_status(),
                    "loops": loop_detector.get_stats(),
                    "snapshots": state_rollback.list_snapshots(),
                })
            elif path == "/api/v1/safety/resources":
                self._send_json(resource_monitor.check_all())
            elif path == "/api/v1/safety/violations":
                self._send_json(resource_monitor.get_violations())
            elif path == "/api/v1/validation/stats":
                self._send_json(validator.get_stats())
            else:
                self._send_error(404, "NOT_FOUND", f"Path not found: {path}")
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            pass
        except Exception as e:
            try:
                self._send_error(500, "INTERNAL_ERROR", str(e))
            except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
                pass

    def do_POST(self):
        self._rid = _request_id()
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        try:
            if path in _FEATURE_MAP:
                self._handle_feature(path)
            elif path == "/api/v1/preferences":
                self._handle_save_preferences()
            elif path == "/api/v1/snippets":
                self._handle_save_snippet()
            elif path == "/api/v1/memory":
                self._handle_save_memory()
            elif path.startswith("/api/v1/plugins/"):
                self._handle_plugin_action(path)
            elif path == "/api/v1/agent/create-task":
                self._handle_create_task()
            elif path == "/api/v1/agent/execute":
                self._handle_execute_task()
            elif path == "/api/v1/agent/reason":
                self._handle_agent_reason()
            elif path.startswith("/api/v1/agent/cancel/"):
                task_id = path.replace("/api/v1/agent/cancel/", "")
                self._send_json({"cancelled": agent.cancel_task(task_id)})
            elif path == "/api/v1/index":
                self._handle_index_codebase()
            elif path == "/api/v1/context":
                self._handle_add_context()
            elif path == "/api/v1/agent-memory":
                self._handle_store_memory()
            elif path == "/api/v1/agent-memory/promote":
                body = self._read_body()
                key = body.get("key", "")
                self._send_json({"promoted": agent_memory.promote_to_long_term(key)})
            elif path == "/api/v1/validate":
                self._handle_validate()
            elif path == "/api/v1/safety/reset":
                body = self._read_body()
                name = body.get("subsystem", "")
                containment.reset_subsystem(name)
                self._send_json({"reset": name})
            else:
                ep = registry.endpoints.get(path)
                if ep and ep.plugin_name:
                    body = self._read_body()
                    result = ep.handler(**body)
                    self._send_json(result)
                else:
                    self._send_error(404, "NOT_FOUND", f"Path not found: {path}")
        except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
            pass
        except Exception as e:
            try:
                self._send_error(500, "INTERNAL_ERROR", str(e))
            except (ConnectionAbortedError, ConnectionResetError, BrokenPipeError):
                pass

    def _handle_health(self):
        import os
        features = cfg.get("features") or {}
        self._send_json({
            "status": "healthy",
            "uptime_s": round(time.time() - _START_TIME, 2),
            "sessions": sessions.active_count(),
            "plugins": len(plugin_manager.list_plugins()),
            "features_enabled": sum(1 for v in features.values() if v),
            "database": "connected",
            "pid": os.getpid(),
            "memory_mb": round(self._get_memory_mb(), 1),
        })

    @staticmethod
    def _get_memory_mb() -> float:
        try:
            import os
            if sys.platform == "win32":
                import ctypes
                k32 = ctypes.windll.kernel32
                class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
                    _fields_ = [("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong),
                                ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                                ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]
                pmc = PROCESS_MEMORY_COUNTERS()
                pmc.cb = ctypes.sizeof(PROCESS_MEMORY_COUNTERS)
                handle = k32.GetCurrentProcess()
                psapi = ctypes.windll.psapi
                if psapi.GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb):
                    return pmc.WorkingSetSize / (1024 * 1024)
            else:
                with open(f"/proc/{os.getpid()}/status") as f:
                    for line in f:
                        if line.startswith("VmRSS:"):
                            return int(line.split()[1]) / 1024
        except Exception:
            pass
        return 0.0

    def _handle_ui_page(self, path: str):
        name, page_func = _UI_MAP[path]
        if name == "home":
            stats = db.get_metrics_summary()
            stats["active_sessions"] = sessions.active_count()
            stats["plugins_loaded"] = len(plugin_manager.list_plugins())
            self._send_html(tpl.dashboard_page(stats))
        else:
            self._send_html(page_func())

    def _handle_history_page(self):
        convs = db.execute("SELECT * FROM conversations ORDER BY created_at DESC LIMIT 100")
        self._send_html(tpl.history_page(convs))

    def _handle_snippets_page(self):
        snips = db.search_snippets(limit=100)
        self._send_html(tpl.snippets_page(snips))

    def _handle_plugins_page(self):
        self._send_html(tpl.plugins_page(plugin_manager.list_plugins()))

    def _handle_settings_page(self):
        sid = self._get_session_id()
        prefs = sessions.get_preferences(sid)
        self._send_html(tpl.settings_page(prefs))

    def _handle_metrics_page(self):
        usage = meter.get_global_usage()
        db_metrics = db.get_metrics_summary()
        self._send_html(tpl.metrics_page(usage, db_metrics))

    def _handle_feature(self, path: str):
        feature = _FEATURE_MAP[path]
        if not cfg.is_feature_enabled(feature):
            self._send_error(403, "FEATURE_DISABLED", f"Feature '{feature}' is disabled")
            return
        sid = self._get_session_id()
        allowed, info = rate_limiter.check(sid, feature)
        if not allowed:
            self._send_error(429, "RATE_LIMITED", f"Rate limit exceeded. Retry after {info.get('retry_after_ms', 0)}ms")
            return
        body = self._read_body()
        prompt = body.get("prompt", "")
        if not prompt:
            self._send_error(422, "VALIDATION_ERROR", "Field 'prompt' is required")
            return
        language = body.get("language", "python")
        context = body.get("context", "")
        if body.get("schema"):
            context += "\n\nSchema:\n" + body["schema"]
        if body.get("error_desc"):
            prompt += "\n\nError: " + body["error_desc"]
        if body.get("goal"):
            prompt += "\n\nGoal: " + body["goal"]
        history = []
        convs = db.get_conversations(sid, limit=5)
        for c in reversed(convs):
            history.append({"role": c["role"], "content": c["content"]})
        result = engine.generate(feature, prompt, context, language, history)
        db.save_conversation(sid, "user", prompt, {"feature": feature})
        db.save_conversation(sid, "assistant", result["content"], {"feature": feature})
        if result.get("code_blocks"):
            for block in result["code_blocks"]:
                db.save_snippet(sid, f"{feature}: {prompt[:50]}", block["language"], block["code"], feature)
        meter.record(sid, feature, result.get("tokens_in", 0), result.get("tokens_out", 0),
                     result.get("duration_ms", 0), result.get("status", "success"))
        sessions.touch(sid)
        self._send_json(result)

    def _handle_save_preferences(self):
        sid = self._get_session_id()
        body = self._read_body()
        for k, v in body.items():
            sessions.set_preference(sid, k, v)
            db.save_preference(f"{sid}:{k}", v)
        self._send_json({"status": "saved"})

    def _handle_save_snippet(self):
        body = self._read_body()
        sid = self._get_session_id()
        snippet_id = db.save_snippet(
            sid, body.get("title", "Untitled"), body.get("language", "text"),
            body.get("content", ""), body.get("feature", "manual"))
        self._send_json({"id": snippet_id, "status": "saved"})

    def _handle_save_memory(self):
        body = self._read_body()
        key = body.get("key", "")
        if not key:
            self._send_error(422, "VALIDATION_ERROR", "Field 'key' is required")
            return
        db.save_memory(key, body.get("value", ""), body.get("category", "general"))
        self._send_json({"status": "saved"})

    def _handle_plugin_action(self, path: str):
        parts = path.replace("/api/v1/plugins/", "").split("/")
        if len(parts) < 2:
            self._send_error(422, "VALIDATION_ERROR", "Plugin action required")
            return
        name, action = parts[0], parts[1]
        if action == "enable":
            ok = plugin_manager.enable_plugin(name)
        elif action == "disable":
            ok = plugin_manager.disable_plugin(name)
        elif action == "reload":
            ok = plugin_manager.reload_plugin(name)
        else:
            self._send_error(422, "VALIDATION_ERROR", f"Unknown action: {action}")
            return
        self._send_json({"plugin": name, "action": action, "success": ok})

    def _handle_create_task(self):
        body = self._read_body()
        name = body.get("name", "Unnamed Task")
        description = body.get("description", "")
        if not description:
            self._send_error(422, "VALIDATION_ERROR", "Field 'description' is required")
            return
        context = body.get("context", {})
        auto_decompose = body.get("auto_decompose", True)
        result = agent.create_task(name, description, context, auto_decompose)
        self._send_json(result)

    def _handle_execute_task(self):
        body = self._read_body()
        task_id = body.get("task_id", "")
        if not task_id:
            self._send_error(422, "VALIDATION_ERROR", "Field 'task_id' is required")
            return
        result = agent.execute_task(task_id)
        self._send_json(result)

    def _handle_agent_reason(self):
        body = self._read_body()
        prompt = body.get("prompt", "")
        if not prompt:
            self._send_error(422, "VALIDATION_ERROR", "Field 'prompt' is required")
            return
        sid = self._get_session_id()
        max_steps = body.get("max_steps", 5)
        result = agent.reason(prompt, sid, max_steps)
        self._send_json(result)

    def _handle_index_codebase(self):
        body = self._read_body()
        root = body.get("root", "")
        if not root:
            self._send_error(422, "VALIDATION_ERROR", "Field 'root' is required")
            return
        result = indexer.index(root)
        self._send_json(result)

    def _handle_add_context(self):
        body = self._read_body()
        key = body.get("key", "")
        content = body.get("content", "")
        if not key or not content:
            self._send_error(422, "VALIDATION_ERROR", "Fields 'key' and 'content' are required")
            return
        priority = body.get("priority", 5)
        category = body.get("category", "general")
        ttl = body.get("ttl", 0)
        context_window.add(key, content, priority, category, ttl)
        self._send_json({"status": "added", "token_usage": context_window.token_usage})

    def _handle_store_memory(self):
        body = self._read_body()
        key = body.get("key", "")
        if not key:
            self._send_error(422, "VALIDATION_ERROR", "Field 'key' is required")
            return
        value = body.get("value", "")
        category = body.get("category", "general")
        importance = body.get("importance", 1.0)
        tags = body.get("tags", [])
        long_term = body.get("long_term", False)
        agent_memory.store(key, value, category, importance, tags, long_term)
        self._send_json({"status": "stored", "stats": agent_memory.get_stats()})

    def _handle_validate(self):
        body = self._read_body()
        content = body.get("content", "")
        if not content:
            self._send_error(422, "VALIDATION_ERROR", "Field 'content' is required")
            return
        language = body.get("language", "")
        prompt = body.get("prompt", "")
        strict = body.get("strict", False)
        result = validator.validate(content, language, prompt, strict)
        self._send_json(result)

    def _handle_openapi_json(self):
        spec = {
            "openapi": "3.0.3",
            "info": {"title": "ContextOS Labs API", "version": "0.1.0",
                     "description": "Experimental ContextOS Python runtime with agent, diagnostics, indexer, and local tools"},
            "servers": [{"url": f"http://127.0.0.1:{cfg.get('server', 'port', 8000)}"}],
            "paths": {},
        }
        req_schema = {
            "type": "object",
            "properties": {
                "prompt": {"type": "string", "description": "Input text"},
                "language": {"type": "string", "description": "Target language"},
                "context": {"type": "string", "description": "Additional context"},
            },
            "required": ["prompt"],
        }
        resp_schema = {
            "type": "object",
            "properties": {
                "content": {"type": "string"},
                "code_blocks": {"type": "array", "items": {"type": "object"}},
                "tokens_in": {"type": "integer"},
                "tokens_out": {"type": "integer"},
                "duration_ms": {"type": "number"},
                "model": {"type": "string"},
                "status": {"type": "string"},
            },
        }
        for path, feature in _FEATURE_MAP.items():
            spec["paths"][path] = {
                "post": {
                    "summary": feature.replace("_", " ").title(),
                    "operationId": feature,
                    "requestBody": {"content": {"application/json": {"schema": req_schema}}},
                    "responses": {"200": {"description": "Success", "content": {"application/json": {"schema": resp_schema}}}},
                }
            }
        extra_gets = {
            "/health": "Health check",
            "/api/v1/diagnostics": "Run system diagnostics",
            "/api/v1/system-info": "Get system information",
            "/api/v1/performance": "Performance report",
            "/api/v1/index/structure": "Project structure",
            "/api/v1/context": "Context window usage",
            "/api/v1/agent/state": "Agent execution state",
            "/api/v1/agent/tasks": "List agent tasks",
            "/api/v1/agent-memory": "Agent memory stats",
            "/api/v1/safety": "Safety dashboard",
            "/api/v1/validation/stats": "Validation statistics",
        }
        for ep_path, summary in extra_gets.items():
            spec["paths"][ep_path] = {"get": {"summary": summary, "responses": {"200": {"description": "OK"}}}}
        extra_posts = {
            "/api/v1/agent/create-task": "Create autonomous task",
            "/api/v1/agent/execute": "Execute autonomous task",
            "/api/v1/agent/reason": "Multi-step reasoning",
            "/api/v1/index": "Index codebase",
            "/api/v1/validate": "Validate code output",
        }
        for ep_path, summary in extra_posts.items():
            spec["paths"][ep_path] = {
                "post": {
                    "summary": summary,
                    "requestBody": {"content": {"application/json": {"schema": {"type": "object"}}}},
                    "responses": {"200": {"description": "OK"}},
                }
            }
        self._send_json(spec)


_START_TIME = time.time()
