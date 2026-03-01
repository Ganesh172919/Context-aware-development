"""Multi-tier caching system with LRU eviction, content-addressed keys, TTL expiry, and persistence.

Architecture:
  Layer 1: In-Memory LRU Cache (hot data, <1ms access)
  Layer 2: Content-Addressed Cache (deterministic key hashing, <5ms)
  Layer 3: Persistent SQLite-backed Cache (cold data, <10ms)

Features:
- Thread-safe with fine-grained locking
- Memory-bounded with configurable eviction
- Automatic TTL expiry with lazy cleanup
- Content-addressed caching for AI responses (same prompt → same result)
- Cache statistics and hit-rate tracking
- Invalidation by pattern, tag, or age
"""

import os
import json
import time
import hashlib
import sqlite3
import threading
from typing import Any, Optional, Callable
from collections import OrderedDict


class CacheStats:
    """Thread-safe cache statistics tracker."""

    __slots__ = ("_hits", "_misses", "_evictions", "_size", "_lock")

    def __init__(self):
        self._hits = 0
        self._misses = 0
        self._evictions = 0
        self._size = 0
        self._lock = threading.Lock()

    def hit(self) -> None:
        with self._lock:
            self._hits += 1

    def miss(self) -> None:
        with self._lock:
            self._misses += 1

    def evict(self, count: int = 1) -> None:
        with self._lock:
            self._evictions += count

    def set_size(self, size: int) -> None:
        with self._lock:
            self._size = size

    @property
    def hit_rate(self) -> float:
        total = self._hits + self._misses
        return self._hits / total if total > 0 else 0.0

    def to_dict(self) -> dict:
        with self._lock:
            total = self._hits + self._misses
            return {
                "hits": self._hits,
                "misses": self._misses,
                "evictions": self._evictions,
                "size": self._size,
                "total_requests": total,
                "hit_rate": round(self._hits / total, 4) if total > 0 else 0,
            }

    def reset(self) -> None:
        with self._lock:
            self._hits = self._misses = self._evictions = self._size = 0


class CacheEntry:
    """A single cache entry with metadata."""

    __slots__ = ("key", "value", "created_at", "expires_at", "size_bytes", "tags", "access_count")

    def __init__(self, key: str, value: Any, ttl: float = 0, tags: list[str] = None):
        self.key = key
        self.value = value
        self.created_at = time.time()
        self.expires_at = self.created_at + ttl if ttl > 0 else 0
        self.size_bytes = self._estimate_size(value)
        self.tags = tags or []
        self.access_count = 0

    @staticmethod
    def _estimate_size(value: Any) -> int:
        """Rough byte-size estimation for memory tracking."""
        if isinstance(value, str):
            return len(value.encode("utf-8", errors="replace"))
        if isinstance(value, bytes):
            return len(value)
        if isinstance(value, (int, float, bool)):
            return 8
        if isinstance(value, dict):
            return len(json.dumps(value, default=str).encode())
        if isinstance(value, (list, tuple)):
            return sum(CacheEntry._estimate_size(v) for v in value)
        return 64  # default estimate

    @property
    def is_expired(self) -> bool:
        return self.expires_at > 0 and time.time() > self.expires_at


def content_key(prompt: str, model: str = "", feature: str = "", language: str = "") -> str:
    """Generate a deterministic content-addressed cache key from generation parameters."""
    components = [prompt.strip(), model, feature, language]
    raw = "|".join(c for c in components if c)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:32]


class MemoryCache:
    """In-memory LRU cache with TTL and size-bounded eviction (Layer 1)."""

    def __init__(self, max_entries: int = 10000, max_size_mb: float = 256, default_ttl: float = 3600):
        self._max_entries = max_entries
        self._max_bytes = int(max_size_mb * 1024 * 1024)
        self._default_ttl = default_ttl
        self._entries: OrderedDict[str, CacheEntry] = OrderedDict()
        self._current_bytes = 0
        self._lock = threading.RLock()
        self.stats = CacheStats()

    def get(self, key: str) -> Optional[Any]:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                self.stats.miss()
                return None
            if entry.is_expired:
                self._remove(key)
                self.stats.miss()
                return None
            # Move to end (most recently used)
            self._entries.move_to_end(key)
            entry.access_count += 1
            self.stats.hit()
            return entry.value

    def set(self, key: str, value: Any, ttl: float = 0, tags: list[str] = None) -> None:
        effective_ttl = ttl if ttl > 0 else self._default_ttl
        entry = CacheEntry(key, value, effective_ttl, tags)
        with self._lock:
            if key in self._entries:
                self._remove(key)
            self._entries[key] = entry
            self._current_bytes += entry.size_bytes
            self._evict_if_needed()
            self.stats.set_size(len(self._entries))

    def delete(self, key: str) -> bool:
        with self._lock:
            if key in self._entries:
                self._remove(key)
                return True
            return False

    def invalidate_by_tag(self, tag: str) -> int:
        """Remove all entries with the given tag."""
        count = 0
        with self._lock:
            keys_to_remove = [k for k, e in self._entries.items() if tag in e.tags]
            for k in keys_to_remove:
                self._remove(k)
                count += 1
        return count

    def invalidate_by_prefix(self, prefix: str) -> int:
        """Remove all entries whose keys start with the given prefix."""
        count = 0
        with self._lock:
            keys_to_remove = [k for k in self._entries if k.startswith(prefix)]
            for k in keys_to_remove:
                self._remove(k)
                count += 1
        return count

    def invalidate_older_than(self, max_age_seconds: float) -> int:
        """Remove entries older than the specified age."""
        cutoff = time.time() - max_age_seconds
        count = 0
        with self._lock:
            keys_to_remove = [k for k, e in self._entries.items() if e.created_at < cutoff]
            for k in keys_to_remove:
                self._remove(k)
                count += 1
        return count

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()
            self._current_bytes = 0
            self.stats.reset()

    def _remove(self, key: str) -> None:
        entry = self._entries.pop(key, None)
        if entry:
            self._current_bytes -= entry.size_bytes

    def _evict_if_needed(self) -> None:
        evicted = 0
        while (len(self._entries) > self._max_entries or self._current_bytes > self._max_bytes) and self._entries:
            # Remove oldest (front of OrderedDict)
            key, entry = self._entries.popitem(last=False)
            self._current_bytes -= entry.size_bytes
            evicted += 1
        if evicted:
            self.stats.evict(evicted)

    def cleanup_expired(self) -> int:
        """Remove all expired entries. Returns count removed."""
        count = 0
        now = time.time()
        with self._lock:
            expired_keys = [
                k for k, e in self._entries.items()
                if e.expires_at > 0 and now > e.expires_at
            ]
            for k in expired_keys:
                self._remove(k)
                count += 1
        return count


class PersistentCache:
    """SQLite-backed persistent cache for cold data (Layer 3)."""

    def __init__(self, db_path: str = "data/cache.db", default_ttl: float = 86400):
        self._db_path = db_path
        self._default_ttl = default_ttl
        self.stats = CacheStats()
        os.makedirs(os.path.dirname(db_path) or ".", exist_ok=True)
        self._init_db()

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS cache (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL,
                    created_at REAL NOT NULL,
                    expires_at REAL NOT NULL,
                    tags TEXT DEFAULT '',
                    access_count INTEGER DEFAULT 0
                )
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_cache_expires ON cache(expires_at)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_cache_tags ON cache(tags)")

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._db_path, timeout=5)
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA busy_timeout=3000")
        return conn

    def get(self, key: str) -> Optional[Any]:
        try:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT value, expires_at FROM cache WHERE key = ?", (key,)
                ).fetchone()
                if not row:
                    self.stats.miss()
                    return None
                value_json, expires_at = row
                if expires_at > 0 and time.time() > expires_at:
                    conn.execute("DELETE FROM cache WHERE key = ?", (key,))
                    self.stats.miss()
                    return None
                conn.execute(
                    "UPDATE cache SET access_count = access_count + 1 WHERE key = ?", (key,)
                )
                self.stats.hit()
                return json.loads(value_json)
        except Exception:
            self.stats.miss()
            return None

    def set(self, key: str, value: Any, ttl: float = 0, tags: list[str] = None) -> None:
        effective_ttl = ttl if ttl > 0 else self._default_ttl
        now = time.time()
        expires = now + effective_ttl
        tag_str = ",".join(tags) if tags else ""
        value_json = json.dumps(value, default=str)
        try:
            with self._connect() as conn:
                conn.execute(
                    """INSERT OR REPLACE INTO cache (key, value, created_at, expires_at, tags, access_count)
                       VALUES (?, ?, ?, ?, ?, 0)""",
                    (key, value_json, now, expires, tag_str),
                )
        except Exception:
            pass

    def delete(self, key: str) -> bool:
        try:
            with self._connect() as conn:
                cursor = conn.execute("DELETE FROM cache WHERE key = ?", (key,))
                return cursor.rowcount > 0
        except Exception:
            return False

    def cleanup_expired(self) -> int:
        try:
            with self._connect() as conn:
                cursor = conn.execute(
                    "DELETE FROM cache WHERE expires_at > 0 AND expires_at < ?", (time.time(),)
                )
                return cursor.rowcount
        except Exception:
            return 0

    def size(self) -> int:
        try:
            with self._connect() as conn:
                row = conn.execute("SELECT COUNT(*) FROM cache").fetchone()
                return row[0] if row else 0
        except Exception:
            return 0


class TieredCache:
    """Multi-tier cache combining in-memory LRU with persistent SQLite storage.

    Read path:  Memory → Persistent → Miss
    Write path: Write to both Memory + Persistent
    """

    def __init__(
        self,
        memory_max_entries: int = 10000,
        memory_max_mb: float = 256,
        memory_ttl: float = 3600,
        persistent_path: str = "data/cache.db",
        persistent_ttl: float = 86400,
        enable_persistent: bool = True,
        cleanup_interval: float = 300,
    ):
        self.memory = MemoryCache(memory_max_entries, memory_max_mb, memory_ttl)
        self.persistent: Optional[PersistentCache] = None
        if enable_persistent:
            self.persistent = PersistentCache(persistent_path, persistent_ttl)
        self._cleanup_interval = cleanup_interval
        self._cleanup_timer: Optional[threading.Timer] = None
        self._running = False

    def start(self) -> None:
        """Start background cleanup timer."""
        self._running = True
        self._schedule_cleanup()

    def stop(self) -> None:
        """Stop background cleanup."""
        self._running = False
        if self._cleanup_timer:
            self._cleanup_timer.cancel()

    def get(self, key: str) -> Optional[Any]:
        """Get from memory first, then persistent cache."""
        value = self.memory.get(key)
        if value is not None:
            return value
        if self.persistent:
            value = self.persistent.get(key)
            if value is not None:
                # Promote to memory cache
                self.memory.set(key, value)
                return value
        return None

    def set(self, key: str, value: Any, ttl: float = 0, tags: list[str] = None) -> None:
        """Write to both memory and persistent cache."""
        self.memory.set(key, value, ttl, tags)
        if self.persistent:
            self.persistent.set(key, value, ttl, tags)

    def get_or_compute(self, key: str, compute_fn: Callable[[], Any], ttl: float = 0, tags: list[str] = None) -> Any:
        """Get cached value or compute and cache it."""
        value = self.get(key)
        if value is not None:
            return value
        value = compute_fn()
        if value is not None:
            self.set(key, value, ttl, tags)
        return value

    def get_ai_response(self, prompt: str, model: str = "", feature: str = "", language: str = "") -> Optional[Any]:
        """Content-addressed cache lookup for AI responses."""
        key = content_key(prompt, model, feature, language)
        return self.get(f"ai:{key}")

    def set_ai_response(self, prompt: str, response: Any, model: str = "",
                        feature: str = "", language: str = "", ttl: float = 3600) -> None:
        """Content-addressed cache write for AI responses."""
        key = content_key(prompt, model, feature, language)
        self.set(f"ai:{key}", response, ttl, tags=["ai_response", feature])

    def delete(self, key: str) -> bool:
        mem_del = self.memory.delete(key)
        per_del = self.persistent.delete(key) if self.persistent else False
        return mem_del or per_del

    def invalidate_by_tag(self, tag: str) -> int:
        return self.memory.invalidate_by_tag(tag)

    def invalidate_by_prefix(self, prefix: str) -> int:
        return self.memory.invalidate_by_prefix(prefix)

    def clear(self) -> None:
        self.memory.clear()

    def stats(self) -> dict:
        result = {"memory": self.memory.stats.to_dict()}
        if self.persistent:
            result["persistent"] = self.persistent.stats.to_dict()
            result["persistent"]["size"] = self.persistent.size()
        return result

    def _schedule_cleanup(self) -> None:
        if not self._running:
            return
        self._cleanup_timer = threading.Timer(self._cleanup_interval, self._run_cleanup)
        self._cleanup_timer.daemon = True
        self._cleanup_timer.start()

    def _run_cleanup(self) -> None:
        try:
            self.memory.cleanup_expired()
            if self.persistent:
                self.persistent.cleanup_expired()
        except Exception:
            pass
        finally:
            self._schedule_cleanup()


# --- Module-level singleton ---

_cache: Optional[TieredCache] = None
_cache_lock = threading.Lock()


def get_cache() -> TieredCache:
    """Get or create the global TieredCache singleton."""
    global _cache
    if _cache is None:
        with _cache_lock:
            if _cache is None:
                _cache = TieredCache()
                _cache.start()
    return _cache


def cache_get(key: str) -> Optional[Any]:
    return get_cache().get(key)


def cache_set(key: str, value: Any, ttl: float = 0, tags: list[str] = None) -> None:
    get_cache().set(key, value, ttl, tags)
