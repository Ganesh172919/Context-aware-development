"""SQLite database with connection pooling, auto-migration, and indexed queries."""

import sqlite3
import threading
import time
import json
import uuid
from pathlib import Path
from typing import Any, Optional
from contextlib import contextmanager

from config import cfg


class ConnectionPool:
    __slots__ = ("_path", "_pool", "_lock", "_max_size", "_pragmas")

    def __init__(self, path: str, max_size: int = 5):
        self._path = path
        self._max_size = max_size
        self._pool: list[sqlite3.Connection] = []
        self._lock = threading.Lock()
        self._pragmas = {
            "journal_mode": cfg.get("database", "journal_mode", "WAL"),
            "synchronous": cfg.get("database", "synchronous", "NORMAL"),
            "cache_size": cfg.get("database", "cache_size", -64000),
            "foreign_keys": 1,
            "temp_store": "MEMORY",
        }
        Path(path).parent.mkdir(parents=True, exist_ok=True)

    def _create_connection(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self._path, check_same_thread=False, timeout=30)
        conn.row_factory = sqlite3.Row
        for pragma, val in self._pragmas.items():
            conn.execute(f"PRAGMA {pragma} = {val}")
        return conn

    def acquire(self) -> sqlite3.Connection:
        with self._lock:
            if self._pool:
                return self._pool.pop()
        return self._create_connection()

    def release(self, conn: sqlite3.Connection):
        with self._lock:
            if len(self._pool) < self._max_size:
                self._pool.append(conn)
            else:
                conn.close()

    def close_all(self):
        with self._lock:
            for conn in self._pool:
                try:
                    conn.close()
                except Exception:
                    pass
            self._pool.clear()


_pool: Optional[ConnectionPool] = None


@contextmanager
def get_connection():
    global _pool
    conn = _pool.acquire()
    try:
        yield conn
    finally:
        _pool.release(conn)


def execute(sql: str, params: tuple = (), commit: bool = True) -> list[dict]:
    with get_connection() as conn:
        cursor = conn.execute(sql, params)
        if commit and not sql.strip().upper().startswith("SELECT"):
            conn.commit()
        if cursor.description:
            return [dict(row) for row in cursor.fetchall()]
        return []


def execute_many(sql: str, params_list: list[tuple], commit: bool = True):
    with get_connection() as conn:
        conn.executemany(sql, params_list)
        if commit:
            conn.commit()


_SCHEMA = """
CREATE TABLE IF NOT EXISTS conversations (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL,
    metadata TEXT DEFAULT '{}',
    created_at REAL NOT NULL DEFAULT (unixepoch('now')),
    FOREIGN KEY (session_id) REFERENCES sessions(id)
);
CREATE INDEX IF NOT EXISTS idx_conv_session ON conversations(session_id);
CREATE INDEX IF NOT EXISTS idx_conv_created ON conversations(created_at);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    created_at REAL NOT NULL DEFAULT (unixepoch('now')),
    last_active REAL NOT NULL DEFAULT (unixepoch('now')),
    preferences TEXT DEFAULT '{}',
    metadata TEXT DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_sess_active ON sessions(last_active);

CREATE TABLE IF NOT EXISTS snippets (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    title TEXT NOT NULL DEFAULT 'Untitled',
    language TEXT NOT NULL DEFAULT 'text',
    content TEXT NOT NULL,
    feature TEXT NOT NULL DEFAULT 'general',
    metadata TEXT DEFAULT '{}',
    created_at REAL NOT NULL DEFAULT (unixepoch('now'))
);
CREATE INDEX IF NOT EXISTS idx_snip_session ON snippets(session_id);
CREATE INDEX IF NOT EXISTS idx_snip_lang ON snippets(language);
CREATE INDEX IF NOT EXISTS idx_snip_feature ON snippets(feature);
CREATE INDEX IF NOT EXISTS idx_snip_created ON snippets(created_at);

CREATE TABLE IF NOT EXISTS memory (
    id TEXT PRIMARY KEY,
    key TEXT NOT NULL UNIQUE,
    value TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    created_at REAL NOT NULL DEFAULT (unixepoch('now')),
    updated_at REAL NOT NULL DEFAULT (unixepoch('now'))
);
CREATE INDEX IF NOT EXISTS idx_mem_key ON memory(key);
CREATE INDEX IF NOT EXISTS idx_mem_cat ON memory(category);

CREATE TABLE IF NOT EXISTS metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT,
    feature TEXT NOT NULL,
    tokens_in INTEGER DEFAULT 0,
    tokens_out INTEGER DEFAULT 0,
    duration_ms REAL DEFAULT 0,
    status TEXT DEFAULT 'success',
    created_at REAL NOT NULL DEFAULT (unixepoch('now'))
);
CREATE INDEX IF NOT EXISTS idx_met_session ON metrics(session_id);
CREATE INDEX IF NOT EXISTS idx_met_feature ON metrics(feature);
CREATE INDEX IF NOT EXISTS idx_met_created ON metrics(created_at);

CREATE TABLE IF NOT EXISTS plugins (
    name TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1,
    config TEXT DEFAULT '{}',
    loaded_at REAL
);

CREATE TABLE IF NOT EXISTS preferences (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at REAL NOT NULL DEFAULT (unixepoch('now'))
);
"""


def init_db():
    global _pool
    db_path = cfg.get("database", "path")
    pool_size = cfg.get("database", "pool_size", 5)
    _pool = ConnectionPool(db_path, pool_size)
    with get_connection() as conn:
        conn.executescript(_SCHEMA)
        conn.commit()


def close_db():
    global _pool
    if _pool:
        _pool.close_all()
        _pool = None


def save_conversation(session_id: str, role: str, content: str, metadata: Optional[dict] = None) -> str:
    msg_id = str(uuid.uuid4())
    execute(
        "INSERT INTO conversations (id, session_id, role, content, metadata) VALUES (?, ?, ?, ?, ?)",
        (msg_id, session_id, role, content, json.dumps(metadata or {})),
    )
    execute(
        "UPDATE sessions SET last_active = unixepoch('now') WHERE id = ?",
        (session_id,),
    )
    return msg_id


def get_conversations(session_id: str, limit: int = 50) -> list[dict]:
    return execute(
        "SELECT * FROM conversations WHERE session_id = ? ORDER BY created_at DESC LIMIT ?",
        (session_id, limit),
    )


def create_session(session_id: Optional[str] = None, preferences: Optional[dict] = None) -> str:
    sid = session_id or str(uuid.uuid4())
    execute(
        "INSERT OR IGNORE INTO sessions (id, preferences) VALUES (?, ?)",
        (sid, json.dumps(preferences or {})),
    )
    return sid


def get_session(session_id: str) -> Optional[dict]:
    rows = execute("SELECT * FROM sessions WHERE id = ?", (session_id,))
    return rows[0] if rows else None


def save_snippet(session_id: Optional[str], title: str, language: str, content: str,
                 feature: str = "general", metadata: Optional[dict] = None) -> str:
    sid = str(uuid.uuid4())
    execute(
        "INSERT INTO snippets (id, session_id, title, language, content, feature, metadata) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (sid, session_id, title, language, content, feature, json.dumps(metadata or {})),
    )
    return sid


def search_snippets(query: str = "", language: str = "", feature: str = "",
                    limit: int = 50, offset: int = 0) -> list[dict]:
    conditions = []
    params = []
    if query:
        conditions.append("(title LIKE ? OR content LIKE ?)")
        params.extend([f"%{query}%", f"%{query}%"])
    if language:
        conditions.append("language = ?")
        params.append(language)
    if feature:
        conditions.append("feature = ?")
        params.append(feature)
    where = " WHERE " + " AND ".join(conditions) if conditions else ""
    params.extend([limit, offset])
    return execute(
        f"SELECT * FROM snippets{where} ORDER BY created_at DESC LIMIT ? OFFSET ?",
        tuple(params),
    )


def save_memory(key: str, value: Any, category: str = "general"):
    execute(
        """INSERT INTO memory (id, key, value, category)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch('now')""",
        (str(uuid.uuid4()), key, json.dumps(value), category),
    )


def get_memory(key: str) -> Any:
    rows = execute("SELECT value FROM memory WHERE key = ?", (key,))
    return json.loads(rows[0]["value"]) if rows else None


def get_memories(category: str = "") -> list[dict]:
    if category:
        return execute("SELECT * FROM memory WHERE category = ? ORDER BY updated_at DESC", (category,))
    return execute("SELECT * FROM memory ORDER BY updated_at DESC")


def record_metric(session_id: Optional[str], feature: str, tokens_in: int = 0,
                  tokens_out: int = 0, duration_ms: float = 0, status: str = "success"):
    execute(
        "INSERT INTO metrics (session_id, feature, tokens_in, tokens_out, duration_ms, status) VALUES (?, ?, ?, ?, ?, ?)",
        (session_id, feature, tokens_in, tokens_out, duration_ms, status),
    )


def get_metrics_summary(since_hours: int = 24) -> dict:
    cutoff = time.time() - since_hours * 3600
    rows = execute(
        """SELECT feature, COUNT(*) as count, SUM(tokens_in) as total_tokens_in,
           SUM(tokens_out) as total_tokens_out, AVG(duration_ms) as avg_duration,
           SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as successes,
           SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) as failures
           FROM metrics WHERE created_at > ? GROUP BY feature""",
        (cutoff,),
    )
    return {
        "features": rows,
        "totals": {
            "requests": sum(r["count"] for r in rows),
            "tokens_in": sum(r["total_tokens_in"] or 0 for r in rows),
            "tokens_out": sum(r["total_tokens_out"] or 0 for r in rows),
        },
        "since_hours": since_hours,
    }


def save_preference(key: str, value: Any):
    execute(
        """INSERT INTO preferences (key, value) VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch('now')""",
        (key, json.dumps(value)),
    )


def get_preference(key: str, default: Any = None) -> Any:
    rows = execute("SELECT value FROM preferences WHERE key = ?", (key,))
    return json.loads(rows[0]["value"]) if rows else default


def export_all_data() -> dict:
    return {
        "sessions": execute("SELECT * FROM sessions ORDER BY created_at DESC"),
        "conversations": execute("SELECT * FROM conversations ORDER BY created_at DESC"),
        "snippets": execute("SELECT * FROM snippets ORDER BY created_at DESC"),
        "memory": execute("SELECT * FROM memory ORDER BY updated_at DESC"),
        "metrics": execute("SELECT * FROM metrics ORDER BY created_at DESC LIMIT 10000"),
        "preferences": execute("SELECT * FROM preferences"),
        "plugins": execute("SELECT * FROM plugins"),
        "exported_at": time.time(),
    }
