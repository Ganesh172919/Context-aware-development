"""Performance optimizer with cache management, adaptive batching, and slow path detection."""

import os
import sys
import time
import threading
import functools
from typing import Any, Callable, Optional
from collections import OrderedDict


class LRUCache:
    __slots__ = ("_capacity", "_cache", "_lock", "_hits", "_misses", "_ttl")

    def __init__(self, capacity: int = 256, ttl: float = 300.0):
        self._capacity = capacity
        self._cache: OrderedDict[str, tuple[float, Any]] = OrderedDict()
        self._lock = threading.Lock()
        self._hits = 0
        self._misses = 0
        self._ttl = ttl

    def get(self, key: str) -> Optional[Any]:
        with self._lock:
            if key in self._cache:
                ts, val = self._cache[key]
                if self._ttl > 0 and (time.time() - ts) > self._ttl:
                    del self._cache[key]
                    self._misses += 1
                    return None
                self._cache.move_to_end(key)
                self._hits += 1
                return val
            self._misses += 1
            return None

    def put(self, key: str, value: Any):
        with self._lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                self._cache[key] = (time.time(), value)
            else:
                if len(self._cache) >= self._capacity:
                    self._cache.popitem(last=False)
                self._cache[key] = (time.time(), value)

    def invalidate(self, key: str):
        with self._lock:
            self._cache.pop(key, None)

    def clear(self):
        with self._lock:
            self._cache.clear()
            self._hits = 0
            self._misses = 0

    def evict_expired(self) -> int:
        now = time.time()
        evicted = 0
        with self._lock:
            keys_to_remove = []
            for k, (ts, _) in self._cache.items():
                if (now - ts) > self._ttl:
                    keys_to_remove.append(k)
            for k in keys_to_remove:
                del self._cache[k]
                evicted += 1
        return evicted

    @property
    def stats(self) -> dict:
        with self._lock:
            total = self._hits + self._misses
            return {
                "size": len(self._cache),
                "capacity": self._capacity,
                "hits": self._hits,
                "misses": self._misses,
                "hit_rate": round(self._hits / total, 4) if total > 0 else 0.0,
            }


class PerformanceTracker:
    __slots__ = ("_timings", "_lock", "_max_entries")

    def __init__(self, max_entries: int = 1000):
        self._timings: dict[str, list[float]] = {}
        self._lock = threading.Lock()
        self._max_entries = max_entries

    def record(self, name: str, duration_ms: float):
        with self._lock:
            if name not in self._timings:
                self._timings[name] = []
            entries = self._timings[name]
            entries.append(duration_ms)
            if len(entries) > self._max_entries:
                self._timings[name] = entries[-self._max_entries:]

    def get_stats(self, name: str) -> dict:
        with self._lock:
            entries = self._timings.get(name, [])
            if not entries:
                return {"count": 0, "avg_ms": 0, "min_ms": 0, "max_ms": 0, "p50_ms": 0, "p95_ms": 0, "p99_ms": 0}
            sorted_e = sorted(entries)
            n = len(sorted_e)
            return {
                "count": n,
                "avg_ms": round(sum(sorted_e) / n, 2),
                "min_ms": round(sorted_e[0], 2),
                "max_ms": round(sorted_e[-1], 2),
                "p50_ms": round(sorted_e[n // 2], 2),
                "p95_ms": round(sorted_e[int(n * 0.95)], 2) if n >= 20 else round(sorted_e[-1], 2),
                "p99_ms": round(sorted_e[int(n * 0.99)], 2) if n >= 100 else round(sorted_e[-1], 2),
            }

    def get_all_stats(self) -> dict:
        with self._lock:
            names = list(self._timings.keys())
        return {name: self.get_stats(name) for name in names}

    def get_slow_paths(self, threshold_ms: float = 1000.0) -> list[dict]:
        all_stats = self.get_all_stats()
        slow = []
        for name, stats in all_stats.items():
            if stats["p95_ms"] > threshold_ms:
                slow.append({"name": name, **stats})
        slow.sort(key=lambda x: x["p95_ms"], reverse=True)
        return slow


class AdaptiveBatcher:
    __slots__ = ("_min_batch", "_max_batch", "_current_batch", "_lock",
                 "_last_latency", "_target_latency_ms")

    def __init__(self, min_batch: int = 1, max_batch: int = 64, target_latency_ms: float = 100.0):
        self._min_batch = min_batch
        self._max_batch = max_batch
        self._current_batch = min_batch
        self._lock = threading.Lock()
        self._last_latency = 0.0
        self._target_latency_ms = target_latency_ms

    def adapt(self, latency_ms: float):
        with self._lock:
            self._last_latency = latency_ms
            if latency_ms < self._target_latency_ms * 0.5:
                self._current_batch = min(self._current_batch * 2, self._max_batch)
            elif latency_ms > self._target_latency_ms * 1.5:
                self._current_batch = max(self._current_batch // 2, self._min_batch)

    @property
    def batch_size(self) -> int:
        with self._lock:
            return self._current_batch

    @property
    def info(self) -> dict:
        with self._lock:
            return {
                "current_batch": self._current_batch,
                "min_batch": self._min_batch,
                "max_batch": self._max_batch,
                "last_latency_ms": self._last_latency,
                "target_latency_ms": self._target_latency_ms,
            }


class MemoryPressureMonitor:
    __slots__ = ("_threshold_mb", "_lock", "_last_check", "_under_pressure")

    def __init__(self, threshold_mb: int = 512):
        self._threshold_mb = threshold_mb
        self._lock = threading.Lock()
        self._last_check = 0.0
        self._under_pressure = False

    def check(self) -> bool:
        now = time.time()
        with self._lock:
            if now - self._last_check < 5.0:
                return self._under_pressure
            self._last_check = now
        current_mb = self._get_process_memory_mb()
        with self._lock:
            self._under_pressure = current_mb > self._threshold_mb
            return self._under_pressure

    @staticmethod
    def _get_process_memory_mb() -> float:
        try:
            if sys.platform == "win32":
                import ctypes
                class PMC(ctypes.Structure):
                    _fields_ = [
                        ("cb", ctypes.c_ulong), ("PageFaultCount", ctypes.c_ulong),
                        ("PeakWorkingSetSize", ctypes.c_size_t),
                        ("WorkingSetSize", ctypes.c_size_t),
                        ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                        ("QuotaPagedPoolUsage", ctypes.c_size_t),
                        ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                        ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                        ("PagefileUsage", ctypes.c_size_t),
                        ("PeakPagefileUsage", ctypes.c_size_t),
                    ]
                pmc = PMC()
                pmc.cb = ctypes.sizeof(PMC)
                handle = ctypes.windll.kernel32.GetCurrentProcess()
                ctypes.windll.psapi.GetProcessMemoryInfo(handle, ctypes.byref(pmc), pmc.cb)
                return pmc.WorkingSetSize / (1024 * 1024)
            else:
                with open(f"/proc/{os.getpid()}/status") as f:
                    for line in f:
                        if line.startswith("VmRSS:"):
                            return int(line.split()[1]) / 1024
        except Exception:
            pass
        return 0.0

    @property
    def status(self) -> dict:
        return {
            "under_pressure": self._under_pressure,
            "threshold_mb": self._threshold_mb,
            "current_mb": round(self._get_process_memory_mb(), 1),
        }


class PerformanceOptimizer:
    __slots__ = ("cache", "tracker", "batcher", "memory_monitor", "_gc_thread")

    def __init__(self):
        self.cache = LRUCache(capacity=512, ttl=600.0)
        self.tracker = PerformanceTracker()
        self.batcher = AdaptiveBatcher()
        self.memory_monitor = MemoryPressureMonitor()
        self._gc_thread: Optional[threading.Thread] = None

    def start_gc_loop(self):
        if self._gc_thread and self._gc_thread.is_alive():
            return
        self._gc_thread = threading.Thread(target=self._gc_loop, daemon=True)
        self._gc_thread.start()

    def _gc_loop(self):
        while True:
            time.sleep(60)
            try:
                self.cache.evict_expired()
                if self.memory_monitor.check():
                    self.cache.clear()
            except Exception:
                pass

    def timed(self, name: str):
        def decorator(func: Callable) -> Callable:
            @functools.wraps(func)
            def wrapper(*args, **kwargs):
                start = time.time()
                try:
                    return func(*args, **kwargs)
                finally:
                    elapsed = (time.time() - start) * 1000
                    self.tracker.record(name, elapsed)
            return wrapper
        return decorator

    def cached(self, key_prefix: str, ttl: float = 0):
        def decorator(func: Callable) -> Callable:
            @functools.wraps(func)
            def wrapper(*args, **kwargs):
                cache_key = f"{key_prefix}:{hash((args, tuple(sorted(kwargs.items()))))}"
                cached_val = self.cache.get(cache_key)
                if cached_val is not None:
                    return cached_val
                result = func(*args, **kwargs)
                self.cache.put(cache_key, result)
                return result
            return wrapper
        return decorator

    def get_report(self) -> dict:
        return {
            "cache": self.cache.stats,
            "performance": self.tracker.get_all_stats(),
            "slow_paths": self.tracker.get_slow_paths(),
            "batching": self.batcher.info,
            "memory": self.memory_monitor.status,
        }


perf = PerformanceOptimizer()
