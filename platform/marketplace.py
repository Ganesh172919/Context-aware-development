"""Plugin marketplace infrastructure with registry, versioning, ratings, and security scanning.

Features:
- Plugin registry with search and discovery
- Semantic versioning with compatibility checking
- Rating and review system
- Download tracking and analytics
- Security scanning for submitted plugins
- Category and tag-based organization
- SQLite-backed persistence
"""

import os
import re
import json
import time
import hashlib
import sqlite3
import threading
from typing import Any, Optional
from enum import Enum
from datetime import datetime, timezone


class PluginCategory(Enum):
    CODE_GENERATION = "code_generation"
    CODE_REVIEW = "code_review"
    TESTING = "testing"
    DOCUMENTATION = "documentation"
    SECURITY = "security"
    PERFORMANCE = "performance"
    INTEGRATION = "integration"
    ANALYTICS = "analytics"
    WORKFLOW = "workflow"
    UI_THEME = "ui_theme"
    OTHER = "other"


class PluginStatus(Enum):
    DRAFT = "draft"
    PENDING_REVIEW = "pending_review"
    APPROVED = "approved"
    REJECTED = "rejected"
    DEPRECATED = "deprecated"
    REMOVED = "removed"


class MarketplacePlugin:
    """A plugin listing in the marketplace."""

    __slots__ = (
        "id", "name", "display_name", "version", "description", "long_description",
        "author", "author_email", "license", "category", "tags", "status",
        "entry_point", "permissions", "dependencies",
        "downloads", "rating_sum", "rating_count", "reviews",
        "created_at", "updated_at", "published_at",
        "source_url", "homepage", "icon_url",
        "file_hash", "file_size", "security_score",
    )

    def __init__(
        self,
        name: str,
        version: str = "1.0.0",
        description: str = "",
        author: str = "",
        category: PluginCategory = PluginCategory.OTHER,
    ):
        self.id = hashlib.sha256(f"{name}-{version}".encode()).hexdigest()[:16]
        self.name = name
        self.display_name = name.replace("-", " ").replace("_", " ").title()
        self.version = version
        self.description = description
        self.long_description = ""
        self.author = author
        self.author_email = ""
        self.license = "MIT"
        self.category = category
        self.tags: list[str] = []
        self.status = PluginStatus.DRAFT
        self.entry_point = ""
        self.permissions: list[str] = []
        self.dependencies: list[str] = []
        self.downloads = 0
        self.rating_sum = 0.0
        self.rating_count = 0
        self.reviews: list[dict] = []
        self.created_at = time.time()
        self.updated_at = self.created_at
        self.published_at = 0.0
        self.source_url = ""
        self.homepage = ""
        self.icon_url = ""
        self.file_hash = ""
        self.file_size = 0
        self.security_score = 0.0

    @property
    def average_rating(self) -> float:
        return round(self.rating_sum / self.rating_count, 1) if self.rating_count > 0 else 0

    @property
    def is_published(self) -> bool:
        return self.status == PluginStatus.APPROVED

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "name": self.name,
            "display_name": self.display_name,
            "version": self.version,
            "description": self.description,
            "author": self.author,
            "license": self.license,
            "category": self.category.value,
            "tags": self.tags,
            "status": self.status.value,
            "downloads": self.downloads,
            "rating": self.average_rating,
            "rating_count": self.rating_count,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "security_score": self.security_score,
        }

    def to_full_dict(self) -> dict:
        d = self.to_dict()
        d.update({
            "long_description": self.long_description,
            "author_email": self.author_email,
            "entry_point": self.entry_point,
            "permissions": self.permissions,
            "dependencies": self.dependencies,
            "reviews": self.reviews[-10:],
            "source_url": self.source_url,
            "homepage": self.homepage,
            "file_hash": self.file_hash,
            "file_size": self.file_size,
        })
        return d


class PluginSecurityScanner:
    """Scan plugin code for security issues before marketplace approval."""

    _DANGEROUS_PATTERNS = [
        (r"\beval\s*\(", "eval() usage detected", 0.3),
        (r"\bexec\s*\(", "exec() usage detected", 0.3),
        (r"\bos\.system\s*\(", "os.system() direct command execution", 0.4),
        (r"\b__import__\s*\(", "Dynamic import detected", 0.2),
        (r"subprocess\..*shell\s*=\s*True", "Shell injection risk", 0.4),
        (r"\bpickle\.loads?\s*\(", "Pickle deserialization risk", 0.3),
        (r"\bopen\s*\([^)]*['\"]w['\"]", "File write operation", 0.1),
        (r"requests\.(?:get|post|put|delete)\s*\(", "External HTTP call", 0.15),
        (r"socket\.\w+\s*\(", "Raw socket usage", 0.3),
        (r"ctypes\.", "ctypes FFI usage", 0.3),
    ]

    def scan(self, code: str) -> dict:
        """Scan plugin code and return security report."""
        issues: list[dict] = []
        total_penalty = 0.0

        for pattern, message, penalty in self._DANGEROUS_PATTERNS:
            matches = re.findall(pattern, code, re.IGNORECASE)
            if matches:
                issues.append({
                    "pattern": message,
                    "count": len(matches),
                    "severity": "high" if penalty > 0.25 else "medium",
                    "penalty": penalty,
                })
                total_penalty += penalty * len(matches)

        score = max(0, min(10, 10 - total_penalty))

        return {
            "score": round(score, 1),
            "issues": issues,
            "issue_count": len(issues),
            "passed": score >= 5.0,
            "recommendation": "approve" if score >= 7 else "review" if score >= 5 else "reject",
        }


class PluginReview:
    """A user review for a marketplace plugin."""

    __slots__ = ("user_id", "rating", "comment", "created_at", "helpful_count")

    def __init__(self, user_id: str, rating: float, comment: str = ""):
        self.user_id = user_id
        self.rating = max(1.0, min(5.0, rating))
        self.comment = comment[:1000]  # Limit comment length
        self.created_at = time.time()
        self.helpful_count = 0

    def to_dict(self) -> dict:
        return {
            "user_id": self.user_id[:8] + "...",
            "rating": self.rating,
            "comment": self.comment,
            "created_at": self.created_at,
            "helpful_count": self.helpful_count,
        }


def _semver_compare(v1: str, v2: str) -> int:
    """Compare two semantic versions. Returns -1, 0, or 1."""
    def parse(v: str) -> tuple[int, ...]:
        parts = re.match(r"(\d+)\.(\d+)\.(\d+)", v)
        if parts:
            return (int(parts.group(1)), int(parts.group(2)), int(parts.group(3)))
        return (0, 0, 0)
    p1, p2 = parse(v1), parse(v2)
    if p1 < p2:
        return -1
    if p1 > p2:
        return 1
    return 0


def _semver_compatible(required: str, available: str) -> bool:
    """Check if available version satisfies required (^major.minor.patch)."""
    req = re.match(r"[\^~]?(\d+)\.(\d+)\.(\d+)", required)
    avail = re.match(r"(\d+)\.(\d+)\.(\d+)", available)
    if not req or not avail:
        return True
    return int(req.group(1)) == int(avail.group(1)) and _semver_compare(available, required.lstrip("^~")) >= 0


class Marketplace:
    """Plugin marketplace with search, installation, and management."""

    _instance: Optional["Marketplace"] = None
    _lock = threading.Lock()

    def __init__(self, db_path: str = "data/marketplace.db"):
        self._plugins: dict[str, MarketplacePlugin] = {}
        self._db_path = db_path
        self._scanner = PluginSecurityScanner()
        self._rw_lock = threading.RLock()
        os.makedirs(os.path.dirname(db_path) or ".", exist_ok=True)
        self._init_db()
        self._load_plugins()

    @classmethod
    def instance(cls, db_path: str = "data/marketplace.db") -> "Marketplace":
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = cls(db_path)
        return cls._instance

    def _init_db(self) -> None:
        with sqlite3.connect(self._db_path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS plugins (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL UNIQUE,
                    data TEXT NOT NULL,
                    updated_at REAL NOT NULL
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS reviews (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    plugin_id TEXT NOT NULL,
                    user_id TEXT NOT NULL,
                    rating REAL NOT NULL,
                    comment TEXT DEFAULT '',
                    created_at REAL NOT NULL,
                    UNIQUE(plugin_id, user_id)
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS download_log (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    plugin_id TEXT NOT NULL,
                    user_id TEXT DEFAULT '',
                    downloaded_at REAL NOT NULL
                )
            """)

    def _load_plugins(self) -> None:
        try:
            with sqlite3.connect(self._db_path) as conn:
                rows = conn.execute("SELECT id, data FROM plugins").fetchall()
                for pid, data_json in rows:
                    data = json.loads(data_json)
                    plugin = MarketplacePlugin(data["name"], data.get("version", "1.0.0"))
                    for k, v in data.items():
                        if hasattr(plugin, k) and k not in ("category", "status"):
                            setattr(plugin, k, v)
                    plugin.category = PluginCategory(data.get("category", "other"))
                    plugin.status = PluginStatus(data.get("status", "draft"))
                    self._plugins[pid] = plugin
        except Exception:
            pass

    def _save_plugin(self, plugin: MarketplacePlugin) -> None:
        try:
            with sqlite3.connect(self._db_path) as conn:
                conn.execute(
                    "INSERT OR REPLACE INTO plugins (id, name, data, updated_at) VALUES (?, ?, ?, ?)",
                    (plugin.id, plugin.name, json.dumps(plugin.to_full_dict(), default=str), time.time()),
                )
        except Exception:
            pass

    def submit(self, plugin: MarketplacePlugin, code: str = "") -> dict:
        """Submit a plugin for marketplace review."""
        with self._rw_lock:
            # Validate name
            if not re.match(r"^[a-z][a-z0-9-_]{2,50}$", plugin.name):
                return {"success": False, "error": "Invalid plugin name (lowercase alphanumeric, 3-50 chars)"}

            # Check version
            if not re.match(r"^\d+\.\d+\.\d+", plugin.version):
                return {"success": False, "error": "Invalid version (use semver: x.y.z)"}

            # Security scan if code provided
            security_report = {"score": 10, "passed": True}
            if code:
                security_report = self._scanner.scan(code)
                plugin.security_score = security_report["score"]

            plugin.status = PluginStatus.PENDING_REVIEW
            plugin.updated_at = time.time()

            # Auto-approve if security score is high enough
            if security_report["passed"] and security_report["score"] >= 7:
                plugin.status = PluginStatus.APPROVED
                plugin.published_at = time.time()

            self._plugins[plugin.id] = plugin
            self._save_plugin(plugin)

            return {
                "success": True,
                "plugin_id": plugin.id,
                "status": plugin.status.value,
                "security": security_report,
            }

    def search(self, query: str = "", category: str = "", tags: list[str] = None,
               sort_by: str = "downloads", limit: int = 50) -> list[dict]:
        """Search the marketplace for plugins."""
        with self._rw_lock:
            results = []
            for plugin in self._plugins.values():
                if plugin.status != PluginStatus.APPROVED:
                    continue
                # Text search
                if query:
                    query_lower = query.lower()
                    if not (query_lower in plugin.name.lower() or
                            query_lower in plugin.description.lower() or
                            query_lower in plugin.display_name.lower()):
                        continue
                # Category filter
                if category and plugin.category.value != category:
                    continue
                # Tag filter
                if tags and not any(t in plugin.tags for t in tags):
                    continue
                results.append(plugin)

            # Sort
            if sort_by == "downloads":
                results.sort(key=lambda p: p.downloads, reverse=True)
            elif sort_by == "rating":
                results.sort(key=lambda p: p.average_rating, reverse=True)
            elif sort_by == "newest":
                results.sort(key=lambda p: p.published_at, reverse=True)
            elif sort_by == "name":
                results.sort(key=lambda p: p.name)

            return [p.to_dict() for p in results[:limit]]

    def get_plugin(self, plugin_id: str) -> Optional[dict]:
        with self._rw_lock:
            plugin = self._plugins.get(plugin_id)
            return plugin.to_full_dict() if plugin else None

    def get_by_name(self, name: str) -> Optional[dict]:
        with self._rw_lock:
            for plugin in self._plugins.values():
                if plugin.name == name:
                    return plugin.to_full_dict()
            return None

    def record_download(self, plugin_id: str, user_id: str = "") -> bool:
        with self._rw_lock:
            plugin = self._plugins.get(plugin_id)
            if not plugin:
                return False
            plugin.downloads += 1
            self._save_plugin(plugin)
            try:
                with sqlite3.connect(self._db_path) as conn:
                    conn.execute(
                        "INSERT INTO download_log (plugin_id, user_id, downloaded_at) VALUES (?, ?, ?)",
                        (plugin_id, user_id, time.time()),
                    )
            except Exception:
                pass
            return True

    def add_review(self, plugin_id: str, user_id: str, rating: float, comment: str = "") -> dict:
        with self._rw_lock:
            plugin = self._plugins.get(plugin_id)
            if not plugin:
                return {"success": False, "error": "Plugin not found"}
            review = PluginReview(user_id, rating, comment)
            plugin.rating_sum += review.rating
            plugin.rating_count += 1
            plugin.reviews.append(review.to_dict())
            if len(plugin.reviews) > 100:
                plugin.reviews = plugin.reviews[-50:]
            self._save_plugin(plugin)
            try:
                with sqlite3.connect(self._db_path) as conn:
                    conn.execute(
                        "INSERT OR REPLACE INTO reviews (plugin_id, user_id, rating, comment, created_at) "
                        "VALUES (?, ?, ?, ?, ?)",
                        (plugin_id, user_id, review.rating, review.comment, review.created_at),
                    )
            except Exception:
                pass
            return {"success": True, "new_rating": plugin.average_rating}

    def get_categories(self) -> list[dict]:
        """Get all categories with plugin counts."""
        with self._rw_lock:
            counts: dict[str, int] = {}
            for plugin in self._plugins.values():
                if plugin.status == PluginStatus.APPROVED:
                    cat = plugin.category.value
                    counts[cat] = counts.get(cat, 0) + 1
            return [{"category": c, "count": n} for c, n in sorted(counts.items())]

    def get_popular(self, limit: int = 10) -> list[dict]:
        return self.search(sort_by="downloads", limit=limit)

    def get_top_rated(self, limit: int = 10) -> list[dict]:
        return self.search(sort_by="rating", limit=limit)

    def get_newest(self, limit: int = 10) -> list[dict]:
        return self.search(sort_by="newest", limit=limit)

    def stats(self) -> dict:
        with self._rw_lock:
            total = len(self._plugins)
            approved = sum(1 for p in self._plugins.values() if p.status == PluginStatus.APPROVED)
            total_downloads = sum(p.downloads for p in self._plugins.values())
            return {
                "total_plugins": total,
                "approved": approved,
                "pending": sum(1 for p in self._plugins.values() if p.status == PluginStatus.PENDING_REVIEW),
                "total_downloads": total_downloads,
                "categories": len(set(p.category for p in self._plugins.values())),
            }


# --- Module-level convenience ---

def get_marketplace() -> Marketplace:
    return Marketplace.instance()
