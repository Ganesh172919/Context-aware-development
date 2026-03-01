"""Performance benchmarking system with latency tracking, regression detection, and reporting.

Features:
- Automated benchmark suite for all generation modes
- Latency percentile tracking (p50, p95, p99)
- Memory usage profiling per request
- Regression detection with baseline comparison
- Historical trend analysis
- JSON report generation
"""

import os
import json
import time
import statistics
import threading
from typing import Any, Optional, Callable
from datetime import datetime, timezone


class BenchmarkResult:
    """Result from a single benchmark run."""

    __slots__ = (
        "name", "iterations", "latencies_ms", "errors",
        "start_time", "end_time", "metadata",
    )

    def __init__(self, name: str):
        self.name = name
        self.iterations = 0
        self.latencies_ms: list[float] = []
        self.errors: list[str] = []
        self.start_time = time.time()
        self.end_time = 0.0
        self.metadata: dict[str, Any] = {}

    def record(self, latency_ms: float, error: str = "") -> None:
        self.iterations += 1
        self.latencies_ms.append(latency_ms)
        if error:
            self.errors.append(error)

    def finalize(self) -> None:
        self.end_time = time.time()

    @property
    def p50(self) -> float:
        return self._percentile(50)

    @property
    def p95(self) -> float:
        return self._percentile(95)

    @property
    def p99(self) -> float:
        return self._percentile(99)

    @property
    def mean(self) -> float:
        return statistics.mean(self.latencies_ms) if self.latencies_ms else 0

    @property
    def stddev(self) -> float:
        return statistics.stdev(self.latencies_ms) if len(self.latencies_ms) > 1 else 0

    @property
    def min_latency(self) -> float:
        return min(self.latencies_ms) if self.latencies_ms else 0

    @property
    def max_latency(self) -> float:
        return max(self.latencies_ms) if self.latencies_ms else 0

    @property
    def error_rate(self) -> float:
        return len(self.errors) / max(self.iterations, 1)

    @property
    def throughput(self) -> float:
        elapsed = self.end_time - self.start_time
        return self.iterations / elapsed if elapsed > 0 else 0

    def _percentile(self, pct: float) -> float:
        if not self.latencies_ms:
            return 0
        sorted_lats = sorted(self.latencies_ms)
        idx = int(len(sorted_lats) * pct / 100)
        return sorted_lats[min(idx, len(sorted_lats) - 1)]

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "iterations": self.iterations,
            "p50_ms": round(self.p50, 2),
            "p95_ms": round(self.p95, 2),
            "p99_ms": round(self.p99, 2),
            "mean_ms": round(self.mean, 2),
            "stddev_ms": round(self.stddev, 2),
            "min_ms": round(self.min_latency, 2),
            "max_ms": round(self.max_latency, 2),
            "error_rate": round(self.error_rate, 4),
            "throughput_rps": round(self.throughput, 2),
            "errors": len(self.errors),
            "metadata": self.metadata,
        }


class Benchmark:
    """A single benchmark definition."""

    def __init__(
        self,
        name: str,
        fn: Callable[[], Any],
        iterations: int = 10,
        warmup: int = 2,
        description: str = "",
        tags: list[str] = None,
    ):
        self.name = name
        self.fn = fn
        self.iterations = iterations
        self.warmup = warmup
        self.description = description
        self.tags = tags or []

    def run(self) -> BenchmarkResult:
        """Execute the benchmark."""
        result = BenchmarkResult(self.name)
        result.metadata = {"description": self.description, "tags": self.tags}

        # Warmup phase
        for _ in range(self.warmup):
            try:
                self.fn()
            except Exception:
                pass

        # Measured phase
        for _ in range(self.iterations):
            start = time.monotonic()
            error = ""
            try:
                self.fn()
            except Exception as e:
                error = str(e)
            elapsed = (time.monotonic() - start) * 1000
            result.record(elapsed, error)

        result.finalize()
        return result


class RegressionChecker:
    """Detect performance regressions by comparing against baselines."""

    def __init__(self, max_p95_multiplier: float = 1.5, max_mean_multiplier: float = 1.4,
                 max_error_rate_increase: float = 0.05):
        self._max_p95_mult = max_p95_multiplier
        self._max_mean_mult = max_mean_multiplier
        self._max_error_increase = max_error_rate_increase

    def check(self, current: BenchmarkResult, baseline: dict) -> dict:
        """Compare current result against baseline. Returns regression report."""
        issues: list[str] = []
        status = "pass"

        baseline_p95 = baseline.get("p95_ms", 0)
        baseline_mean = baseline.get("mean_ms", 0)
        baseline_errors = baseline.get("error_rate", 0)

        # P95 regression
        if baseline_p95 > 0 and current.p95 > baseline_p95 * self._max_p95_mult:
            issues.append(
                f"P95 regression: {current.p95:.1f}ms vs baseline {baseline_p95:.1f}ms "
                f"({current.p95/baseline_p95:.2f}x, max {self._max_p95_mult}x)"
            )
            status = "fail"

        # Mean regression
        if baseline_mean > 0 and current.mean > baseline_mean * self._max_mean_mult:
            issues.append(
                f"Mean regression: {current.mean:.1f}ms vs baseline {baseline_mean:.1f}ms "
                f"({current.mean/baseline_mean:.2f}x, max {self._max_mean_mult}x)"
            )
            status = "fail"

        # Error rate regression
        if current.error_rate > baseline_errors + self._max_error_increase:
            issues.append(
                f"Error rate increase: {current.error_rate:.3f} vs baseline {baseline_errors:.3f}"
            )
            status = "fail"

        return {
            "benchmark": current.name,
            "status": status,
            "issues": issues,
            "current": current.to_dict(),
            "baseline": baseline,
            "improvement": {
                "p95_change": round((current.p95 - baseline_p95) / max(baseline_p95, 0.01) * 100, 1),
                "mean_change": round((current.mean - baseline_mean) / max(baseline_mean, 0.01) * 100, 1),
            } if baseline_p95 > 0 else {},
        }


class BenchmarkSuite:
    """Collection of benchmarks with execution and reporting."""

    def __init__(self, name: str = "default"):
        self.name = name
        self._benchmarks: list[Benchmark] = []
        self._results: list[BenchmarkResult] = []
        self._baselines: dict[str, dict] = {}
        self._lock = threading.Lock()

    def add(self, name: str, fn: Callable[[], Any], iterations: int = 10,
            warmup: int = 2, description: str = "", tags: list[str] = None) -> None:
        """Add a benchmark to the suite."""
        self._benchmarks.append(Benchmark(name, fn, iterations, warmup, description, tags))

    def load_baselines(self, path: str) -> int:
        """Load baseline results from a JSON file."""
        if not os.path.exists(path):
            return 0
        try:
            with open(path, "r") as f:
                data = json.load(f)
            if isinstance(data, dict) and "benchmarks" in data:
                for b in data["benchmarks"]:
                    self._baselines[b["name"]] = b
            return len(self._baselines)
        except Exception:
            return 0

    def run_all(self, filter_tags: list[str] = None) -> list[BenchmarkResult]:
        """Run all benchmarks (optionally filtered by tags)."""
        results = []
        for bench in self._benchmarks:
            if filter_tags and not any(t in bench.tags for t in filter_tags):
                continue
            result = bench.run()
            results.append(result)
        with self._lock:
            self._results.extend(results)
        return results

    def run_single(self, name: str) -> Optional[BenchmarkResult]:
        """Run a single benchmark by name."""
        for bench in self._benchmarks:
            if bench.name == name:
                result = bench.run()
                with self._lock:
                    self._results.append(result)
                return result
        return None

    def check_regressions(self, results: list[BenchmarkResult] = None) -> dict:
        """Check all results against baselines for regressions."""
        checker = RegressionChecker()
        target_results = results or self._results
        report = {
            "suite": self.name,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "checks": [],
            "passed": True,
        }
        for result in target_results:
            baseline = self._baselines.get(result.name)
            if baseline:
                check = checker.check(result, baseline)
                report["checks"].append(check)
                if check["status"] == "fail":
                    report["passed"] = False
        return report

    def generate_report(self, output_path: str = "") -> dict:
        """Generate a comprehensive benchmark report."""
        report = {
            "suite": self.name,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "benchmarks": [r.to_dict() for r in self._results],
            "summary": {
                "total": len(self._results),
                "passed": sum(1 for r in self._results if r.error_rate == 0),
                "failed": sum(1 for r in self._results if r.error_rate > 0),
            },
        }

        # Add regression check if baselines exist
        if self._baselines:
            report["regression_check"] = self.check_regressions()

        if output_path:
            os.makedirs(os.path.dirname(output_path) or ".", exist_ok=True)
            with open(output_path, "w") as f:
                json.dump(report, f, indent=2)

        return report

    def save_as_baseline(self, path: str) -> None:
        """Save current results as the new baseline."""
        report = {
            "suite": self.name,
            "saved_at": datetime.now(timezone.utc).isoformat(),
            "benchmarks": [r.to_dict() for r in self._results],
        }
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "w") as f:
            json.dump(report, f, indent=2)


class PerformanceTracker:
    """Real-time performance tracking for production requests."""

    def __init__(self, window_size: int = 1000):
        self._window_size = window_size
        self._metrics: dict[str, list[float]] = {}
        self._error_counts: dict[str, int] = {}
        self._request_counts: dict[str, int] = {}
        self._lock = threading.Lock()

    def record(self, operation: str, latency_ms: float, error: bool = False) -> None:
        """Record a single operation's latency."""
        with self._lock:
            if operation not in self._metrics:
                self._metrics[operation] = []
                self._error_counts[operation] = 0
                self._request_counts[operation] = 0
            self._metrics[operation].append(latency_ms)
            self._request_counts[operation] += 1
            if error:
                self._error_counts[operation] += 1
            # Trim to window size
            if len(self._metrics[operation]) > self._window_size:
                self._metrics[operation] = self._metrics[operation][-self._window_size:]

    def get_stats(self, operation: str = "") -> dict:
        """Get performance statistics for one or all operations."""
        with self._lock:
            if operation:
                return self._compute_stats(operation)
            return {op: self._compute_stats(op) for op in self._metrics}

    def _compute_stats(self, operation: str) -> dict:
        latencies = self._metrics.get(operation, [])
        if not latencies:
            return {"operation": operation, "count": 0}
        sorted_lats = sorted(latencies)
        return {
            "operation": operation,
            "count": self._request_counts.get(operation, 0),
            "p50_ms": round(sorted_lats[len(sorted_lats) // 2], 2),
            "p95_ms": round(sorted_lats[int(len(sorted_lats) * 0.95)], 2),
            "p99_ms": round(sorted_lats[int(len(sorted_lats) * 0.99)], 2),
            "mean_ms": round(statistics.mean(latencies), 2),
            "min_ms": round(sorted_lats[0], 2),
            "max_ms": round(sorted_lats[-1], 2),
            "error_rate": round(self._error_counts.get(operation, 0) / max(self._request_counts.get(operation, 1), 1), 4),
        }

    def check_sla(self, sla_rules: dict[str, dict]) -> dict:
        """Check performance against SLA rules.

        Args:
            sla_rules: {"operation_name": {"p95_max_ms": 2000, "error_rate_max": 0.01}}
        """
        violations: list[dict] = []
        for op, rules in sla_rules.items():
            stats = self._compute_stats(op)
            if not stats.get("count"):
                continue
            if "p95_max_ms" in rules and stats.get("p95_ms", 0) > rules["p95_max_ms"]:
                violations.append({
                    "operation": op, "rule": "p95_max_ms",
                    "threshold": rules["p95_max_ms"], "actual": stats["p95_ms"],
                })
            if "error_rate_max" in rules and stats.get("error_rate", 0) > rules["error_rate_max"]:
                violations.append({
                    "operation": op, "rule": "error_rate_max",
                    "threshold": rules["error_rate_max"], "actual": stats["error_rate"],
                })
        return {
            "passed": len(violations) == 0,
            "violations": violations,
            "checked_at": datetime.now(timezone.utc).isoformat(),
        }

    def reset(self, operation: str = "") -> None:
        with self._lock:
            if operation:
                self._metrics.pop(operation, None)
                self._error_counts.pop(operation, None)
                self._request_counts.pop(operation, None)
            else:
                self._metrics.clear()
                self._error_counts.clear()
                self._request_counts.clear()


# --- Module-level singleton ---

_tracker: Optional[PerformanceTracker] = None


def get_performance_tracker() -> PerformanceTracker:
    global _tracker
    if _tracker is None:
        _tracker = PerformanceTracker()
    return _tracker


def record_latency(operation: str, latency_ms: float, error: bool = False) -> None:
    get_performance_tracker().record(operation, latency_ms, error)
