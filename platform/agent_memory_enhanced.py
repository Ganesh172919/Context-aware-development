"""Enhanced multi-tier agent memory system with episodic, semantic, and working memory.

Architecture:
- Episodic Memory: Session-based recall with timestamps (what happened and when)
- Semantic Memory: Concept-based recall with keyword indexing (facts and knowledge)
- Working Memory: Active context window with priority scoring (current focus)
- Long-term Persistence: SQLite-backed with efficient retrieval

All memory tiers are thread-safe and integrate with the existing agent_memory module.
"""

import os
import json
import time
import math
import hashlib
import sqlite3
import threading
from typing import Any, Optional
from collections import OrderedDict


class MemoryEntry:
    """A single memory entry with metadata and relevance scoring."""

    __slots__ = (
        "id", "content", "memory_type", "timestamp", "session_id",
        "tags", "importance", "access_count", "last_accessed",
        "source", "metadata", "ttl",
    )

    def __init__(
        self,
        content: str,
        memory_type: str = "general",
        session_id: str = "",
        tags: list[str] = None,
        importance: float = 0.5,
        source: str = "",
        metadata: dict = None,
        ttl: float = 0,
    ):
        self.id = hashlib.sha256(f"{content}{time.time()}".encode()).hexdigest()[:16]
        self.content = content
        self.memory_type = memory_type
        self.timestamp = time.time()
        self.session_id = session_id
        self.tags = tags or []
        self.importance = max(0.0, min(1.0, importance))
        self.access_count = 0
        self.last_accessed = self.timestamp
        self.source = source
        self.metadata = metadata or {}
        self.ttl = ttl

    @property
    def is_expired(self) -> bool:
        return self.ttl > 0 and time.time() > (self.timestamp + self.ttl)

    @property
    def age_seconds(self) -> float:
        return time.time() - self.timestamp

    def relevance_score(self, query_tags: list[str] = None, recency_weight: float = 0.3) -> float:
        """Compute relevance score combining importance, recency, and tag overlap."""
        # Recency factor: exponential decay over 24 hours
        age_hours = self.age_seconds / 3600
        recency = math.exp(-age_hours / 24)

        # Tag overlap factor
        tag_score = 0.0
        if query_tags and self.tags:
            overlap = len(set(query_tags) & set(self.tags))
            tag_score = overlap / max(len(query_tags), 1)

        # Access frequency bonus (diminishing returns)
        freq_bonus = min(0.1, math.log1p(self.access_count) * 0.02)

        score = (
            self.importance * (1 - recency_weight)
            + recency * recency_weight
            + tag_score * 0.3
            + freq_bonus
        )
        return min(1.0, score)

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "content": self.content,
            "type": self.memory_type,
            "timestamp": self.timestamp,
            "session_id": self.session_id,
            "tags": self.tags,
            "importance": self.importance,
            "access_count": self.access_count,
            "source": self.source,
            "metadata": self.metadata,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "MemoryEntry":
        entry = cls(
            content=data["content"],
            memory_type=data.get("type", "general"),
            session_id=data.get("session_id", ""),
            tags=data.get("tags", []),
            importance=data.get("importance", 0.5),
            source=data.get("source", ""),
            metadata=data.get("metadata", {}),
        )
        entry.id = data.get("id", entry.id)
        entry.timestamp = data.get("timestamp", entry.timestamp)
        entry.access_count = data.get("access_count", 0)
        return entry


class EpisodicMemory:
    """Session-based memory for tracking what happened and when.

    Stores sequences of events within sessions for replay and context reconstruction.
    """

    def __init__(self, max_episodes_per_session: int = 200, max_sessions: int = 50):
        self._sessions: OrderedDict[str, list[MemoryEntry]] = OrderedDict()
        self._max_episodes = max_episodes_per_session
        self._max_sessions = max_sessions
        self._lock = threading.RLock()

    def record(self, content: str, session_id: str, tags: list[str] = None,
               importance: float = 0.5, source: str = "", metadata: dict = None) -> str:
        """Record an episode in the specified session."""
        entry = MemoryEntry(
            content=content, memory_type="episodic", session_id=session_id,
            tags=tags, importance=importance, source=source, metadata=metadata,
        )
        with self._lock:
            if session_id not in self._sessions:
                self._sessions[session_id] = []
                # Evict oldest session if at capacity
                while len(self._sessions) > self._max_sessions:
                    self._sessions.popitem(last=False)
            episodes = self._sessions[session_id]
            episodes.append(entry)
            if len(episodes) > self._max_episodes:
                episodes.pop(0)
        return entry.id

    def recall_session(self, session_id: str, limit: int = 50) -> list[MemoryEntry]:
        """Recall episodes from a specific session."""
        with self._lock:
            episodes = self._sessions.get(session_id, [])
            for ep in episodes[-limit:]:
                ep.access_count += 1
                ep.last_accessed = time.time()
            return list(episodes[-limit:])

    def recall_recent(self, limit: int = 20) -> list[MemoryEntry]:
        """Recall the most recent episodes across all sessions."""
        with self._lock:
            all_episodes: list[MemoryEntry] = []
            for episodes in self._sessions.values():
                all_episodes.extend(episodes)
            all_episodes.sort(key=lambda e: e.timestamp, reverse=True)
            return all_episodes[:limit]

    def search(self, query: str, session_id: str = "", limit: int = 20) -> list[MemoryEntry]:
        """Search episodes by content substring."""
        query_lower = query.lower()
        with self._lock:
            results = []
            sessions = [self._sessions.get(session_id, [])] if session_id else self._sessions.values()
            for episodes in sessions:
                for ep in episodes:
                    if query_lower in ep.content.lower() or any(query_lower in t.lower() for t in ep.tags):
                        results.append(ep)
                        if len(results) >= limit:
                            return results
            return results

    def session_summary(self, session_id: str) -> dict:
        """Get summary stats for a session."""
        with self._lock:
            episodes = self._sessions.get(session_id, [])
            if not episodes:
                return {"session_id": session_id, "count": 0}
            return {
                "session_id": session_id,
                "count": len(episodes),
                "first_ts": episodes[0].timestamp,
                "last_ts": episodes[-1].timestamp,
                "tags": list({t for ep in episodes for t in ep.tags}),
            }

    @property
    def total_episodes(self) -> int:
        with self._lock:
            return sum(len(eps) for eps in self._sessions.values())


class SemanticMemory:
    """Concept-based memory with keyword indexing for factual recall.

    Indexes memories by tags/keywords for efficient retrieval of related concepts.
    """

    def __init__(self, max_entries: int = 5000):
        self._entries: dict[str, MemoryEntry] = {}
        self._tag_index: dict[str, set[str]] = {}  # tag -> set of entry IDs
        self._max_entries = max_entries
        self._lock = threading.RLock()

    def store(self, content: str, tags: list[str], importance: float = 0.5,
              source: str = "", metadata: dict = None) -> str:
        """Store a semantic memory with keyword tags."""
        entry = MemoryEntry(
            content=content, memory_type="semantic", tags=tags,
            importance=importance, source=source, metadata=metadata,
        )
        with self._lock:
            # Check for duplicate content
            content_hash = hashlib.sha256(content.encode()).hexdigest()[:16]
            for existing in self._entries.values():
                if hashlib.sha256(existing.content.encode()).hexdigest()[:16] == content_hash:
                    # Update existing entry
                    existing.importance = max(existing.importance, importance)
                    existing.access_count += 1
                    existing.tags = list(set(existing.tags + tags))
                    self._index_entry(existing)
                    return existing.id

            self._entries[entry.id] = entry
            self._index_entry(entry)
            self._evict_if_needed()
        return entry.id

    def _index_entry(self, entry: MemoryEntry) -> None:
        for tag in entry.tags:
            tag_lower = tag.lower()
            if tag_lower not in self._tag_index:
                self._tag_index[tag_lower] = set()
            self._tag_index[tag_lower].add(entry.id)

    def recall_by_tags(self, tags: list[str], limit: int = 20) -> list[MemoryEntry]:
        """Recall memories matching the given tags, ranked by relevance."""
        with self._lock:
            candidate_ids: set[str] = set()
            for tag in tags:
                tag_lower = tag.lower()
                if tag_lower in self._tag_index:
                    candidate_ids |= self._tag_index[tag_lower]

            candidates = [self._entries[eid] for eid in candidate_ids if eid in self._entries]
            candidates.sort(key=lambda e: e.relevance_score(tags), reverse=True)

            for c in candidates[:limit]:
                c.access_count += 1
                c.last_accessed = time.time()
            return candidates[:limit]

    def search(self, query: str, limit: int = 20) -> list[MemoryEntry]:
        """Full-text search across semantic memories."""
        query_lower = query.lower()
        with self._lock:
            results = []
            for entry in self._entries.values():
                if query_lower in entry.content.lower():
                    results.append(entry)
            results.sort(key=lambda e: e.importance, reverse=True)
            return results[:limit]

    def get(self, entry_id: str) -> Optional[MemoryEntry]:
        with self._lock:
            return self._entries.get(entry_id)

    def _evict_if_needed(self) -> None:
        while len(self._entries) > self._max_entries:
            # Evict lowest importance + oldest
            worst = min(self._entries.values(), key=lambda e: e.relevance_score())
            del self._entries[worst.id]
            for tag_set in self._tag_index.values():
                tag_set.discard(worst.id)

    @property
    def size(self) -> int:
        with self._lock:
            return len(self._entries)


class WorkingMemory:
    """Active context window with priority-based slot management.

    Maintains a bounded working set of the most relevant context items.
    Emulates cognitive working memory with capacity limits and attention.
    """

    def __init__(self, max_slots: int = 20, max_tokens_estimate: int = 8000):
        self._slots: list[MemoryEntry] = []
        self._max_slots = max_slots
        self._max_tokens = max_tokens_estimate
        self._lock = threading.RLock()
        self._focus_tags: list[str] = []

    def push(self, content: str, importance: float = 0.5, tags: list[str] = None,
             source: str = "", metadata: dict = None) -> str:
        """Push an item into working memory."""
        entry = MemoryEntry(
            content=content, memory_type="working", importance=importance,
            tags=tags, source=source, metadata=metadata,
        )
        with self._lock:
            self._slots.append(entry)
            self._enforce_limits()
        return entry.id

    def set_focus(self, tags: list[str]) -> None:
        """Set the current focus tags to boost relevance of matching items."""
        with self._lock:
            self._focus_tags = list(tags)

    def get_context(self, max_items: int = 0) -> list[MemoryEntry]:
        """Get all items in working memory, sorted by relevance to current focus."""
        with self._lock:
            items = [e for e in self._slots if not e.is_expired]
            items.sort(key=lambda e: e.relevance_score(self._focus_tags), reverse=True)
            limit = max_items or self._max_slots
            return items[:limit]

    def get_context_string(self, max_items: int = 0) -> str:
        """Get working memory as a formatted string for agent prompts."""
        items = self.get_context(max_items)
        if not items:
            return ""
        lines = ["=== Working Memory ==="]
        for i, item in enumerate(items, 1):
            source = f" [{item.source}]" if item.source else ""
            tags = f" {{{', '.join(item.tags)}}}" if item.tags else ""
            lines.append(f"{i}. {item.content[:500]}{source}{tags}")
        return "\n".join(lines)

    def remove(self, entry_id: str) -> bool:
        with self._lock:
            before = len(self._slots)
            self._slots = [e for e in self._slots if e.id != entry_id]
            return len(self._slots) < before

    def clear(self) -> None:
        with self._lock:
            self._slots.clear()
            self._focus_tags.clear()

    def _enforce_limits(self) -> None:
        """Evict lowest-priority items if over capacity."""
        # Remove expired
        self._slots = [e for e in self._slots if not e.is_expired]
        # Evict by priority if over slot limit
        if len(self._slots) > self._max_slots:
            self._slots.sort(key=lambda e: e.relevance_score(self._focus_tags), reverse=True)
            self._slots = self._slots[:self._max_slots]
        # Estimate token usage and evict if over budget
        total_tokens = sum(len(e.content.split()) for e in self._slots)
        while total_tokens > self._max_tokens and self._slots:
            removed = self._slots.pop()
            total_tokens -= len(removed.content.split())

    @property
    def size(self) -> int:
        with self._lock:
            return len(self._slots)

    @property
    def estimated_tokens(self) -> int:
        with self._lock:
            return sum(len(e.content.split()) for e in self._slots)


class PersistentMemoryStore:
    """SQLite-backed long-term memory storage."""

    def __init__(self, db_path: str = "data/agent_memory_v2.db"):
        self._db_path = db_path
        os.makedirs(os.path.dirname(db_path) or ".", exist_ok=True)
        self._init_db()

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS memories (
                    id TEXT PRIMARY KEY,
                    content TEXT NOT NULL,
                    memory_type TEXT NOT NULL,
                    timestamp REAL NOT NULL,
                    session_id TEXT DEFAULT '',
                    tags TEXT DEFAULT '[]',
                    importance REAL DEFAULT 0.5,
                    access_count INTEGER DEFAULT 0,
                    source TEXT DEFAULT '',
                    metadata TEXT DEFAULT '{}'
                )
            """)
            conn.execute("CREATE INDEX IF NOT EXISTS idx_mem_type ON memories(memory_type)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_mem_session ON memories(session_id)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_mem_ts ON memories(timestamp)")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_mem_importance ON memories(importance)")

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._db_path, timeout=5)
        conn.execute("PRAGMA journal_mode=WAL")
        return conn

    def save(self, entry: MemoryEntry) -> None:
        try:
            with self._connect() as conn:
                conn.execute(
                    """INSERT OR REPLACE INTO memories
                       (id, content, memory_type, timestamp, session_id, tags, importance, access_count, source, metadata)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    (entry.id, entry.content, entry.memory_type, entry.timestamp,
                     entry.session_id, json.dumps(entry.tags), entry.importance,
                     entry.access_count, entry.source, json.dumps(entry.metadata)),
                )
        except Exception:
            pass

    def load(self, entry_id: str) -> Optional[MemoryEntry]:
        try:
            with self._connect() as conn:
                row = conn.execute(
                    "SELECT id, content, memory_type, timestamp, session_id, tags, importance, access_count, source, metadata "
                    "FROM memories WHERE id = ?", (entry_id,)
                ).fetchone()
                if row:
                    return self._row_to_entry(row)
        except Exception:
            pass
        return None

    def search(self, query: str, memory_type: str = "", limit: int = 50) -> list[MemoryEntry]:
        try:
            with self._connect() as conn:
                if memory_type:
                    rows = conn.execute(
                        "SELECT id, content, memory_type, timestamp, session_id, tags, importance, access_count, source, metadata "
                        "FROM memories WHERE memory_type = ? AND content LIKE ? ORDER BY importance DESC LIMIT ?",
                        (memory_type, f"%{query}%", limit),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT id, content, memory_type, timestamp, session_id, tags, importance, access_count, source, metadata "
                        "FROM memories WHERE content LIKE ? ORDER BY importance DESC LIMIT ?",
                        (f"%{query}%", limit),
                    ).fetchall()
                return [self._row_to_entry(r) for r in rows]
        except Exception:
            return []

    def load_by_session(self, session_id: str, limit: int = 100) -> list[MemoryEntry]:
        try:
            with self._connect() as conn:
                rows = conn.execute(
                    "SELECT id, content, memory_type, timestamp, session_id, tags, importance, access_count, source, metadata "
                    "FROM memories WHERE session_id = ? ORDER BY timestamp ASC LIMIT ?",
                    (session_id, limit),
                ).fetchall()
                return [self._row_to_entry(r) for r in rows]
        except Exception:
            return []

    def load_recent(self, memory_type: str = "", limit: int = 50) -> list[MemoryEntry]:
        try:
            with self._connect() as conn:
                if memory_type:
                    rows = conn.execute(
                        "SELECT id, content, memory_type, timestamp, session_id, tags, importance, access_count, source, metadata "
                        "FROM memories WHERE memory_type = ? ORDER BY timestamp DESC LIMIT ?",
                        (memory_type, limit),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT id, content, memory_type, timestamp, session_id, tags, importance, access_count, source, metadata "
                        "FROM memories ORDER BY timestamp DESC LIMIT ?",
                        (limit,),
                    ).fetchall()
                return [self._row_to_entry(r) for r in rows]
        except Exception:
            return []

    def delete(self, entry_id: str) -> bool:
        try:
            with self._connect() as conn:
                cursor = conn.execute("DELETE FROM memories WHERE id = ?", (entry_id,))
                return cursor.rowcount > 0
        except Exception:
            return False

    def count(self, memory_type: str = "") -> int:
        try:
            with self._connect() as conn:
                if memory_type:
                    row = conn.execute("SELECT COUNT(*) FROM memories WHERE memory_type = ?", (memory_type,)).fetchone()
                else:
                    row = conn.execute("SELECT COUNT(*) FROM memories").fetchone()
                return row[0] if row else 0
        except Exception:
            return 0

    @staticmethod
    def _row_to_entry(row: tuple) -> MemoryEntry:
        entry = MemoryEntry(
            content=row[1], memory_type=row[2], session_id=row[4],
            tags=json.loads(row[5]) if row[5] else [], importance=row[6],
            source=row[8], metadata=json.loads(row[9]) if row[9] else {},
        )
        entry.id = row[0]
        entry.timestamp = row[3]
        entry.access_count = row[7]
        return entry


class EnhancedAgentMemory:
    """Unified memory system combining all three tiers with persistent backing.

    Usage:
        memory = EnhancedAgentMemory()
        # Record an episode
        memory.episodic.record("User requested code review", session_id="abc123")
        # Store a fact
        memory.semantic.store("Python uses indentation for blocks", tags=["python", "syntax"])
        # Push to working memory
        memory.working.push("Current task: review auth module", importance=0.9)
        # Get context for agent prompt
        context = memory.get_context_for_prompt(session_id="abc123")
    """

    def __init__(self, db_path: str = "data/agent_memory_v2.db"):
        self.episodic = EpisodicMemory()
        self.semantic = SemanticMemory()
        self.working = WorkingMemory()
        self.persistent = PersistentMemoryStore(db_path)
        self._auto_persist = True

    def record_episode(self, content: str, session_id: str, tags: list[str] = None,
                       importance: float = 0.5, source: str = "") -> str:
        """Record an episode and persist it."""
        entry_id = self.episodic.record(content, session_id, tags, importance, source)
        if self._auto_persist:
            entry = MemoryEntry(content=content, memory_type="episodic",
                                session_id=session_id, tags=tags or [],
                                importance=importance, source=source)
            entry.id = entry_id
            self.persistent.save(entry)
        return entry_id

    def store_fact(self, content: str, tags: list[str], importance: float = 0.5,
                   source: str = "") -> str:
        """Store a semantic fact and persist it."""
        entry_id = self.semantic.store(content, tags, importance, source)
        if self._auto_persist:
            entry = MemoryEntry(content=content, memory_type="semantic",
                                tags=tags, importance=importance, source=source)
            entry.id = entry_id
            self.persistent.save(entry)
        return entry_id

    def focus_on(self, content: str, tags: list[str] = None, importance: float = 0.8) -> str:
        """Add something to working memory with high priority."""
        return self.working.push(content, importance, tags, source="focus")

    def get_context_for_prompt(self, session_id: str = "", focus_tags: list[str] = None,
                                max_items: int = 15) -> str:
        """Build a context string for inclusion in agent prompts."""
        sections: list[str] = []

        # Working memory (highest priority)
        working_ctx = self.working.get_context_string(max_items=max_items // 3)
        if working_ctx:
            sections.append(working_ctx)

        # Recent episodes from current session
        if session_id:
            episodes = self.episodic.recall_session(session_id, limit=max_items // 3)
            if episodes:
                lines = ["=== Recent Actions ==="]
                for ep in episodes[-5:]:
                    lines.append(f"- {ep.content[:300]}")
                sections.append("\n".join(lines))

        # Relevant semantic memories
        if focus_tags:
            self.working.set_focus(focus_tags)
            facts = self.semantic.recall_by_tags(focus_tags, limit=max_items // 3)
            if facts:
                lines = ["=== Relevant Knowledge ==="]
                for fact in facts[:5]:
                    lines.append(f"- {fact.content[:300]}")
                sections.append("\n".join(lines))

        return "\n\n".join(sections)

    def load_session_from_db(self, session_id: str) -> int:
        """Load a previous session's memories from persistent storage."""
        entries = self.persistent.load_by_session(session_id)
        for entry in entries:
            if entry.memory_type == "episodic":
                self.episodic.record(entry.content, entry.session_id,
                                     entry.tags, entry.importance, entry.source)
            elif entry.memory_type == "semantic":
                self.semantic.store(entry.content, entry.tags, entry.importance, entry.source)
        return len(entries)

    def stats(self) -> dict:
        return {
            "episodic_episodes": self.episodic.total_episodes,
            "semantic_facts": self.semantic.size,
            "working_items": self.working.size,
            "working_tokens_est": self.working.estimated_tokens,
            "persistent_total": self.persistent.count(),
        }
