"""Agent tool framework with sandboxed execution, registration, and result validation.

Provides a set of tools the autonomous agent can invoke during task execution:
- FileSystemTool: Read, write, list files in the project
- ShellTool: Execute shell commands with sandboxing
- SearchTool: Search codebase by content or filename
- TestRunnerTool: Execute tests and parse results
- LintTool: Run linters and parse output
- CodeAnalysisTool: AST analysis and dependency mapping

Each tool is registered in the ToolRegistry and executed through the ToolExecutor
with timeout, resource limits, and output validation.
"""

import os
import re
import json
import time
import glob
import subprocess
import threading
from typing import Any, Optional, Callable
from enum import Enum
from abc import ABC, abstractmethod


class ToolStatus(Enum):
    SUCCESS = "success"
    ERROR = "error"
    TIMEOUT = "timeout"
    DENIED = "denied"


class ToolResult:
    """Standardized result from tool execution."""

    __slots__ = ("tool_name", "status", "output", "error", "duration_ms", "metadata")

    def __init__(
        self,
        tool_name: str,
        status: ToolStatus,
        output: Any = None,
        error: str = "",
        duration_ms: float = 0,
        metadata: dict = None,
    ):
        self.tool_name = tool_name
        self.status = status
        self.output = output
        self.error = error
        self.duration_ms = duration_ms
        self.metadata = metadata or {}

    @property
    def success(self) -> bool:
        return self.status == ToolStatus.SUCCESS

    def to_dict(self) -> dict:
        return {
            "tool": self.tool_name,
            "status": self.status.value,
            "output": self.output,
            "error": self.error,
            "duration_ms": round(self.duration_ms, 2),
            "metadata": self.metadata,
        }

    def to_context_string(self) -> str:
        """Convert result to a string suitable for agent context."""
        if self.status != ToolStatus.SUCCESS:
            return f"[{self.tool_name}] Error: {self.error}"
        if isinstance(self.output, str):
            return f"[{self.tool_name}] {self.output}"
        return f"[{self.tool_name}] {json.dumps(self.output, indent=2, default=str)}"


class BaseTool(ABC):
    """Abstract base class for agent tools."""

    name: str = ""
    description: str = ""
    parameters_schema: dict = {}

    @abstractmethod
    def execute(self, params: dict) -> ToolResult:
        """Execute the tool with given parameters."""
        raise NotImplementedError

    def validate_params(self, params: dict) -> tuple[bool, str]:
        """Validate parameters against schema."""
        for key, spec in self.parameters_schema.items():
            if spec.get("required", False) and key not in params:
                return False, f"Missing required parameter: {key}"
            if key in params:
                expected_type = spec.get("type")
                if expected_type and not isinstance(params[key], eval(expected_type)):
                    return False, f"Parameter '{key}' expected {expected_type}, got {type(params[key]).__name__}"
        return True, ""


class FileSystemTool(BaseTool):
    """Read, write, list, and search files in the project directory."""

    name = "filesystem"
    description = "Read, write, list, and search files in the project"
    parameters_schema = {
        "action": {"type": "str", "required": True, "enum": ["read", "write", "list", "exists", "mkdir", "delete"]},
        "path": {"type": "str", "required": True},
        "content": {"type": "str", "required": False},
        "recursive": {"type": "bool", "required": False},
    }

    def __init__(self, root_dir: str = ".", allowed_extensions: list[str] = None):
        self._root = os.path.abspath(root_dir)
        self._allowed_ext = allowed_extensions or [
            ".py", ".js", ".ts", ".jsx", ".tsx", ".html", ".css", ".json",
            ".yaml", ".yml", ".toml", ".md", ".txt", ".sql", ".sh", ".bat",
            ".env", ".cfg", ".ini", ".xml",
        ]
        self._denied_patterns = [
            "node_modules", "__pycache__", ".git", ".env",
            "*.pyc", "*.pyo", "*.so", "*.dll",
        ]

    def _safe_path(self, path: str) -> tuple[bool, str]:
        """Ensure path is within root and not in denied patterns."""
        full = os.path.abspath(os.path.join(self._root, path))
        if not full.startswith(self._root):
            return False, "Path escapes project root"
        for pattern in self._denied_patterns:
            if pattern.startswith("*"):
                if full.endswith(pattern[1:]):
                    return False, f"Access denied: {pattern}"
            elif pattern in full.split(os.sep):
                return False, f"Access denied: {pattern}"
        return True, full

    def execute(self, params: dict) -> ToolResult:
        start = time.monotonic()
        action = params.get("action", "")
        path = params.get("path", "")
        ok, full_path = self._safe_path(path)
        if not ok:
            return ToolResult(self.name, ToolStatus.DENIED, error=full_path,
                              duration_ms=(time.monotonic() - start) * 1000)
        try:
            if action == "read":
                return self._read(full_path, start)
            if action == "write":
                return self._write(full_path, params.get("content", ""), start)
            if action == "list":
                return self._list(full_path, params.get("recursive", False), start)
            if action == "exists":
                exists = os.path.exists(full_path)
                return ToolResult(self.name, ToolStatus.SUCCESS, output=exists,
                                  duration_ms=(time.monotonic() - start) * 1000)
            if action == "mkdir":
                os.makedirs(full_path, exist_ok=True)
                return ToolResult(self.name, ToolStatus.SUCCESS, output=f"Created {path}",
                                  duration_ms=(time.monotonic() - start) * 1000)
            if action == "delete":
                if os.path.isfile(full_path):
                    os.remove(full_path)
                    return ToolResult(self.name, ToolStatus.SUCCESS, output=f"Deleted {path}",
                                      duration_ms=(time.monotonic() - start) * 1000)
                return ToolResult(self.name, ToolStatus.ERROR, error="Can only delete files",
                                  duration_ms=(time.monotonic() - start) * 1000)
            return ToolResult(self.name, ToolStatus.ERROR, error=f"Unknown action: {action}",
                              duration_ms=(time.monotonic() - start) * 1000)
        except Exception as e:
            return ToolResult(self.name, ToolStatus.ERROR, error=str(e),
                              duration_ms=(time.monotonic() - start) * 1000)

    def _read(self, path: str, start: float) -> ToolResult:
        if not os.path.isfile(path):
            return ToolResult(self.name, ToolStatus.ERROR, error="File not found",
                              duration_ms=(time.monotonic() - start) * 1000)
        size = os.path.getsize(path)
        if size > 1024 * 1024:  # 1MB limit
            return ToolResult(self.name, ToolStatus.ERROR, error="File too large (>1MB)",
                              duration_ms=(time.monotonic() - start) * 1000)
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            content = f.read()
        return ToolResult(self.name, ToolStatus.SUCCESS, output=content,
                          metadata={"path": path, "size": size, "lines": content.count("\n") + 1},
                          duration_ms=(time.monotonic() - start) * 1000)

    def _write(self, path: str, content: str, start: float) -> ToolResult:
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)
        return ToolResult(self.name, ToolStatus.SUCCESS, output=f"Written {len(content)} bytes",
                          metadata={"path": path, "bytes": len(content)},
                          duration_ms=(time.monotonic() - start) * 1000)

    def _list(self, path: str, recursive: bool, start: float) -> ToolResult:
        if not os.path.isdir(path):
            return ToolResult(self.name, ToolStatus.ERROR, error="Not a directory",
                              duration_ms=(time.monotonic() - start) * 1000)
        entries = []
        if recursive:
            for root, dirs, files in os.walk(path):
                dirs[:] = [d for d in dirs if d not in {"node_modules", "__pycache__", ".git"}]
                for f in files:
                    rel = os.path.relpath(os.path.join(root, f), self._root)
                    entries.append(rel)
                    if len(entries) >= 500:
                        break
                if len(entries) >= 500:
                    break
        else:
            for item in os.listdir(path):
                full = os.path.join(path, item)
                entries.append({
                    "name": item,
                    "type": "dir" if os.path.isdir(full) else "file",
                    "size": os.path.getsize(full) if os.path.isfile(full) else 0,
                })
        return ToolResult(self.name, ToolStatus.SUCCESS, output=entries,
                          metadata={"count": len(entries)},
                          duration_ms=(time.monotonic() - start) * 1000)


class ShellTool(BaseTool):
    """Execute shell commands with sandboxing and output capture."""

    name = "shell"
    description = "Execute shell commands with timeout and output capture"
    parameters_schema = {
        "command": {"type": "str", "required": True},
        "timeout": {"type": "int", "required": False},
        "cwd": {"type": "str", "required": False},
    }

    # Commands that are never allowed
    _BLOCKED_COMMANDS = {
        "rm -rf /", "rm -rf /*", "del /s /q c:\\",
        "format", "fdisk", "mkfs", "dd if=",
        "shutdown", "reboot", "halt",
        "curl", "wget", "nc ", "ncat",
    }

    _ALLOWED_PREFIXES = {
        "python", "python3", "py", "node", "npm", "npx",
        "pip", "pip3", "git", "ls", "dir", "cat", "type",
        "echo", "find", "grep", "head", "tail", "wc",
        "pytest", "vitest", "eslint", "prettier", "tsc",
    }

    def __init__(self, root_dir: str = ".", max_timeout: int = 60):
        self._root = os.path.abspath(root_dir)
        self._max_timeout = max_timeout

    def execute(self, params: dict) -> ToolResult:
        start = time.monotonic()
        command = params.get("command", "").strip()
        timeout = min(params.get("timeout", 30), self._max_timeout)
        cwd = params.get("cwd", self._root)

        # Security check
        cmd_lower = command.lower()
        for blocked in self._BLOCKED_COMMANDS:
            if blocked in cmd_lower:
                return ToolResult(self.name, ToolStatus.DENIED,
                                  error=f"Blocked command pattern: {blocked}",
                                  duration_ms=(time.monotonic() - start) * 1000)

        cmd_start = command.split()[0].lower() if command.split() else ""
        allowed = any(cmd_start.startswith(p) for p in self._ALLOWED_PREFIXES)
        if not allowed:
            return ToolResult(self.name, ToolStatus.DENIED,
                              error=f"Command not in allowlist: {cmd_start}",
                              duration_ms=(time.monotonic() - start) * 1000)

        try:
            result = subprocess.run(
                command, shell=True, capture_output=True, text=True,
                timeout=timeout, cwd=cwd,
                env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"},
            )
            output = result.stdout
            if result.returncode != 0 and result.stderr:
                output += f"\n--- STDERR ---\n{result.stderr}"
            # Truncate very long outputs
            if len(output) > 50000:
                output = output[:25000] + "\n... [truncated] ...\n" + output[-5000:]
            return ToolResult(
                self.name, ToolStatus.SUCCESS if result.returncode == 0 else ToolStatus.ERROR,
                output=output,
                error=result.stderr if result.returncode != 0 else "",
                metadata={"exit_code": result.returncode, "command": command},
                duration_ms=(time.monotonic() - start) * 1000,
            )
        except subprocess.TimeoutExpired:
            return ToolResult(self.name, ToolStatus.TIMEOUT, error=f"Command timed out after {timeout}s",
                              duration_ms=(time.monotonic() - start) * 1000)
        except Exception as e:
            return ToolResult(self.name, ToolStatus.ERROR, error=str(e),
                              duration_ms=(time.monotonic() - start) * 1000)


class SearchTool(BaseTool):
    """Search project files by content or filename pattern."""

    name = "search"
    description = "Search codebase by content (grep) or filename pattern (glob)"
    parameters_schema = {
        "mode": {"type": "str", "required": True, "enum": ["content", "filename"]},
        "query": {"type": "str", "required": True},
        "path": {"type": "str", "required": False},
        "max_results": {"type": "int", "required": False},
    }

    def __init__(self, root_dir: str = "."):
        self._root = os.path.abspath(root_dir)
        self._skip_dirs = {"node_modules", "__pycache__", ".git", "dist", ".next", "venv"}
        self._text_ext = {
            ".py", ".js", ".ts", ".jsx", ".tsx", ".html", ".css", ".json",
            ".yaml", ".yml", ".md", ".txt", ".toml", ".sql", ".sh",
        }

    def execute(self, params: dict) -> ToolResult:
        start = time.monotonic()
        mode = params.get("mode", "content")
        query = params.get("query", "")
        search_path = os.path.join(self._root, params.get("path", ""))
        max_results = min(params.get("max_results", 50), 200)

        if not query:
            return ToolResult(self.name, ToolStatus.ERROR, error="Empty query",
                              duration_ms=(time.monotonic() - start) * 1000)

        try:
            if mode == "filename":
                results = self._search_filenames(search_path, query, max_results)
            else:
                results = self._search_content(search_path, query, max_results)
            return ToolResult(self.name, ToolStatus.SUCCESS, output=results,
                              metadata={"mode": mode, "count": len(results)},
                              duration_ms=(time.monotonic() - start) * 1000)
        except Exception as e:
            return ToolResult(self.name, ToolStatus.ERROR, error=str(e),
                              duration_ms=(time.monotonic() - start) * 1000)

    def _search_filenames(self, path: str, pattern: str, limit: int) -> list[str]:
        results = []
        pattern_lower = pattern.lower()
        for root, dirs, files in os.walk(path):
            dirs[:] = [d for d in dirs if d not in self._skip_dirs]
            for f in files:
                if pattern_lower in f.lower():
                    rel = os.path.relpath(os.path.join(root, f), self._root)
                    results.append(rel)
                    if len(results) >= limit:
                        return results
        return results

    def _search_content(self, path: str, query: str, limit: int) -> list[dict]:
        results = []
        try:
            pattern = re.compile(re.escape(query), re.IGNORECASE)
        except re.error:
            pattern = None

        for root, dirs, files in os.walk(path):
            dirs[:] = [d for d in dirs if d not in self._skip_dirs]
            for f in files:
                _, ext = os.path.splitext(f)
                if ext.lower() not in self._text_ext:
                    continue
                full_path = os.path.join(root, f)
                try:
                    with open(full_path, "r", encoding="utf-8", errors="replace") as fh:
                        for line_no, line in enumerate(fh, 1):
                            match = pattern.search(line) if pattern else query.lower() in line.lower()
                            if match:
                                rel = os.path.relpath(full_path, self._root)
                                results.append({
                                    "file": rel,
                                    "line": line_no,
                                    "content": line.rstrip()[:200],
                                })
                                if len(results) >= limit:
                                    return results
                except (OSError, UnicodeDecodeError):
                    continue
        return results


class TestRunnerTool(BaseTool):
    """Execute test suites and parse results."""

    name = "test_runner"
    description = "Run tests (pytest or vitest) and return structured results"
    parameters_schema = {
        "framework": {"type": "str", "required": False, "enum": ["pytest", "vitest", "auto"]},
        "path": {"type": "str", "required": False},
        "timeout": {"type": "int", "required": False},
    }

    def __init__(self, root_dir: str = "."):
        self._root = os.path.abspath(root_dir)

    def execute(self, params: dict) -> ToolResult:
        start = time.monotonic()
        framework = params.get("framework", "auto")
        test_path = params.get("path", "")
        timeout = min(params.get("timeout", 120), 300)

        if framework == "auto":
            framework = self._detect_framework()

        if framework == "pytest":
            cmd = f"python -m pytest {test_path} -v --tb=short --no-header -q"
        elif framework == "vitest":
            cmd = f"npx vitest run {test_path} --reporter=verbose"
        else:
            return ToolResult(self.name, ToolStatus.ERROR, error=f"Unknown framework: {framework}",
                              duration_ms=(time.monotonic() - start) * 1000)

        try:
            result = subprocess.run(
                cmd, shell=True, capture_output=True, text=True,
                timeout=timeout, cwd=self._root,
            )
            parsed = self._parse_output(framework, result.stdout, result.stderr, result.returncode)
            return ToolResult(
                self.name,
                ToolStatus.SUCCESS if result.returncode == 0 else ToolStatus.ERROR,
                output=parsed,
                error=result.stderr[:2000] if result.returncode != 0 else "",
                metadata={"framework": framework, "exit_code": result.returncode},
                duration_ms=(time.monotonic() - start) * 1000,
            )
        except subprocess.TimeoutExpired:
            return ToolResult(self.name, ToolStatus.TIMEOUT, error=f"Tests timed out after {timeout}s",
                              duration_ms=(time.monotonic() - start) * 1000)
        except Exception as e:
            return ToolResult(self.name, ToolStatus.ERROR, error=str(e),
                              duration_ms=(time.monotonic() - start) * 1000)

    def _detect_framework(self) -> str:
        if os.path.exists(os.path.join(self._root, "vitest.config.ts")):
            return "vitest"
        if os.path.exists(os.path.join(self._root, "pytest.ini")):
            return "pytest"
        if os.path.exists(os.path.join(self._root, "pyproject.toml")):
            return "pytest"
        return "pytest"

    def _parse_output(self, framework: str, stdout: str, stderr: str, code: int) -> dict:
        return {
            "passed": code == 0,
            "raw_output": stdout[:10000],
            "raw_stderr": stderr[:5000],
            "summary": self._extract_summary(framework, stdout),
        }

    def _extract_summary(self, framework: str, output: str) -> str:
        lines = output.strip().split("\n")
        # Return last 5 lines as summary
        return "\n".join(lines[-5:]) if lines else "No output"


class LintTool(BaseTool):
    """Run code linters and parse diagnostic output."""

    name = "lint"
    description = "Run linters (eslint, pylint, flake8) and return diagnostics"
    parameters_schema = {
        "linter": {"type": "str", "required": False, "enum": ["eslint", "pylint", "flake8", "auto"]},
        "path": {"type": "str", "required": True},
    }

    def __init__(self, root_dir: str = "."):
        self._root = os.path.abspath(root_dir)

    def execute(self, params: dict) -> ToolResult:
        start = time.monotonic()
        linter = params.get("linter", "auto")
        target = params.get("path", ".")

        if linter == "auto":
            _, ext = os.path.splitext(target)
            linter = "eslint" if ext in (".js", ".ts", ".jsx", ".tsx") else "flake8"

        commands = {
            "eslint": f'npx eslint "{target}" --format json --no-error-on-unmatched-pattern',
            "pylint": f'python -m pylint "{target}" --output-format=json',
            "flake8": f'python -m flake8 "{target}" --format=json',
        }
        cmd = commands.get(linter)
        if not cmd:
            return ToolResult(self.name, ToolStatus.ERROR, error=f"Unknown linter: {linter}",
                              duration_ms=(time.monotonic() - start) * 1000)

        try:
            result = subprocess.run(
                cmd, shell=True, capture_output=True, text=True,
                timeout=60, cwd=self._root,
            )
            # Try to parse JSON output
            diagnostics = []
            try:
                parsed = json.loads(result.stdout)
                if isinstance(parsed, list):
                    diagnostics = parsed[:50]
            except json.JSONDecodeError:
                diagnostics = [{"raw": result.stdout[:5000]}]

            return ToolResult(
                self.name, ToolStatus.SUCCESS,
                output={"linter": linter, "diagnostics": diagnostics, "issue_count": len(diagnostics)},
                duration_ms=(time.monotonic() - start) * 1000,
            )
        except subprocess.TimeoutExpired:
            return ToolResult(self.name, ToolStatus.TIMEOUT, error="Lint timed out",
                              duration_ms=(time.monotonic() - start) * 1000)
        except Exception as e:
            return ToolResult(self.name, ToolStatus.ERROR, error=str(e),
                              duration_ms=(time.monotonic() - start) * 1000)


class CodeAnalysisTool(BaseTool):
    """Analyze code structure: imports, functions, classes, dependencies."""

    name = "code_analysis"
    description = "Analyze code structure and extract imports, functions, classes"
    parameters_schema = {
        "path": {"type": "str", "required": True},
        "analysis": {"type": "str", "required": False, "enum": ["structure", "imports", "dependencies"]},
    }

    def __init__(self, root_dir: str = "."):
        self._root = os.path.abspath(root_dir)

    def execute(self, params: dict) -> ToolResult:
        start = time.monotonic()
        path = params.get("path", "")
        analysis = params.get("analysis", "structure")
        full_path = os.path.abspath(os.path.join(self._root, path))

        if not os.path.isfile(full_path):
            return ToolResult(self.name, ToolStatus.ERROR, error="File not found",
                              duration_ms=(time.monotonic() - start) * 1000)

        try:
            with open(full_path, "r", encoding="utf-8", errors="replace") as f:
                content = f.read()

            _, ext = os.path.splitext(full_path)
            if ext == ".py":
                result = self._analyze_python(content, analysis)
            elif ext in (".js", ".ts", ".jsx", ".tsx"):
                result = self._analyze_javascript(content, analysis)
            else:
                result = {"lines": content.count("\n") + 1, "size": len(content)}

            return ToolResult(self.name, ToolStatus.SUCCESS, output=result,
                              metadata={"file": path, "analysis": analysis},
                              duration_ms=(time.monotonic() - start) * 1000)
        except Exception as e:
            return ToolResult(self.name, ToolStatus.ERROR, error=str(e),
                              duration_ms=(time.monotonic() - start) * 1000)

    def _analyze_python(self, content: str, analysis: str) -> dict:
        result: dict[str, Any] = {"language": "python", "lines": content.count("\n") + 1}
        if analysis in ("structure", "imports"):
            imports = []
            for m in re.finditer(r"^(?:from\s+(\S+)\s+)?import\s+(.+)$", content, re.MULTILINE):
                module = m.group(1) or m.group(2).split(",")[0].strip().split(" as ")[0]
                imports.append(module)
            result["imports"] = imports
        if analysis in ("structure",):
            classes = [m.group(1) for m in re.finditer(r"^class\s+(\w+)", content, re.MULTILINE)]
            functions = [m.group(1) for m in re.finditer(r"^def\s+(\w+)", content, re.MULTILINE)]
            result["classes"] = classes
            result["functions"] = functions
        return result

    def _analyze_javascript(self, content: str, analysis: str) -> dict:
        result: dict[str, Any] = {"language": "javascript/typescript", "lines": content.count("\n") + 1}
        if analysis in ("structure", "imports"):
            imports = []
            for m in re.finditer(r"""(?:import\s+.*?from\s+['"](.+?)['"]|require\(['"](.+?)['"]\))""", content):
                imports.append(m.group(1) or m.group(2))
            result["imports"] = imports
        if analysis in ("structure",):
            classes = [m.group(1) for m in re.finditer(r"(?:class|interface)\s+(\w+)", content)]
            functions = [m.group(1) for m in re.finditer(r"(?:function|const|let)\s+(\w+)\s*(?:=\s*(?:async\s*)?\(|[\(<])", content)]
            result["classes"] = classes
            result["functions"] = functions
        return result


class ToolRegistry:
    """Central registry for available agent tools."""

    def __init__(self):
        self._tools: dict[str, BaseTool] = {}
        self._lock = threading.RLock()

    def register(self, tool: BaseTool) -> None:
        with self._lock:
            self._tools[tool.name] = tool

    def unregister(self, name: str) -> bool:
        with self._lock:
            return self._tools.pop(name, None) is not None

    def get(self, name: str) -> Optional[BaseTool]:
        with self._lock:
            return self._tools.get(name)

    def list_tools(self) -> list[dict]:
        with self._lock:
            return [
                {"name": t.name, "description": t.description, "parameters": t.parameters_schema}
                for t in self._tools.values()
            ]

    def tool_descriptions_for_prompt(self) -> str:
        """Generate tool descriptions suitable for inclusion in an AI prompt."""
        lines = ["Available tools:"]
        with self._lock:
            for tool in self._tools.values():
                lines.append(f"\n## {tool.name}")
                lines.append(f"Description: {tool.description}")
                if tool.parameters_schema:
                    lines.append("Parameters:")
                    for param, spec in tool.parameters_schema.items():
                        required = " (required)" if spec.get("required") else ""
                        enum_vals = f" [{', '.join(spec['enum'])}]" if "enum" in spec else ""
                        lines.append(f"  - {param}: {spec.get('type', 'any')}{required}{enum_vals}")
        return "\n".join(lines)


class ToolExecutor:
    """Executes tools with timeout, validation, and logging."""

    def __init__(self, registry: ToolRegistry, default_timeout: int = 30):
        self._registry = registry
        self._default_timeout = default_timeout
        self._execution_log: list[dict] = []
        self._lock = threading.Lock()

    def execute(self, tool_name: str, params: dict, timeout: int = 0) -> ToolResult:
        """Execute a tool by name with given parameters."""
        tool = self._registry.get(tool_name)
        if not tool:
            result = ToolResult(tool_name, ToolStatus.ERROR, error=f"Unknown tool: {tool_name}")
            self._log_execution(result)
            return result

        # Validate parameters
        ok, err = tool.validate_params(params)
        if not ok:
            result = ToolResult(tool_name, ToolStatus.ERROR, error=f"Invalid params: {err}")
            self._log_execution(result)
            return result

        # Execute with timeout
        effective_timeout = timeout or self._default_timeout
        result_container: list[ToolResult] = []
        exception_container: list[Exception] = []

        def run():
            try:
                r = tool.execute(params)
                result_container.append(r)
            except Exception as e:
                exception_container.append(e)

        thread = threading.Thread(target=run, daemon=True)
        thread.start()
        thread.join(timeout=effective_timeout)

        if thread.is_alive():
            result = ToolResult(tool_name, ToolStatus.TIMEOUT,
                                error=f"Tool execution timed out after {effective_timeout}s")
        elif exception_container:
            result = ToolResult(tool_name, ToolStatus.ERROR, error=str(exception_container[0]))
        elif result_container:
            result = result_container[0]
        else:
            result = ToolResult(tool_name, ToolStatus.ERROR, error="No result produced")

        self._log_execution(result)
        return result

    def _log_execution(self, result: ToolResult) -> None:
        with self._lock:
            self._execution_log.append({
                **result.to_dict(),
                "recorded_at": time.time(),
            })
            # Keep last 1000 entries
            if len(self._execution_log) > 1000:
                self._execution_log = self._execution_log[-500:]

    def get_execution_log(self, limit: int = 50) -> list[dict]:
        with self._lock:
            return list(self._execution_log[-limit:])


def create_default_registry(root_dir: str = ".") -> tuple[ToolRegistry, ToolExecutor]:
    """Create a tool registry with all default tools registered."""
    registry = ToolRegistry()
    registry.register(FileSystemTool(root_dir))
    registry.register(ShellTool(root_dir))
    registry.register(SearchTool(root_dir))
    registry.register(TestRunnerTool(root_dir))
    registry.register(LintTool(root_dir))
    registry.register(CodeAnalysisTool(root_dir))
    executor = ToolExecutor(registry)
    return registry, executor
