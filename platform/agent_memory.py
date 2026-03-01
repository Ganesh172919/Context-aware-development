"""Long-term agent memory with persistent storage, retrieval optimization, relevance scoring, and decay."""

import time
import json
import hashlib
import threading
import math
from typing import Any, Optional
from collections import defaultdict

import database as db


class MemoryEntry:
    __slots__ = ("key", "value", "category", "importance", "created_at",
                 "last_accessed", "access_count", "decay_rate", "tags", "embedding_hash")

    def __init__(self, key: str, value: Any, category: str = "general",
                 importance: float = 1.0, tags: list[str] = None, decay_rate: float = 0.01):
        self.key = key
        self.value = value
        self.category = category
        self.importance = importance
        self.created_at = time.time()
        self.last_accessed = time.time()
        self.access_count = 0
        self.decay_rate = decay_rate
        self.tags = tags or []
        self.embedding_hash = hashlib.md5(
            str(value).encode(), usedforsecurity=False
        ).hexdigest()[:8]

    def current_relevance(self) -> float:
        age_hours = (time.time() - self.last_accessed) / 3600
        decay = math.exp(-self.decay_rate * age_hours)
        access_boost = min(math.log1p(self.access_count) * 0.3, 2.0)
        return self.importance * decay + access_boost

    def should_forget(self, threshold: float = 0.05) -> bool:
        return self.current_relevance() < threshold

    def to_dict(self) -> dict:
        return {
            "key": self.key, "value": self.value, "category": self.category,
            "importance": self.importance, "created_at": self.created_at,
            "last_accessed": self.last_accessed, "access_count": self.access_count,
            "relevance": round(self.current_relevance(), 4),
            "tags": self.tags, "embedding_hash": self.embedding_hash,
        }


class AgentMemory:
    __slots__ = ("_short_term", "_long_term", "_lock", "_max_short_term",
                 "_max_long_term", "_persist_thread", "_stats")

    def __init__(self, max_short_term: int = 100, max_long_term: int = 10000):
        self._short_term: dict[str, MemoryEntry] = {}
        self._long_term: dict[str, MemoryEntry] = {}
        self._lock = threading.RLock()
        self._max_short_term = max_short_term
        self._max_long_term = max_long_term
        self._persist_thread: Optional[threading.Thread] = None
        self._stats = {
            "stores": 0, "retrievals": 0, "promotions": 0,
            "evictions": 0, "decayed": 0,
        }

    def store(self, key: str, value: Any, category: str = "general",
              importance: float = 1.0, tags: list[str] = None,
              long_term: bool = False):
        entry = MemoryEntry(key, value, category, importance, tags)
        with self._lock:
            if long_term:
                self._long_term[key] = entry
                self._enforce_long_term_limit()
            else:
                self._short_term[key] = entry
                self._enforce_short_term_limit()
            self._stats["stores"] += 1
        db.save_memory(f"agent:{key}", json.dumps(entry.to_dict()), category)

    def retrieve(self, key: str) -> Optional[Any]:
        with self._lock:
            entry = self._short_term.get(key) or self._long_term.get(key)
            if entry:
                entry.last_accessed = time.time()
                entry.access_count += 1
                self._stats["retrievals"] += 1
                return entry.value
        stored = db.get_memory(f"agent:{key}")
        if stored:
            try:
                data = json.loads(stored) if isinstance(stored, str) else stored
                return data.get("value")
            except (json.JSONDecodeError, AttributeError):
                return stored
        return None

    def search(self, query: str, category: str = "", tags: list[str] = None,
               max_results: int = 20) -> list[dict]:
        query_lower = query.lower()
        results = []
        with self._lock:
            all_entries = list(self._short_term.values()) + list(self._long_term.values())
            for entry in all_entries:
                if category and entry.category != category:
                    continue
                if tags and not any(t in entry.tags for t in tags):
                    continue
                score = entry.current_relevance()
                key_lower = entry.key.lower()
                val_str = str(entry.value).lower()
                if query_lower in key_lower:
                    score += 5.0
                elif query_lower in val_str:
                    score += 2.0
                else:
                    words = query_lower.split()
                    matched = sum(1 for w in words if w in key_lower or w in val_str)
                    score += matched * 1.0
                if score > 0:
                    results.append({**entry.to_dict(), "search_score": round(score, 4)})
        results.sort(key=lambda x: x["search_score"], reverse=True)
        return results[:max_results]

    def promote_to_long_term(self, key: str) -> bool:
        with self._lock:
            entry = self._short_term.pop(key, None)
            if entry:
                entry.importance = max(entry.importance, 2.0)
                self._long_term[key] = entry
                self._enforce_long_term_limit()
                self._stats["promotions"] += 1
                return True
        return False

    def forget(self, key: str) -> bool:
        with self._lock:
            removed = False
            if key in self._short_term:
                del self._short_term[key]
                removed = True
            if key in self._long_term:
                del self._long_term[key]
                removed = True
        return removed

    def decay_pass(self) -> int:
        decayed = 0
        with self._lock:
            st_remove = [k for k, v in self._short_term.items() if v.should_forget(0.1)]
            for k in st_remove:
                del self._short_term[k]
                decayed += 1
            lt_remove = [k for k, v in self._long_term.items() if v.should_forget(0.01)]
            for k in lt_remove:
                del self._long_term[k]
                decayed += 1
            self._stats["decayed"] += decayed
        return decayed

    def auto_promote(self):
        with self._lock:
            for key, entry in list(self._short_term.items()):
                if entry.access_count >= 5 and entry.current_relevance() > 2.0:
                    self._long_term[key] = entry
                    del self._short_term[key]
                    self._stats["promotions"] += 1

    def _enforce_short_term_limit(self):
        while len(self._short_term) > self._max_short_term:
            min_key = min(self._short_term, key=lambda k: self._short_term[k].current_relevance())
            del self._short_term[min_key]
            self._stats["evictions"] += 1

    def _enforce_long_term_limit(self):
        while len(self._long_term) > self._max_long_term:
            min_key = min(self._long_term, key=lambda k: self._long_term[k].current_relevance())
            del self._long_term[min_key]
            self._stats["evictions"] += 1

    def start_maintenance(self, interval: float = 120.0):
        if self._persist_thread and self._persist_thread.is_alive():
            return
        self._persist_thread = threading.Thread(
            target=self._maintenance_loop, args=(interval,), daemon=True
        )
        self._persist_thread.start()

    def _maintenance_loop(self, interval: float):
        while True:
            time.sleep(interval)
            try:
                self.decay_pass()
                self.auto_promote()
                self._persist_snapshot()
            except Exception:
                pass

    def _persist_snapshot(self):
        with self._lock:
            snapshot = {
                "short_term_count": len(self._short_term),
                "long_term_count": len(self._long_term),
                "stats": self._stats.copy(),
                "timestamp": time.time(),
            }
        db.save_memory("agent_memory_snapshot", json.dumps(snapshot), "system")

    def get_stats(self) -> dict:
        with self._lock:
            return {
                "short_term": {
                    "count": len(self._short_term),
                    "max": self._max_short_term,
                    "categories": self._count_categories(self._short_term),
                },
                "long_term": {
                    "count": len(self._long_term),
                    "max": self._max_long_term,
                    "categories": self._count_categories(self._long_term),
                },
                "operations": self._stats.copy(),
            }

    @staticmethod
    def _count_categories(entries: dict) -> dict:
        cats: dict[str, int] = {}
        for e in entries.values():
            cats[e.category] = cats.get(e.category, 0) + 1
        return cats

    def get_context_summary(self, max_items: int = 10) -> list[dict]:
        with self._lock:
            all_entries = list(self._short_term.values()) + list(self._long_term.values())
            all_entries.sort(key=lambda e: e.current_relevance(), reverse=True)
            return [e.to_dict() for e in all_entries[:max_items]]

    def load_from_db(self):
        memories = db.get_memories("general")
        for mem in memories:
            key = mem.get("key", "")
            if key.startswith("agent:"):
                actual_key = key[6:]
                try:
                    val = json.loads(mem.get("value", "null"))
                    if isinstance(val, dict) and "value" in val:
                        self.store(actual_key, val["value"],
                                   val.get("category", "general"),
                                   val.get("importance", 1.0),
                                   val.get("tags", []),
                                   long_term=True)
                except (json.JSONDecodeError, TypeError):
                    pass


agent_memory = AgentMemory()
