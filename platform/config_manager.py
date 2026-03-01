"""Hierarchical configuration management with schema validation, hot-reload, and environment override.

Supports config resolution in this priority order:
  CLI args > Environment vars > Config file (.toml) > Defaults

Features:
- Schema validation with type checking
- Hot-reload for non-sensitive config
- Secret masking in logs
- Environment variable interpolation
- Namespace-based config grouping
"""

import os
import json
import time
import threading
from typing import Any, Optional, Callable
from enum import Enum


class ConfigSource(Enum):
    DEFAULT = "default"
    FILE = "file"
    ENV = "env"
    CLI = "cli"
    RUNTIME = "runtime"


class ConfigValueType(Enum):
    STRING = "string"
    INT = "int"
    FLOAT = "float"
    BOOL = "bool"
    LIST = "list"
    DICT = "dict"


class ConfigSchema:
    """Schema definition for a single config key."""

    __slots__ = ("key", "value_type", "default", "description", "secret", "mutable", "validator")

    def __init__(
        self,
        key: str,
        value_type: ConfigValueType = ConfigValueType.STRING,
        default: Any = None,
        description: str = "",
        secret: bool = False,
        mutable: bool = True,
        validator: Optional[Callable[[Any], bool]] = None,
    ):
        self.key = key
        self.value_type = value_type
        self.default = default
        self.description = description
        self.secret = secret
        self.mutable = mutable
        self.validator = validator

    def validate(self, value: Any) -> tuple[bool, str]:
        """Validate a value against this schema."""
        if value is None:
            if self.default is None:
                return True, ""
            return True, ""

        type_map = {
            ConfigValueType.STRING: str,
            ConfigValueType.INT: int,
            ConfigValueType.FLOAT: (int, float),
            ConfigValueType.BOOL: bool,
            ConfigValueType.LIST: list,
            ConfigValueType.DICT: dict,
        }
        expected = type_map.get(self.value_type)
        if expected and not isinstance(value, expected):
            return False, f"Expected {self.value_type.value}, got {type(value).__name__}"

        if self.validator and not self.validator(value):
            return False, f"Custom validation failed for '{self.key}'"

        return True, ""

    def coerce(self, raw: str) -> Any:
        """Coerce a string value to the expected type."""
        if self.value_type == ConfigValueType.STRING:
            return raw
        if self.value_type == ConfigValueType.INT:
            return int(raw)
        if self.value_type == ConfigValueType.FLOAT:
            return float(raw)
        if self.value_type == ConfigValueType.BOOL:
            return raw.lower() in ("true", "1", "yes", "on")
        if self.value_type in (ConfigValueType.LIST, ConfigValueType.DICT):
            return json.loads(raw)
        return raw


class ConfigEntry:
    """A resolved config value with its source."""

    __slots__ = ("key", "value", "source", "timestamp")

    def __init__(self, key: str, value: Any, source: ConfigSource):
        self.key = key
        self.value = value
        self.source = source
        self.timestamp = time.time()


class ConfigNamespace:
    """A group of related configuration values."""

    def __init__(self, name: str):
        self.name = name
        self._schemas: dict[str, ConfigSchema] = {}
        self._values: dict[str, ConfigEntry] = {}
        self._lock = threading.RLock()

    def define(self, schema: ConfigSchema) -> None:
        """Register a config key schema."""
        full_key = f"{self.name}.{schema.key}" if self.name else schema.key
        schema.key = full_key
        self._schemas[full_key] = schema
        if schema.default is not None:
            self._values[full_key] = ConfigEntry(full_key, schema.default, ConfigSource.DEFAULT)

    def get(self, key: str) -> Any:
        full_key = f"{self.name}.{key}" if self.name else key
        with self._lock:
            entry = self._values.get(full_key)
            if entry:
                return entry.value
            schema = self._schemas.get(full_key)
            return schema.default if schema else None

    def set(self, key: str, value: Any, source: ConfigSource = ConfigSource.RUNTIME) -> tuple[bool, str]:
        full_key = f"{self.name}.{key}" if self.name else key
        schema = self._schemas.get(full_key)
        if schema:
            if source == ConfigSource.RUNTIME and not schema.mutable:
                return False, f"Config '{full_key}' is immutable"
            ok, err = schema.validate(value)
            if not ok:
                return False, err
        with self._lock:
            self._values[full_key] = ConfigEntry(full_key, value, source)
        return True, ""

    def all_entries(self) -> dict[str, ConfigEntry]:
        with self._lock:
            return dict(self._values)


class ConfigManager:
    """Central configuration manager with multi-source resolution and hot-reload."""

    _instance: Optional["ConfigManager"] = None
    _lock = threading.Lock()

    def __init__(self):
        self._namespaces: dict[str, ConfigNamespace] = {}
        self._config_file: str = ""
        self._watchers: list[Callable[[str, Any, Any], None]] = []
        self._file_mtime: float = 0
        self._reload_lock = threading.Lock()
        self._env_prefix = "CONTEXTOS_"
        self._setup_defaults()

    @classmethod
    def instance(cls) -> "ConfigManager":
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = cls()
        return cls._instance

    def _setup_defaults(self) -> None:
        """Register all default configuration schemas."""
        # Server config
        server = self.namespace("server")
        server.define(ConfigSchema("host", ConfigValueType.STRING, "127.0.0.1", "Server bind host"))
        server.define(ConfigSchema("port", ConfigValueType.INT, 8000, "Server bind port", validator=lambda v: 1 <= v <= 65535))
        server.define(ConfigSchema("workers", ConfigValueType.INT, 4, "Worker thread count", validator=lambda v: v > 0))
        server.define(ConfigSchema("cors_origins", ConfigValueType.LIST, ["*"], "Allowed CORS origins"))
        server.define(ConfigSchema("max_request_size", ConfigValueType.INT, 10 * 1024 * 1024, "Max request body bytes"))
        server.define(ConfigSchema("request_timeout", ConfigValueType.INT, 120, "Request timeout seconds"))

        # AI config
        ai = self.namespace("ai")
        ai.define(ConfigSchema("provider", ConfigValueType.STRING, "gemini", "AI provider (gemini|openai|local)"))
        ai.define(ConfigSchema("api_key", ConfigValueType.STRING, "", "AI provider API key", secret=True))
        ai.define(ConfigSchema("model", ConfigValueType.STRING, "gemini-2.0-flash", "Default model name"))
        ai.define(ConfigSchema("max_tokens", ConfigValueType.INT, 4096, "Max tokens per response"))
        ai.define(ConfigSchema("temperature", ConfigValueType.FLOAT, 0.3, "Generation temperature"))
        ai.define(ConfigSchema("timeout", ConfigValueType.INT, 60, "AI API timeout seconds"))
        ai.define(ConfigSchema("max_retries", ConfigValueType.INT, 3, "API call retry count"))
        ai.define(ConfigSchema("cache_responses", ConfigValueType.BOOL, True, "Cache AI responses"))

        # Agent config
        agent = self.namespace("agent")
        agent.define(ConfigSchema("max_steps", ConfigValueType.INT, 10, "Max agent steps per task"))
        agent.define(ConfigSchema("max_retries", ConfigValueType.INT, 3, "Max self-correction retries"))
        agent.define(ConfigSchema("planning_enabled", ConfigValueType.BOOL, True, "Enable task planning"))
        agent.define(ConfigSchema("memory_limit_mb", ConfigValueType.INT, 256, "Agent memory limit"))
        agent.define(ConfigSchema("tool_timeout", ConfigValueType.INT, 30, "Tool execution timeout"))

        # Database config
        db = self.namespace("database")
        db.define(ConfigSchema("path", ConfigValueType.STRING, "data/contextos.db", "SQLite database path"))
        db.define(ConfigSchema("pool_size", ConfigValueType.INT, 5, "Connection pool size"))
        db.define(ConfigSchema("wal_mode", ConfigValueType.BOOL, True, "Enable WAL mode"))
        db.define(ConfigSchema("busy_timeout", ConfigValueType.INT, 5000, "Busy timeout ms"))

        # Logging config
        log = self.namespace("logging")
        log.define(ConfigSchema("level", ConfigValueType.STRING, "INFO", "Log level"))
        log.define(ConfigSchema("dir", ConfigValueType.STRING, "data/logs", "Log directory"))
        log.define(ConfigSchema("max_size_mb", ConfigValueType.FLOAT, 50, "Max log file size MB"))
        log.define(ConfigSchema("max_files", ConfigValueType.INT, 10, "Max rotated log files"))
        log.define(ConfigSchema("json_format", ConfigValueType.BOOL, True, "JSON log format"))

        # Cache config
        cache = self.namespace("cache")
        cache.define(ConfigSchema("enabled", ConfigValueType.BOOL, True, "Enable response caching"))
        cache.define(ConfigSchema("max_size_mb", ConfigValueType.INT, 512, "Cache size limit MB"))
        cache.define(ConfigSchema("ttl_seconds", ConfigValueType.INT, 3600, "Default TTL seconds"))
        cache.define(ConfigSchema("strategy", ConfigValueType.STRING, "lru", "Eviction strategy"))

        # Security config
        sec = self.namespace("security")
        sec.define(ConfigSchema("rate_limit_rpm", ConfigValueType.INT, 60, "Rate limit requests/minute"))
        sec.define(ConfigSchema("max_sessions", ConfigValueType.INT, 100, "Max concurrent sessions"))
        sec.define(ConfigSchema("session_ttl", ConfigValueType.INT, 7200, "Session TTL seconds"))
        sec.define(ConfigSchema("enable_csrf", ConfigValueType.BOOL, True, "Enable CSRF protection"))
        sec.define(ConfigSchema("allowed_hosts", ConfigValueType.LIST, ["localhost", "127.0.0.1"], "Allowed hostnames"))

        # Billing / Tier config
        billing = self.namespace("billing")
        billing.define(ConfigSchema("enabled", ConfigValueType.BOOL, False, "Enable billing enforcement"))
        billing.define(ConfigSchema("free_daily_limit", ConfigValueType.INT, 50, "Free tier daily request limit"))
        billing.define(ConfigSchema("pro_daily_limit", ConfigValueType.INT, 2000, "Pro tier daily request limit"))
        billing.define(ConfigSchema("stripe_key", ConfigValueType.STRING, "", "Stripe API key", secret=True))

    def namespace(self, name: str) -> ConfigNamespace:
        """Get or create a configuration namespace."""
        if name not in self._namespaces:
            self._namespaces[name] = ConfigNamespace(name)
        return self._namespaces[name]

    def get(self, key: str) -> Any:
        """Get config value by fully qualified key (e.g., 'server.port')."""
        parts = key.split(".", 1)
        if len(parts) == 2:
            ns = self._namespaces.get(parts[0])
            if ns:
                return ns.get(parts[1])
        # Search all namespaces
        for ns in self._namespaces.values():
            val = ns.get(key)
            if val is not None:
                return val
        return None

    def set(self, key: str, value: Any, source: ConfigSource = ConfigSource.RUNTIME) -> tuple[bool, str]:
        """Set a config value."""
        parts = key.split(".", 1)
        if len(parts) == 2:
            ns = self._namespaces.get(parts[0])
            if ns:
                old = ns.get(parts[1])
                ok, err = ns.set(parts[1], value, source)
                if ok:
                    self._notify_watchers(key, old, value)
                return ok, err
        return False, f"Unknown config key: {key}"

    def load_from_file(self, path: str) -> tuple[bool, list[str]]:
        """Load config from a TOML-like file (simplified key=value parser)."""
        self._config_file = os.path.abspath(path)
        errors: list[str] = []
        if not os.path.exists(self._config_file):
            return True, []
        try:
            self._file_mtime = os.path.getmtime(self._config_file)
            current_section = ""
            with open(self._config_file, "r", encoding="utf-8") as f:
                for line_no, line in enumerate(f, 1):
                    line = line.strip()
                    if not line or line.startswith("#"):
                        continue
                    if line.startswith("[") and line.endswith("]"):
                        current_section = line[1:-1].strip()
                        continue
                    if "=" in line:
                        key, _, raw_value = line.partition("=")
                        key = key.strip()
                        raw_value = raw_value.strip().strip('"').strip("'")
                        full_key = f"{current_section}.{key}" if current_section else key
                        # Type coercion
                        ns_name = current_section
                        ns = self._namespaces.get(ns_name)
                        if ns:
                            schema = ns._schemas.get(full_key)
                            if schema:
                                try:
                                    value = schema.coerce(raw_value)
                                    ok, err = ns.set(key, value, ConfigSource.FILE)
                                    if not ok:
                                        errors.append(f"Line {line_no}: {err}")
                                except (ValueError, json.JSONDecodeError) as e:
                                    errors.append(f"Line {line_no}: Cannot parse '{full_key}': {e}")
            return len(errors) == 0, errors
        except Exception as e:
            return False, [str(e)]

    def load_from_env(self) -> int:
        """Load config from environment variables. Returns count of values loaded."""
        count = 0
        for env_key, env_val in os.environ.items():
            if not env_key.startswith(self._env_prefix):
                continue
            # CONTEXTOS_SERVER_PORT -> server.port
            config_key = env_key[len(self._env_prefix):].lower().replace("__", ".")
            if "__" not in env_key[len(self._env_prefix):]:
                config_key = env_key[len(self._env_prefix):].lower().replace("_", ".", 1)
            parts = config_key.split(".", 1)
            if len(parts) == 2:
                ns = self._namespaces.get(parts[0])
                if ns:
                    schema = ns._schemas.get(config_key)
                    if schema:
                        try:
                            value = schema.coerce(env_val)
                            ns.set(parts[1], value, ConfigSource.ENV)
                            count += 1
                        except (ValueError, json.JSONDecodeError):
                            pass
        return count

    def load_from_cli_args(self, args: dict[str, Any]) -> int:
        """Load config from CLI argument dict."""
        count = 0
        for key, value in args.items():
            ok, _ = self.set(key, value, ConfigSource.CLI)
            if ok:
                count += 1
        return count

    def check_for_reload(self) -> bool:
        """Check if config file changed and reload if needed."""
        if not self._config_file or not os.path.exists(self._config_file):
            return False
        with self._reload_lock:
            current_mtime = os.path.getmtime(self._config_file)
            if current_mtime > self._file_mtime:
                self.load_from_file(self._config_file)
                return True
        return False

    def add_watcher(self, callback: Callable[[str, Any, Any], None]) -> None:
        """Register a callback for config changes: callback(key, old_value, new_value)."""
        self._watchers.append(callback)

    def _notify_watchers(self, key: str, old_value: Any, new_value: Any) -> None:
        for watcher in self._watchers:
            try:
                watcher(key, old_value, new_value)
            except Exception:
                pass

    def export_safe(self) -> dict[str, Any]:
        """Export all config values with secrets masked."""
        result: dict[str, Any] = {}
        for ns_name, ns in self._namespaces.items():
            for key, entry in ns.all_entries().items():
                schema = ns._schemas.get(key)
                if schema and schema.secret:
                    result[key] = "***REDACTED***" if entry.value else ""
                else:
                    result[key] = entry.value
        return result

    def to_dict(self) -> dict[str, Any]:
        """Export all config values (including secrets) as a flat dict."""
        result: dict[str, Any] = {}
        for ns in self._namespaces.values():
            for key, entry in ns.all_entries().items():
                result[key] = entry.value
        return result


# --- Module-level convenience ---

_manager: Optional[ConfigManager] = None


def get_config() -> ConfigManager:
    """Get the global ConfigManager singleton."""
    return ConfigManager.instance()


def cfg_get(key: str) -> Any:
    """Get a configuration value by key."""
    return ConfigManager.instance().get(key)


def cfg_set(key: str, value: Any) -> tuple[bool, str]:
    """Set a configuration value."""
    return ConfigManager.instance().set(key, value)
