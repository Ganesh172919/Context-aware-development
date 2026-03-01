"""Runtime safety guards: infinite loop detection, resource exhaustion prevention, deadlock avoidance, and failure containment."""

import os
import sys
import time
import signal
import threading
import traceback
import functools
from typing import Any, Callable, Optional
from collections import defaultdict


class ExecutionGuard:
    __slots__ = ("_timeout", "_max_memory_mb", "_max_output_bytes", "_max_recursion")

    def __init__(self, timeout: float = 30.0, max_memory_mb: int = 1024,
                 max_output_bytes: int = 10 * 1024 * 1024, max_recursion: int = 500):
        self._timeout = timeout
        self._max_memory_mb = max_memory_mb
        self._max_output_bytes = max_output_bytes
        self._max_recursion = max_recursion

    def run_with_timeout(self, func: Callable, args: tuple = (), kwargs: dict = None,
                         timeout: float = 0) -> dict:
        timeout = timeout or self._timeout
        result = {"value": None, "error": None, "timed_out": False, "duration_ms": 0}
        exception_holder = [None]
        value_holder = [None]

        def target():
            try:
                old_limit = sys.getrecursionlimit()
                sys.setrecursionlimit(self._max_recursion)
                try:
                    value_holder[0] = func(*args, **(kwargs or {}))
                finally:
                    sys.setrecursionlimit(old_limit)
            except Exception as e:
                exception_holder[0] = e

        start = time.time()
        thread = threading.Thread(target=target, daemon=True)
        thread.start()
        thread.join(timeout)
        elapsed = (time.time() - start) * 1000
        result["duration_ms"] = round(elapsed, 1)

        if thread.is_alive():
            result["timed_out"] = True
            result["error"] = f"Execution timed out after {timeout}s"
        elif exception_holder[0]:
            result["error"] = str(exception_holder[0])
        else:
            result["value"] = value_holder[0]
        return result


class LoopDetector:
    __slots__ = ("_counters", "_lock", "_max_iterations", "_window_seconds")

    def __init__(self, max_iterations: int = 100000, window_seconds: float = 60.0):
        self._counters: dict[str, list] = defaultdict(list)
        self._lock = threading.Lock()
        self._max_iterations = max_iterations
        self._window_seconds = window_seconds

    def tick(self, loop_id: str) -> bool:
        now = time.time()
        with self._lock:
            timestamps = self._counters[loop_id]
            cutoff = now - self._window_seconds
            while timestamps and timestamps[0] < cutoff:
                timestamps.pop(0)
            timestamps.append(now)
            if len(timestamps) > self._max_iterations:
                return False
        return True

    def reset(self, loop_id: str):
        with self._lock:
            self._counters.pop(loop_id, None)

    def get_stats(self) -> dict:
        with self._lock:
            return {
                k: len(v) for k, v in self._counters.items()
            }


class ResourceMonitor:
    __slots__ = ("_limits", "_lock", "_violations")

    def __init__(self):
        self._limits = {
            "max_memory_mb": 1024,
            "max_threads": 100,
            "max_open_files": 500,
            "max_connections": 50,
        }
        self._lock = threading.Lock()
        self._violations: list[dict] = []

    def check_memory(self) -> tuple[bool, float]:
        current = self._get_memory_mb()
        safe = current < self._limits["max_memory_mb"]
        if not safe:
            self._record_violation("memory", current, self._limits["max_memory_mb"])
        return safe, current

    def check_threads(self) -> tuple[bool, int]:
        count = threading.active_count()
        safe = count < self._limits["max_threads"]
        if not safe:
            self._record_violation("threads", count, self._limits["max_threads"])
        return safe, count

    def check_all(self) -> dict:
        mem_ok, mem_val = self.check_memory()
        thr_ok, thr_val = self.check_threads()
        return {
            "healthy": mem_ok and thr_ok,
            "memory": {"ok": mem_ok, "current_mb": round(mem_val, 1),
                        "limit_mb": self._limits["max_memory_mb"]},
            "threads": {"ok": thr_ok, "current": thr_val,
                         "limit": self._limits["max_threads"]},
            "violations": len(self._violations),
        }

    def _record_violation(self, resource: str, current: Any, limit: Any):
        with self._lock:
            self._violations.append({
                "resource": resource, "current": current,
                "limit": limit, "timestamp": time.time(),
            })
            if len(self._violations) > 1000:
                self._violations = self._violations[-500:]

    def get_violations(self, limit: int = 50) -> list[dict]:
        with self._lock:
            return self._violations[-limit:]

    @staticmethod
    def _get_memory_mb() -> float:
        try:
            if sys.platform == "win32":
                import ctypes
                class PMC(ctypes.Structure):
                    _fields_ = [
                        ("cb", ctypes.c_ulong), ("pf", ctypes.c_ulong),
                        ("peak_ws", ctypes.c_size_t), ("ws", ctypes.c_size_t),
                        ("qp_paged", ctypes.c_size_t), ("q_paged", ctypes.c_size_t),
                        ("qp_nonpaged", ctypes.c_size_t), ("q_nonpaged", ctypes.c_size_t),
                        ("pf_usage", ctypes.c_size_t), ("peak_pf", ctypes.c_size_t),
                    ]
                pmc = PMC()
                pmc.cb = ctypes.sizeof(PMC)
                h = ctypes.windll.kernel32.GetCurrentProcess()
                ctypes.windll.psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb)
                return pmc.ws / (1024 * 1024)
            else:
                with open(f"/proc/{os.getpid()}/status") as f:
                    for ln in f:
                        if ln.startswith("VmRSS:"):
                            return int(ln.split()[1]) / 1024
        except Exception:
            pass
        return 0.0


class FailureContainment:
    __slots__ = ("_subsystems", "_lock", "_circuit_breakers")

    def __init__(self):
        self._subsystems: dict[str, dict] = {}
        self._lock = threading.Lock()
        self._circuit_breakers: dict[str, dict] = {}

    def register_subsystem(self, name: str):
        with self._lock:
            self._subsystems[name] = {
                "status": "healthy", "failures": 0,
                "last_failure": None, "last_error": None, "recovered": 0,
            }
            self._circuit_breakers[name] = {
                "state": "closed", "failure_threshold": 5,
                "recovery_timeout": 30.0, "last_failure_time": 0.0,
                "half_open_attempts": 0,
            }

    def record_failure(self, name: str, error: str):
        with self._lock:
            if name not in self._subsystems:
                self.register_subsystem(name)
            sub = self._subsystems[name]
            sub["failures"] += 1
            sub["last_failure"] = time.time()
            sub["last_error"] = error
            sub["status"] = "degraded"
            cb = self._circuit_breakers[name]
            cb["last_failure_time"] = time.time()
            if sub["failures"] >= cb["failure_threshold"]:
                cb["state"] = "open"
                sub["status"] = "failed"

    def record_success(self, name: str):
        with self._lock:
            if name not in self._subsystems:
                self.register_subsystem(name)
            sub = self._subsystems[name]
            cb = self._circuit_breakers[name]
            if cb["state"] == "half_open":
                cb["state"] = "closed"
                sub["failures"] = 0
                sub["status"] = "healthy"
                sub["recovered"] += 1
            elif cb["state"] == "closed":
                sub["status"] = "healthy"

    def can_execute(self, name: str) -> bool:
        with self._lock:
            if name not in self._circuit_breakers:
                return True
            cb = self._circuit_breakers[name]
            if cb["state"] == "closed":
                return True
            if cb["state"] == "open":
                elapsed = time.time() - cb["last_failure_time"]
                if elapsed >= cb["recovery_timeout"]:
                    cb["state"] = "half_open"
                    cb["half_open_attempts"] = 0
                    return True
                return False
            if cb["state"] == "half_open":
                cb["half_open_attempts"] += 1
                return cb["half_open_attempts"] <= 3
        return True

    def get_status(self) -> dict:
        with self._lock:
            return {
                "subsystems": {k: dict(v) for k, v in self._subsystems.items()},
                "circuit_breakers": {k: dict(v) for k, v in self._circuit_breakers.items()},
            }

    def reset_subsystem(self, name: str):
        with self._lock:
            if name in self._subsystems:
                self._subsystems[name] = {
                    "status": "healthy", "failures": 0,
                    "last_failure": None, "last_error": None, "recovered": 0,
                }
            if name in self._circuit_breakers:
                self._circuit_breakers[name]["state"] = "closed"
                self._circuit_breakers[name]["last_failure_time"] = 0.0


class StateRollback:
    __slots__ = ("_snapshots", "_lock", "_max_snapshots")

    def __init__(self, max_snapshots: int = 20):
        self._snapshots: list[tuple[float, str, dict]] = []
        self._lock = threading.Lock()
        self._max_snapshots = max_snapshots

    def save_snapshot(self, label: str, state: dict):
        with self._lock:
            self._snapshots.append((time.time(), label, state.copy()))
            if len(self._snapshots) > self._max_snapshots:
                self._snapshots = self._snapshots[-self._max_snapshots:]

    def rollback(self, label: str = "") -> Optional[dict]:
        with self._lock:
            if not self._snapshots:
                return None
            if label:
                for i in range(len(self._snapshots) - 1, -1, -1):
                    if self._snapshots[i][1] == label:
                        state = self._snapshots[i][2]
                        self._snapshots = self._snapshots[:i]
                        return state
                return None
            ts, lbl, state = self._snapshots.pop()
            return state

    def list_snapshots(self) -> list[dict]:
        with self._lock:
            return [{"timestamp": ts, "label": lbl} for ts, lbl, _ in self._snapshots]


def safe_execute(func: Callable, fallback: Any = None, subsystem: str = ""):
    def decorator(f: Callable) -> Callable:
        @functools.wraps(f)
        def wrapper(*args, **kwargs):
            try:
                return f(*args, **kwargs)
            except Exception as e:
                if subsystem:
                    containment.record_failure(subsystem, str(e))
                return fallback
        return wrapper
    if callable(func):
        @functools.wraps(func)
        def direct_wrapper(*args, **kwargs):
            try:
                return func(*args, **kwargs)
            except Exception:
                return fallback
        return direct_wrapper
    return decorator


guard = ExecutionGuard()
loop_detector = LoopDetector()
resource_monitor = ResourceMonitor()
containment = FailureContainment()
state_rollback = StateRollback()
