"""Advanced context window management with token-aware truncation, priority retention, and semantic compression."""

import re
import time
import hashlib
import threading
from typing import Any, Optional
from collections import OrderedDict


class ContextEntry:
    __slots__ = ("key", "content", "tokens", "priority", "timestamp", "category", "ttl", "access_count")

    def __init__(self, key: str, content: str, priority: int = 5,
                 category: str = "general", ttl: float = 0):
        self.key = key
        self.content = content
        self.tokens = len(content) // 4
        self.priority = priority
        self.timestamp = time.time()
        self.category = category
        self.ttl = ttl
        self.access_count = 0

    def is_expired(self) -> bool:
        if self.ttl <= 0:
            return False
        return (time.time() - self.timestamp) > self.ttl

    def relevance_score(self) -> float:
        age_factor = 1.0 / (1.0 + (time.time() - self.timestamp) / 3600)
        access_factor = min(self.access_count / 10.0, 1.0)
        return (self.priority * 2.0 + age_factor + access_factor * 0.5) / 3.5

    def to_dict(self) -> dict:
        return {
            "key": self.key, "tokens": self.tokens, "priority": self.priority,
            "category": self.category, "timestamp": self.timestamp,
            "access_count": self.access_count, "relevance": round(self.relevance_score(), 4),
        }


class SemanticCompressor:

    @staticmethod
    def compress(text: str, target_tokens: int) -> str:
        current_tokens = len(text) // 4
        if current_tokens <= target_tokens:
            return text
        lines = text.split("\n")
        scored_lines = []
        for i, line in enumerate(lines):
            stripped = line.strip()
            score = 1.0
            if not stripped:
                score = 0.1
            elif stripped.startswith("#") or stripped.startswith("//") or stripped.startswith("/*"):
                score = 0.3
            elif stripped.startswith("import ") or stripped.startswith("from "):
                score = 0.8
            elif re.match(r"^\s*(def |class |function |async |export |pub )", stripped):
                score = 2.0
            elif re.match(r"^\s*(return |raise |throw |if |for |while |try )", stripped):
                score = 1.5
            elif re.match(r"^\s*(};?\s*$|\)\s*$)", stripped):
                score = 0.4
            else:
                score = 1.0
            scored_lines.append((i, line, score, len(line) // 4))
        scored_lines.sort(key=lambda x: x[2], reverse=True)
        selected = set()
        token_count = 0
        for i, line, score, tokens in scored_lines:
            if token_count + tokens > target_tokens:
                continue
            selected.add(i)
            token_count += tokens
        result_lines = []
        last_included = -1
        for i, line in enumerate(lines):
            if i in selected:
                if last_included >= 0 and i - last_included > 1:
                    result_lines.append("  // ... (compressed) ...")
                result_lines.append(line)
                last_included = i
        return "\n".join(result_lines)

    @staticmethod
    def summarize_code(code: str) -> str:
        lines = code.split("\n")
        summary_parts = []
        for line in lines:
            stripped = line.strip()
            if re.match(r"^\s*(def |class |function |async |export |pub fn |struct |trait |impl |interface )", stripped):
                summary_parts.append(stripped.split("{")[0].split(":")[0].rstrip())
            elif re.match(r"^\s*(import |from .* import |require\(|use )", stripped):
                summary_parts.append(stripped)
        return "\n".join(summary_parts)


class ContextWindow:
    __slots__ = ("_entries", "_lock", "_max_tokens", "_compressor", "_stats")

    def __init__(self, max_tokens: int = 8000):
        self._entries: OrderedDict[str, ContextEntry] = OrderedDict()
        self._lock = threading.RLock()
        self._max_tokens = max_tokens
        self._compressor = SemanticCompressor()
        self._stats = {"total_added": 0, "total_evicted": 0, "compressions": 0}

    def add(self, key: str, content: str, priority: int = 5,
            category: str = "general", ttl: float = 0):
        entry = ContextEntry(key, content, priority, category, ttl)
        with self._lock:
            if key in self._entries:
                self._entries.pop(key)
            self._entries[key] = entry
            self._stats["total_added"] += 1
            self._evict_to_budget()

    def get(self, key: str) -> Optional[str]:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            if entry.is_expired():
                del self._entries[key]
                return None
            entry.access_count += 1
            self._entries.move_to_end(key)
            return entry.content

    def remove(self, key: str):
        with self._lock:
            self._entries.pop(key, None)

    def _evict_to_budget(self):
        total = sum(e.tokens for e in self._entries.values())
        if total <= self._max_tokens:
            return
        sorted_entries = sorted(
            self._entries.items(),
            key=lambda x: x[1].relevance_score()
        )
        while total > self._max_tokens and sorted_entries:
            key, entry = sorted_entries.pop(0)
            compressed = self._compressor.compress(entry.content, entry.tokens // 2)
            if len(compressed) // 4 < entry.tokens:
                total -= entry.tokens
                entry.content = compressed
                entry.tokens = len(compressed) // 4
                total += entry.tokens
                self._stats["compressions"] += 1
            else:
                total -= entry.tokens
                del self._entries[key]
                self._stats["total_evicted"] += 1

    def build_context(self, query: str = "", max_tokens: int = 0,
                      categories: list[str] = None) -> list[dict]:
        budget = max_tokens or self._max_tokens
        with self._lock:
            candidates = []
            for key, entry in self._entries.items():
                if entry.is_expired():
                    continue
                if categories and entry.category not in categories:
                    continue
                score = entry.relevance_score()
                if query:
                    query_lower = query.lower()
                    if query_lower in entry.content.lower():
                        score += 3.0
                    if query_lower in entry.key.lower():
                        score += 2.0
                candidates.append((key, entry, score))
            candidates.sort(key=lambda x: x[2], reverse=True)
            result = []
            used_tokens = 0
            for key, entry, score in candidates:
                if used_tokens + entry.tokens > budget:
                    remaining = budget - used_tokens
                    if remaining > 50:
                        compressed = self._compressor.compress(entry.content, remaining)
                        result.append({
                            "key": key, "content": compressed,
                            "tokens": len(compressed) // 4,
                            "category": entry.category, "relevance": round(score, 4),
                        })
                    break
                entry.access_count += 1
                result.append({
                    "key": key, "content": entry.content,
                    "tokens": entry.tokens, "category": entry.category,
                    "relevance": round(score, 4),
                })
                used_tokens += entry.tokens
            return result

    def link_contexts(self, key1: str, key2: str) -> bool:
        with self._lock:
            e1 = self._entries.get(key1)
            e2 = self._entries.get(key2)
            if e1 and e2:
                e1.priority = max(e1.priority, e2.priority)
                e2.priority = max(e1.priority, e2.priority)
                return True
        return False

    @property
    def token_usage(self) -> dict:
        with self._lock:
            total = sum(e.tokens for e in self._entries.values())
            by_category: dict[str, int] = {}
            for e in self._entries.values():
                by_category[e.category] = by_category.get(e.category, 0) + e.tokens
            return {
                "total_tokens": total,
                "max_tokens": self._max_tokens,
                "utilization": round(total / self._max_tokens, 4) if self._max_tokens > 0 else 0,
                "entries": len(self._entries),
                "by_category": by_category,
                "stats": self._stats.copy(),
            }

    def clear(self):
        with self._lock:
            self._entries.clear()

    def list_entries(self) -> list[dict]:
        with self._lock:
            return [e.to_dict() for e in self._entries.values()]


context_window = ContextWindow(max_tokens=16000)
