"""Session management, rate limiting, and usage metering."""

import time
import uuid
import threading
import json
from typing import Any, Optional
from config import cfg
import database as db


class SessionManager:
    __slots__ = ("_sessions", "_lock")

    def __init__(self):
        self._sessions: dict[str, dict] = {}
        self._lock = threading.Lock()

    def get_or_create(self, session_id: Optional[str] = None) -> dict:
        sid = session_id or str(uuid.uuid4())
        with self._lock:
            if sid in self._sessions:
                self._sessions[sid]["last_active"] = time.time()
                return self._sessions[sid]
            session = {
                "id": sid,
                "created_at": time.time(),
                "last_active": time.time(),
                "request_count": 0,
                "preferences": {},
            }
            self._sessions[sid] = session
            db.create_session(sid)
            return session

    def touch(self, session_id: str):
        with self._lock:
            if session_id in self._sessions:
                self._sessions[session_id]["last_active"] = time.time()
                self._sessions[session_id]["request_count"] += 1

    def get_preferences(self, session_id: str) -> dict:
        with self._lock:
            s = self._sessions.get(session_id)
            if s:
                return s.get("preferences", {})
        row = db.get_session(session_id)
        if row:
            return json.loads(row.get("preferences", "{}"))
        return {}

    def set_preference(self, session_id: str, key: str, value: Any):
        with self._lock:
            if session_id in self._sessions:
                self._sessions[session_id].setdefault("preferences", {})[key] = value

    def cleanup_expired(self):
        ttl = cfg.get("session", "ttl_seconds", 86400)
        max_sessions = cfg.get("session", "max_sessions", 1000)
        cutoff = time.time() - ttl
        with self._lock:
            expired = [k for k, v in self._sessions.items() if v["last_active"] < cutoff]
            for k in expired:
                del self._sessions[k]
            if len(self._sessions) > max_sessions:
                sorted_sessions = sorted(self._sessions.items(), key=lambda x: x[1]["last_active"])
                excess = len(self._sessions) - max_sessions
                for k, _ in sorted_sessions[:excess]:
                    del self._sessions[k]

    def active_count(self) -> int:
        with self._lock:
            return len(self._sessions)

    def all_sessions(self) -> list[dict]:
        with self._lock:
            return list(self._sessions.values())


class RateLimiter:
    __slots__ = ("_buckets", "_lock")

    def __init__(self):
        self._buckets: dict[str, dict] = {}
        self._lock = threading.Lock()

    def check(self, key: str, feature: str = "default") -> tuple[bool, dict]:
        if not cfg.get("rate_limiting", "enabled", True):
            return True, {"allowed": True, "remaining": -1}
        per_feature = cfg.get("rate_limiting", "per_feature", {})
        rpm = per_feature.get(feature, cfg.get("rate_limiting", "default_rpm", 60))
        burst = cfg.get("rate_limiting", "default_burst", 10)
        bucket_key = f"{key}:{feature}"
        now = time.time()
        with self._lock:
            if bucket_key not in self._buckets:
                self._buckets[bucket_key] = {
                    "tokens": burst,
                    "last_refill": now,
                    "rate": rpm / 60.0,
                    "max_tokens": burst,
                }
            bucket = self._buckets[bucket_key]
            elapsed = now - bucket["last_refill"]
            bucket["tokens"] = min(bucket["max_tokens"], bucket["tokens"] + elapsed * bucket["rate"])
            bucket["last_refill"] = now
            if bucket["tokens"] >= 1:
                bucket["tokens"] -= 1
                return True, {
                    "allowed": True,
                    "remaining": int(bucket["tokens"]),
                    "limit": rpm,
                    "reset_ms": int((1.0 / bucket["rate"]) * 1000) if bucket["rate"] > 0 else 0,
                }
            retry_after = (1.0 - bucket["tokens"]) / bucket["rate"] if bucket["rate"] > 0 else 60
            return False, {
                "allowed": False,
                "remaining": 0,
                "limit": rpm,
                "retry_after_ms": int(retry_after * 1000),
            }


class UsageMeter:
    __slots__ = ("_counters", "_lock", "_persist_thread")

    def __init__(self):
        self._counters: dict[str, dict] = {}
        self._lock = threading.Lock()
        self._persist_thread: Optional[threading.Thread] = None

    def record(self, session_id: Optional[str], feature: str, tokens_in: int = 0,
               tokens_out: int = 0, duration_ms: float = 0, status: str = "success"):
        if not cfg.get("metering", "enabled", True):
            return
        key = session_id or "anonymous"
        with self._lock:
            if key not in self._counters:
                self._counters[key] = {
                    "total_requests": 0,
                    "total_tokens_in": 0,
                    "total_tokens_out": 0,
                    "total_duration_ms": 0,
                    "features": {},
                    "errors": 0,
                }
            c = self._counters[key]
            c["total_requests"] += 1
            c["total_tokens_in"] += tokens_in
            c["total_tokens_out"] += tokens_out
            c["total_duration_ms"] += duration_ms
            if status != "success":
                c["errors"] += 1
            if feature not in c["features"]:
                c["features"][feature] = {"count": 0, "tokens_in": 0, "tokens_out": 0, "duration_ms": 0}
            f = c["features"][feature]
            f["count"] += 1
            f["tokens_in"] += tokens_in
            f["tokens_out"] += tokens_out
            f["duration_ms"] += duration_ms
        db.record_metric(session_id, feature, tokens_in, tokens_out, duration_ms, status)

    def get_session_usage(self, session_id: str) -> dict:
        with self._lock:
            return self._counters.get(session_id, {
                "total_requests": 0,
                "total_tokens_in": 0,
                "total_tokens_out": 0,
                "total_duration_ms": 0,
                "features": {},
                "errors": 0,
            })

    def get_global_usage(self) -> dict:
        with self._lock:
            totals = {
                "total_requests": 0,
                "total_tokens_in": 0,
                "total_tokens_out": 0,
                "total_duration_ms": 0,
                "sessions": len(self._counters),
                "errors": 0,
            }
            for c in self._counters.values():
                totals["total_requests"] += c["total_requests"]
                totals["total_tokens_in"] += c["total_tokens_in"]
                totals["total_tokens_out"] += c["total_tokens_out"]
                totals["total_duration_ms"] += c["total_duration_ms"]
                totals["errors"] += c["errors"]
            return totals

    def start_persist_loop(self):
        if self._persist_thread and self._persist_thread.is_alive():
            return
        self._persist_thread = threading.Thread(target=self._persist_loop, daemon=True)
        self._persist_thread.start()

    def _persist_loop(self):
        interval = cfg.get("metering", "persist_interval_seconds", 30)
        while True:
            time.sleep(interval)
            with self._lock:
                snapshot = json.dumps({
                    "counters": {k: v for k, v in self._counters.items()},
                    "timestamp": time.time(),
                })
            db.save_memory("usage_snapshot", snapshot, "metering")


sessions = SessionManager()
rate_limiter = RateLimiter()
meter = UsageMeter()
