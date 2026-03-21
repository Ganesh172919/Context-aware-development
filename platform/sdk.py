"""ContextOS Labs SDK - Lightweight client for the experimental Python runtime."""

import json
import urllib.request
import urllib.error
from typing import Any, Optional


class ContextOSLabsClient:
    __slots__ = ("base_url", "session_id", "timeout")

    def __init__(self, base_url: str = "http://127.0.0.1:8000", session_id: str = "", timeout: int = 120):
        self.base_url = base_url.rstrip("/")
        self.session_id = session_id
        self.timeout = timeout

    def _request(self, method: str, path: str, data: Optional[dict] = None) -> dict:
        url = f"{self.base_url}{path}"
        headers = {"Content-Type": "application/json"}
        if self.session_id:
            headers["X-Session-ID"] = self.session_id
        body = json.dumps(data).encode() if data else None
        req = urllib.request.Request(url, data=body, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                return json.loads(resp.read())
        except urllib.error.HTTPError as e:
            return json.loads(e.read())
        except urllib.error.URLError as e:
            return {"error": f"Connection failed: {e.reason}"}

    def generate(self, prompt: str, language: str = "python", **kw) -> dict:
        return self._request("POST", "/api/v1/generate", {"prompt": prompt, "language": language, **kw})

    def scaffold(self, prompt: str, language: str = "python") -> dict:
        return self._request("POST", "/api/v1/scaffold", {"prompt": prompt, "language": language})

    def review(self, code: str, language: str = "python") -> dict:
        return self._request("POST", "/api/v1/review", {"prompt": code, "language": language})

    def refactor(self, code: str, goal: str = "", language: str = "python") -> dict:
        return self._request("POST", "/api/v1/refactor", {"prompt": code, "goal": goal, "language": language})

    def explain(self, code: str, language: str = "python") -> dict:
        return self._request("POST", "/api/v1/explain", {"prompt": code, "language": language})

    def convert(self, code: str, target_language: str) -> dict:
        return self._request("POST", "/api/v1/convert", {"prompt": code, "language": target_language})

    def fix(self, code: str, error_desc: str = "", language: str = "python") -> dict:
        return self._request("POST", "/api/v1/fix", {"prompt": code, "error_desc": error_desc, "language": language})

    def api_from_schema(self, schema: str, language: str = "python") -> dict:
        return self._request("POST", "/api/v1/api-from-schema", {"prompt": schema, "language": language})

    def nl_to_sql(self, query: str, schema: str = "") -> dict:
        return self._request("POST", "/api/v1/nl-to-sql", {"prompt": query, "schema": schema})

    def regex(self, description: str) -> dict:
        return self._request("POST", "/api/v1/regex", {"prompt": description})

    def diff_summary(self, diff: str) -> dict:
        return self._request("POST", "/api/v1/diff-summary", {"prompt": diff})

    def doc_gen(self, code: str, language: str = "python") -> dict:
        return self._request("POST", "/api/v1/doc-gen", {"prompt": code, "language": language})

    def profile(self, code: str, language: str = "python") -> dict:
        return self._request("POST", "/api/v1/profile", {"prompt": code, "language": language})

    def shell(self, description: str) -> dict:
        return self._request("POST", "/api/v1/shell", {"prompt": description})

    def strip(self, code: str, language: str = "python") -> dict:
        return self._request("POST", "/api/v1/strip", {"prompt": code, "language": language})

    def deps(self, manifest: str) -> dict:
        return self._request("POST", "/api/v1/deps", {"prompt": manifest})

    def learn(self, topic: str, language: str = "python") -> dict:
        return self._request("POST", "/api/v1/learn", {"prompt": topic, "language": language})

    def multifile(self, prompt: str, language: str = "python") -> dict:
        return self._request("POST", "/api/v1/multifile", {"prompt": prompt, "language": language})

    def health(self) -> dict:
        return self._request("GET", "/health")

    def metrics(self) -> dict:
        return self._request("GET", "/api/v1/metrics")

    def export_data(self) -> dict:
        return self._request("GET", "/api/v1/export")

    def plugins(self) -> dict:
        return self._request("GET", "/api/v1/plugins")

    def snippets(self, query: str = "", language: str = "") -> dict:
        params = []
        if query: params.append(f"q={query}")
        if language: params.append(f"lang={language}")
        qs = "?" + "&".join(params) if params else ""
        return self._request("GET", f"/api/v1/snippets{qs}")

    def diagnostics(self) -> dict:
        return self._request("GET", "/api/v1/diagnostics")

    def system_info(self) -> dict:
        return self._request("GET", "/api/v1/system-info")

    def performance(self) -> dict:
        return self._request("GET", "/api/v1/performance")

    def index_codebase(self, root: str) -> dict:
        return self._request("POST", "/api/v1/index", {"root": root})

    def search_index(self, query: str, language: str = "") -> dict:
        params = [f"q={query}"]
        if language: params.append(f"lang={language}")
        return self._request("GET", f"/api/v1/index/search?{'&'.join(params)}")

    def search_symbols(self, name: str, kind: str = "") -> dict:
        params = [f"name={name}"]
        if kind: params.append(f"kind={kind}")
        return self._request("GET", f"/api/v1/index/symbols?{'&'.join(params)}")

    def project_structure(self) -> dict:
        return self._request("GET", "/api/v1/index/structure")

    def context_usage(self) -> dict:
        return self._request("GET", "/api/v1/context")

    def add_context(self, key: str, content: str, priority: int = 5,
                    category: str = "general") -> dict:
        return self._request("POST", "/api/v1/context", {
            "key": key, "content": content, "priority": priority, "category": category
        })

    def create_task(self, name: str, description: str,
                    context: dict = None, auto_decompose: bool = True) -> dict:
        return self._request("POST", "/api/v1/agent/create-task", {
            "name": name, "description": description,
            "context": context or {}, "auto_decompose": auto_decompose
        })

    def execute_task(self, task_id: str) -> dict:
        return self._request("POST", "/api/v1/agent/execute", {"task_id": task_id})

    def reason(self, prompt: str, max_steps: int = 5) -> dict:
        return self._request("POST", "/api/v1/agent/reason", {
            "prompt": prompt, "max_steps": max_steps
        })

    def agent_state(self) -> dict:
        return self._request("GET", "/api/v1/agent/state")

    def agent_tasks(self, status: str = "") -> dict:
        qs = f"?status={status}" if status else ""
        return self._request("GET", f"/api/v1/agent/tasks{qs}")

    def agent_memory_stats(self) -> dict:
        return self._request("GET", "/api/v1/agent-memory")

    def store_memory(self, key: str, value: Any, category: str = "general",
                     importance: float = 1.0, long_term: bool = False) -> dict:
        return self._request("POST", "/api/v1/agent-memory", {
            "key": key, "value": value, "category": category,
            "importance": importance, "long_term": long_term
        })

    def search_memory(self, query: str, category: str = "") -> dict:
        params = [f"q={query}"]
        if category: params.append(f"category={category}")
        return self._request("GET", f"/api/v1/agent-memory/search?{'&'.join(params)}")

    def validate(self, content: str, language: str = "", prompt: str = "",
                 strict: bool = False) -> dict:
        return self._request("POST", "/api/v1/validate", {
            "content": content, "language": language, "prompt": prompt, "strict": strict
        })

    def safety_status(self) -> dict:
        return self._request("GET", "/api/v1/safety")

    def validation_stats(self) -> dict:
        return self._request("GET", "/api/v1/validation/stats")


CodeForgeClient = ContextOSLabsClient
