"""Runtime feature flag system with user/tier targeting, gradual rollout, and persistence.

Features:
- Boolean, percentage-based, and variant feature flags
- User segment targeting (by tier, user ID, region)
- Gradual rollout with sticky assignment
- Override support for testing
- Persistence to SQLite for flag state
- Change audit trail
- Thread-safe evaluation
"""

import os
import json
import time
import hashlib
import sqlite3
import threading
from typing import Any, Optional
from enum import Enum


class FlagType(Enum):
    BOOLEAN = "boolean"
    PERCENTAGE = "percentage"
    VARIANT = "variant"


class FlagState(Enum):
    ENABLED = "enabled"
    DISABLED = "disabled"
    CONDITIONAL = "conditional"


class TargetRule:
    """A rule that determines if a user matches a feature flag target."""

    __slots__ = ("attribute", "operator", "value")

    OPERATORS = {"eq", "neq", "in", "not_in", "gt", "lt", "gte", "lte", "contains"}

    def __init__(self, attribute: str, operator: str, value: Any):
        if operator not in self.OPERATORS:
            raise ValueError(f"Unknown operator: {operator}")
        self.attribute = attribute
        self.operator = operator
        self.value = value

    def evaluate(self, context: dict) -> bool:
        """Evaluate this rule against a user context dict."""
        ctx_value = context.get(self.attribute)
        if ctx_value is None:
            return False
        try:
            if self.operator == "eq":
                return ctx_value == self.value
            if self.operator == "neq":
                return ctx_value != self.value
            if self.operator == "in":
                return ctx_value in self.value
            if self.operator == "not_in":
                return ctx_value not in self.value
            if self.operator == "gt":
                return ctx_value > self.value
            if self.operator == "lt":
                return ctx_value < self.value
            if self.operator == "gte":
                return ctx_value >= self.value
            if self.operator == "lte":
                return ctx_value <= self.value
            if self.operator == "contains":
                return self.value in ctx_value
        except (TypeError, ValueError):
            return False
        return False

    def to_dict(self) -> dict:
        return {"attribute": self.attribute, "operator": self.operator, "value": self.value}

    @classmethod
    def from_dict(cls, data: dict) -> "TargetRule":
        return cls(data["attribute"], data["operator"], data["value"])


class FeatureFlag:
    """A single feature flag definition with targeting rules."""

    __slots__ = (
        "key", "name", "description", "flag_type", "state",
        "default_value", "percentage", "variants", "rules",
        "created_at", "updated_at", "tags",
    )

    def __init__(
        self,
        key: str,
        name: str = "",
        description: str = "",
        flag_type: FlagType = FlagType.BOOLEAN,
        state: FlagState = FlagState.DISABLED,
        default_value: Any = False,
        percentage: float = 0.0,
        variants: dict[str, Any] = None,
        rules: list[TargetRule] = None,
        tags: list[str] = None,
    ):
        self.key = key
        self.name = name or key
        self.description = description
        self.flag_type = flag_type
        self.state = state
        self.default_value = default_value
        self.percentage = max(0.0, min(100.0, percentage))
        self.variants = variants or {}
        self.rules = rules or []
        self.tags = tags or []
        self.created_at = time.time()
        self.updated_at = self.created_at

    def evaluate(self, context: dict = None) -> Any:
        """Evaluate the flag for a given user context."""
        context = context or {}

        if self.state == FlagState.DISABLED:
            return self.default_value

        if self.state == FlagState.ENABLED:
            if self.flag_type == FlagType.BOOLEAN:
                return True
            if self.flag_type == FlagType.PERCENTAGE:
                return self._check_percentage(context)
            if self.flag_type == FlagType.VARIANT:
                return self._resolve_variant(context)
            return True

        # CONDITIONAL — evaluate rules
        if self.rules:
            all_match = all(rule.evaluate(context) for rule in self.rules)
            if all_match:
                if self.flag_type == FlagType.PERCENTAGE:
                    return self._check_percentage(context)
                if self.flag_type == FlagType.VARIANT:
                    return self._resolve_variant(context)
                return True

        return self.default_value

    def _check_percentage(self, context: dict) -> bool:
        """Sticky percentage-based rollout using user ID hash."""
        user_id = str(context.get("user_id", context.get("session_id", "")))
        if not user_id:
            return False
        # Deterministic hash for sticky assignment
        hash_input = f"{self.key}:{user_id}"
        hash_val = int(hashlib.md5(hash_input.encode()).hexdigest()[:8], 16)
        bucket = (hash_val % 10000) / 100.0  # 0.00 to 99.99
        return bucket < self.percentage

    def _resolve_variant(self, context: dict) -> Any:
        """Resolve which variant to serve based on context."""
        if not self.variants:
            return self.default_value
        # Check for matching variant rules
        for variant_key, variant_value in self.variants.items():
            if isinstance(variant_value, dict) and "rules" in variant_value:
                rules = [TargetRule.from_dict(r) for r in variant_value["rules"]]
                if all(r.evaluate(context) for r in rules):
                    return variant_value.get("value", variant_key)
        # Hash-based variant assignment
        user_id = str(context.get("user_id", ""))
        if user_id and self.variants:
            keys = sorted(self.variants.keys())
            hash_val = int(hashlib.md5(f"{self.key}:{user_id}".encode()).hexdigest()[:8], 16)
            idx = hash_val % len(keys)
            chosen = keys[idx]
            return self.variants[chosen].get("value", chosen) if isinstance(self.variants[chosen], dict) else self.variants[chosen]
        return self.default_value

    def to_dict(self) -> dict:
        return {
            "key": self.key,
            "name": self.name,
            "description": self.description,
            "type": self.flag_type.value,
            "state": self.state.value,
            "default_value": self.default_value,
            "percentage": self.percentage,
            "variants": self.variants,
            "rules": [r.to_dict() for r in self.rules],
            "tags": self.tags,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }

    @classmethod
    def from_dict(cls, data: dict) -> "FeatureFlag":
        flag = cls(
            key=data["key"],
            name=data.get("name", ""),
            description=data.get("description", ""),
            flag_type=FlagType(data.get("type", "boolean")),
            state=FlagState(data.get("state", "disabled")),
            default_value=data.get("default_value", False),
            percentage=data.get("percentage", 0),
            variants=data.get("variants"),
            rules=[TargetRule.from_dict(r) for r in data.get("rules", [])],
            tags=data.get("tags"),
        )
        flag.created_at = data.get("created_at", flag.created_at)
        flag.updated_at = data.get("updated_at", flag.updated_at)
        return flag


class FlagAuditEntry:
    """Record of a flag change for audit trail."""

    __slots__ = ("flag_key", "action", "old_value", "new_value", "changed_by", "timestamp")

    def __init__(self, flag_key: str, action: str, old_value: Any = None,
                 new_value: Any = None, changed_by: str = "system"):
        self.flag_key = flag_key
        self.action = action
        self.old_value = old_value
        self.new_value = new_value
        self.changed_by = changed_by
        self.timestamp = time.time()

    def to_dict(self) -> dict:
        return {
            "flag_key": self.flag_key,
            "action": self.action,
            "old_value": self.old_value,
            "new_value": self.new_value,
            "changed_by": self.changed_by,
            "timestamp": self.timestamp,
        }


class FeatureFlagService:
    """Central feature flag management service with persistence and audit."""

    _instance: Optional["FeatureFlagService"] = None
    _lock = threading.Lock()

    def __init__(self, db_path: str = "data/feature_flags.db"):
        self._flags: dict[str, FeatureFlag] = {}
        self._overrides: dict[str, dict[str, Any]] = {}  # user_id -> {flag_key: value}
        self._db_path = db_path
        self._rw_lock = threading.RLock()
        self._audit_log: list[FlagAuditEntry] = []
        os.makedirs(os.path.dirname(db_path) or ".", exist_ok=True)
        self._init_db()
        self._load_flags()

    @classmethod
    def instance(cls, db_path: str = "data/feature_flags.db") -> "FeatureFlagService":
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = cls(db_path)
        return cls._instance

    def _init_db(self) -> None:
        with sqlite3.connect(self._db_path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS flags (
                    key TEXT PRIMARY KEY,
                    data TEXT NOT NULL,
                    updated_at REAL NOT NULL
                )
            """)
            conn.execute("""
                CREATE TABLE IF NOT EXISTS flag_audit (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    flag_key TEXT NOT NULL,
                    action TEXT NOT NULL,
                    old_value TEXT,
                    new_value TEXT,
                    changed_by TEXT DEFAULT 'system',
                    timestamp REAL NOT NULL
                )
            """)

    def _load_flags(self) -> None:
        try:
            with sqlite3.connect(self._db_path) as conn:
                rows = conn.execute("SELECT key, data FROM flags").fetchall()
                for key, data_json in rows:
                    self._flags[key] = FeatureFlag.from_dict(json.loads(data_json))
        except Exception:
            pass

    def _save_flag(self, flag: FeatureFlag) -> None:
        try:
            with sqlite3.connect(self._db_path) as conn:
                conn.execute(
                    "INSERT OR REPLACE INTO flags (key, data, updated_at) VALUES (?, ?, ?)",
                    (flag.key, json.dumps(flag.to_dict(), default=str), time.time()),
                )
        except Exception:
            pass

    def _log_audit(self, entry: FlagAuditEntry) -> None:
        self._audit_log.append(entry)
        try:
            with sqlite3.connect(self._db_path) as conn:
                conn.execute(
                    """INSERT INTO flag_audit (flag_key, action, old_value, new_value, changed_by, timestamp)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (entry.flag_key, entry.action,
                     json.dumps(entry.old_value, default=str) if entry.old_value is not None else None,
                     json.dumps(entry.new_value, default=str) if entry.new_value is not None else None,
                     entry.changed_by, entry.timestamp),
                )
        except Exception:
            pass

    def register(self, flag: FeatureFlag) -> None:
        """Register or update a feature flag."""
        with self._rw_lock:
            old = self._flags.get(flag.key)
            self._flags[flag.key] = flag
            self._save_flag(flag)
            self._log_audit(FlagAuditEntry(
                flag.key, "register" if not old else "update",
                old.to_dict() if old else None, flag.to_dict(),
            ))

    def enable(self, key: str, changed_by: str = "system") -> bool:
        with self._rw_lock:
            flag = self._flags.get(key)
            if not flag:
                return False
            old_state = flag.state
            flag.state = FlagState.ENABLED
            flag.updated_at = time.time()
            self._save_flag(flag)
            self._log_audit(FlagAuditEntry(key, "enable", old_state.value, "enabled", changed_by))
            return True

    def disable(self, key: str, changed_by: str = "system") -> bool:
        with self._rw_lock:
            flag = self._flags.get(key)
            if not flag:
                return False
            old_state = flag.state
            flag.state = FlagState.DISABLED
            flag.updated_at = time.time()
            self._save_flag(flag)
            self._log_audit(FlagAuditEntry(key, "disable", old_state.value, "disabled", changed_by))
            return True

    def set_percentage(self, key: str, percentage: float, changed_by: str = "system") -> bool:
        with self._rw_lock:
            flag = self._flags.get(key)
            if not flag:
                return False
            old_pct = flag.percentage
            flag.percentage = max(0, min(100, percentage))
            flag.updated_at = time.time()
            self._save_flag(flag)
            self._log_audit(FlagAuditEntry(key, "set_percentage", old_pct, flag.percentage, changed_by))
            return True

    def is_enabled(self, key: str, context: dict = None) -> bool:
        """Check if a boolean feature flag is enabled for the given context."""
        context = context or {}
        # Check overrides first
        user_id = context.get("user_id", "")
        if user_id and user_id in self._overrides:
            override = self._overrides[user_id].get(key)
            if override is not None:
                return bool(override)
        with self._rw_lock:
            flag = self._flags.get(key)
            if not flag:
                return False
            return bool(flag.evaluate(context))

    def get_value(self, key: str, context: dict = None) -> Any:
        """Get the resolved value of a flag (for variant/percentage flags)."""
        context = context or {}
        user_id = context.get("user_id", "")
        if user_id and user_id in self._overrides:
            override = self._overrides[user_id].get(key)
            if override is not None:
                return override
        with self._rw_lock:
            flag = self._flags.get(key)
            if not flag:
                return None
            return flag.evaluate(context)

    def set_override(self, user_id: str, flag_key: str, value: Any) -> None:
        """Set a user-specific override for testing."""
        if user_id not in self._overrides:
            self._overrides[user_id] = {}
        self._overrides[user_id][flag_key] = value

    def clear_override(self, user_id: str, flag_key: str = "") -> None:
        if user_id in self._overrides:
            if flag_key:
                self._overrides[user_id].pop(flag_key, None)
            else:
                del self._overrides[user_id]

    def list_flags(self, tag: str = "") -> list[dict]:
        with self._rw_lock:
            flags = list(self._flags.values())
            if tag:
                flags = [f for f in flags if tag in f.tags]
            return [f.to_dict() for f in flags]

    def get_flag(self, key: str) -> Optional[dict]:
        with self._rw_lock:
            flag = self._flags.get(key)
            return flag.to_dict() if flag else None

    def delete(self, key: str, changed_by: str = "system") -> bool:
        with self._rw_lock:
            flag = self._flags.pop(key, None)
            if not flag:
                return False
            try:
                with sqlite3.connect(self._db_path) as conn:
                    conn.execute("DELETE FROM flags WHERE key = ?", (key,))
            except Exception:
                pass
            self._log_audit(FlagAuditEntry(key, "delete", flag.to_dict(), None, changed_by))
            return True

    def get_audit_log(self, flag_key: str = "", limit: int = 100) -> list[dict]:
        try:
            with sqlite3.connect(self._db_path) as conn:
                if flag_key:
                    rows = conn.execute(
                        "SELECT flag_key, action, old_value, new_value, changed_by, timestamp "
                        "FROM flag_audit WHERE flag_key = ? ORDER BY timestamp DESC LIMIT ?",
                        (flag_key, limit),
                    ).fetchall()
                else:
                    rows = conn.execute(
                        "SELECT flag_key, action, old_value, new_value, changed_by, timestamp "
                        "FROM flag_audit ORDER BY timestamp DESC LIMIT ?",
                        (limit,),
                    ).fetchall()
                return [
                    {"flag_key": r[0], "action": r[1], "old_value": r[2],
                     "new_value": r[3], "changed_by": r[4], "timestamp": r[5]}
                    for r in rows
                ]
        except Exception:
            return []


# --- Module-level convenience ---

def get_flag_service(db_path: str = "data/feature_flags.db") -> FeatureFlagService:
    return FeatureFlagService.instance(db_path)


def is_feature_enabled(key: str, context: dict = None) -> bool:
    return FeatureFlagService.instance().is_enabled(key, context)


def get_feature_value(key: str, context: dict = None) -> Any:
    return FeatureFlagService.instance().get_value(key, context)
