"""Self-diagnostics engine with auto-repair, dependency detection, and system profiling."""

import os
import sys
import time
import socket
import struct
import shutil
import sqlite3
import platform
import threading
import subprocess
from pathlib import Path
from typing import Any, Optional

from config import cfg, BASE_DIR, DATA_DIR, PLUGINS_DIR, CONFIG_PATH


class DiagnosticResult:
    __slots__ = ("name", "status", "message", "severity", "repair_action", "repaired")

    def __init__(self, name: str, status: str, message: str,
                 severity: str = "info", repair_action: str = "", repaired: bool = False):
        self.name = name
        self.status = status
        self.message = message
        self.severity = severity
        self.repair_action = repair_action
        self.repaired = repaired

    def to_dict(self) -> dict:
        return {
            "name": self.name, "status": self.status, "message": self.message,
            "severity": self.severity, "repair_action": self.repair_action,
            "repaired": self.repaired,
        }


class SystemProfile:
    __slots__ = ("os_name", "os_version", "arch", "cpu_count", "memory_mb",
                 "python_version", "disk_free_mb", "hostname", "pid")

    def __init__(self):
        self.os_name = platform.system()
        self.os_version = platform.version()
        self.arch = platform.machine()
        self.cpu_count = os.cpu_count() or 1
        self.memory_mb = self._detect_memory()
        self.python_version = sys.version.split()[0]
        self.disk_free_mb = self._detect_disk()
        self.hostname = socket.gethostname()
        self.pid = os.getpid()

    @staticmethod
    def _detect_memory() -> int:
        try:
            if sys.platform == "win32":
                import ctypes
                class MEMORYSTATUSEX(ctypes.Structure):
                    _fields_ = [
                        ("dwLength", ctypes.c_ulong),
                        ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong),
                        ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong),
                        ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong),
                        ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                    ]
                stat = MEMORYSTATUSEX()
                stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
                ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
                return int(stat.ullTotalPhys / (1024 * 1024))
            else:
                with open("/proc/meminfo") as f:
                    for line in f:
                        if line.startswith("MemTotal:"):
                            return int(line.split()[1]) // 1024
        except Exception:
            pass
        return 0

    @staticmethod
    def _detect_disk() -> int:
        try:
            usage = shutil.disk_usage(str(BASE_DIR))
            return int(usage.free / (1024 * 1024))
        except Exception:
            return 0

    def to_dict(self) -> dict:
        return {
            "os": self.os_name, "os_version": self.os_version, "arch": self.arch,
            "cpu_count": self.cpu_count, "memory_mb": self.memory_mb,
            "python_version": self.python_version, "disk_free_mb": self.disk_free_mb,
            "hostname": self.hostname, "pid": self.pid,
        }


class DiagnosticsEngine:
    __slots__ = ("_profile", "_results", "_lock", "_last_run")

    def __init__(self):
        self._profile = SystemProfile()
        self._results: list[DiagnosticResult] = []
        self._lock = threading.Lock()
        self._last_run: float = 0.0

    @property
    def profile(self) -> SystemProfile:
        return self._profile

    def run_all(self, auto_repair: bool = True) -> list[dict]:
        start = time.time()
        results = []
        checks = [
            self._check_python_version,
            self._check_directories,
            self._check_config_file,
            self._check_database,
            self._check_port_availability,
            self._check_disk_space,
            self._check_memory,
            self._check_dependencies,
            self._check_permissions,
            self._check_plugins_dir,
        ]
        for check in checks:
            try:
                result = check(auto_repair)
                results.append(result)
            except Exception as e:
                results.append(DiagnosticResult(
                    check.__name__.replace("_check_", ""),
                    "error", f"Check failed: {e}", "warning"
                ))
        with self._lock:
            self._results = results
            self._last_run = time.time()
        return [r.to_dict() for r in results]

    def _check_python_version(self, auto_repair: bool) -> DiagnosticResult:
        major, minor = sys.version_info[:2]
        if major < 3 or (major == 3 and minor < 9):
            return DiagnosticResult(
                "python_version", "fail",
                f"Python {major}.{minor} detected, 3.9+ required",
                "critical", "Install Python 3.9 or higher"
            )
        return DiagnosticResult(
            "python_version", "pass",
            f"Python {major}.{minor} OK", "info"
        )

    def _check_directories(self, auto_repair: bool) -> DiagnosticResult:
        dirs = [DATA_DIR, PLUGINS_DIR, BASE_DIR / "static", BASE_DIR / "templates"]
        missing = []
        for d in dirs:
            if not d.exists():
                if auto_repair:
                    d.mkdir(parents=True, exist_ok=True)
                else:
                    missing.append(str(d))
        if missing:
            return DiagnosticResult(
                "directories", "fail",
                f"Missing directories: {', '.join(missing)}",
                "warning", "Create missing directories"
            )
        return DiagnosticResult(
            "directories", "pass",
            "All required directories exist", "info",
            repaired=auto_repair and not missing
        )

    def _check_config_file(self, auto_repair: bool) -> DiagnosticResult:
        if not CONFIG_PATH.exists():
            if auto_repair:
                CONFIG_PATH.write_text(
                    "# CodeForge AI Configuration\n[server]\nhost = \"127.0.0.1\"\nport = 8000\n",
                    encoding="utf-8"
                )
                return DiagnosticResult(
                    "config_file", "repaired",
                    "Created default config.toml", "info",
                    repair_action="Created default config", repaired=True
                )
            return DiagnosticResult(
                "config_file", "fail",
                "config.toml not found", "warning",
                "Create config.toml with defaults"
            )
        try:
            content = CONFIG_PATH.read_text(encoding="utf-8")
            if not content.strip():
                return DiagnosticResult(
                    "config_file", "warning",
                    "config.toml is empty", "warning"
                )
        except Exception as e:
            return DiagnosticResult(
                "config_file", "fail",
                f"Cannot read config.toml: {e}", "warning"
            )
        return DiagnosticResult("config_file", "pass", "config.toml OK", "info")

    def _check_database(self, auto_repair: bool) -> DiagnosticResult:
        db_path = cfg.get("database", "path")
        try:
            conn = sqlite3.connect(db_path, timeout=5)
            conn.execute("SELECT 1")
            tables = [r[0] for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()]
            conn.close()
            required = {"sessions", "conversations", "snippets", "memory", "metrics", "plugins", "preferences"}
            missing = required - set(tables)
            if missing:
                return DiagnosticResult(
                    "database", "warning",
                    f"Missing tables: {', '.join(missing)}",
                    "warning", "Run init_db() to create schema"
                )
            return DiagnosticResult("database", "pass", f"Database OK ({len(tables)} tables)", "info")
        except Exception as e:
            return DiagnosticResult(
                "database", "fail",
                f"Database error: {e}", "critical",
                "Check database path and permissions"
            )

    def _check_port_availability(self, auto_repair: bool) -> DiagnosticResult:
        host = cfg.get("server", "host", "127.0.0.1")
        port = cfg.get("server", "port", 8000)
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.settimeout(1)
        try:
            result = sock.connect_ex((host, port))
            sock.close()
            if result == 0:
                if auto_repair:
                    for alt_port in range(port + 1, port + 100):
                        s2 = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                        s2.settimeout(1)
                        if s2.connect_ex((host, alt_port)) != 0:
                            s2.close()
                            cfg.set("server", "port", alt_port)
                            return DiagnosticResult(
                                "port", "repaired",
                                f"Port {port} in use, switched to {alt_port}",
                                "warning", f"Changed port to {alt_port}", True
                            )
                        s2.close()
                return DiagnosticResult(
                    "port", "warning",
                    f"Port {port} already in use",
                    "warning", "Change port in config.toml"
                )
            return DiagnosticResult("port", "pass", f"Port {port} available", "info")
        except Exception:
            sock.close()
            return DiagnosticResult("port", "pass", f"Port {port} assumed available", "info")

    def _check_disk_space(self, auto_repair: bool) -> DiagnosticResult:
        free_mb = self._profile.disk_free_mb
        if free_mb > 0 and free_mb < 100:
            return DiagnosticResult(
                "disk_space", "warning",
                f"Low disk space: {free_mb}MB free",
                "warning", "Free up disk space"
            )
        return DiagnosticResult(
            "disk_space", "pass",
            f"Disk space OK ({free_mb}MB free)", "info"
        )

    def _check_memory(self, auto_repair: bool) -> DiagnosticResult:
        mem = self._profile.memory_mb
        if mem > 0 and mem < 512:
            return DiagnosticResult(
                "system_memory", "warning",
                f"Low system memory: {mem}MB",
                "warning", "Consider adding more RAM"
            )
        return DiagnosticResult(
            "system_memory", "pass",
            f"System memory OK ({mem}MB)", "info"
        )

    def _check_dependencies(self, auto_repair: bool) -> DiagnosticResult:
        issues = []
        optional_deps = {
            "tomllib": "TOML parsing (Python 3.11+)",
            "ssl": "HTTPS support",
        }
        for mod, desc in optional_deps.items():
            try:
                __import__(mod)
            except ImportError:
                issues.append(f"{mod} ({desc}) not available")
        if issues:
            return DiagnosticResult(
                "dependencies", "info",
                f"Optional dependencies: {'; '.join(issues)}",
                "info"
            )
        return DiagnosticResult("dependencies", "pass", "All dependencies available", "info")

    def _check_permissions(self, auto_repair: bool) -> DiagnosticResult:
        test_file = DATA_DIR / ".write_test"
        try:
            test_file.write_text("test", encoding="utf-8")
            test_file.unlink()
            return DiagnosticResult("permissions", "pass", "Write permissions OK", "info")
        except Exception as e:
            return DiagnosticResult(
                "permissions", "fail",
                f"Cannot write to data directory: {e}",
                "critical", "Fix directory permissions"
            )

    def _check_plugins_dir(self, auto_repair: bool) -> DiagnosticResult:
        plugins_dir = Path(cfg.get("plugins", "directory", str(PLUGINS_DIR)))
        count = 0
        errors = []
        if plugins_dir.exists():
            for p in plugins_dir.glob("*.py"):
                if p.name.startswith("_"):
                    continue
                count += 1
                try:
                    content = p.read_text(encoding="utf-8")
                    compile(content, str(p), "exec")
                except SyntaxError as e:
                    errors.append(f"{p.name}: SyntaxError line {e.lineno}")
        if errors:
            return DiagnosticResult(
                "plugins", "warning",
                f"{count} plugins, {len(errors)} with errors: {'; '.join(errors)}",
                "warning"
            )
        return DiagnosticResult("plugins", "pass", f"{count} plugin(s) OK", "info")

    def get_last_results(self) -> list[dict]:
        with self._lock:
            return [r.to_dict() for r in self._results]

    def get_system_info(self) -> dict:
        return {
            "profile": self._profile.to_dict(),
            "diagnostics": self.get_last_results(),
            "last_run": self._last_run,
        }


diagnostics = DiagnosticsEngine()
