"""Configuration management with TOML file support and hot-reload."""

import os
import sys
import json
import time
import threading
from pathlib import Path
from typing import Any, Optional

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
PLUGINS_DIR = BASE_DIR / "plugins"
STATIC_DIR = BASE_DIR / "static"
TEMPLATES_DIR = BASE_DIR / "templates"
CONFIG_PATH = BASE_DIR / "config.toml"

_DEFAULTS = {
    "server": {
        "host": "127.0.0.1",
        "port": 8000,
        "workers": 1,
        "cors_origins": ["http://localhost:8000", "http://127.0.0.1:8000"],
        "response_compression": True,
        "graceful_shutdown_timeout": 10,
        "static_cache_max_age": 3600,
    },
    "database": {
        "path": str(DATA_DIR / "platform.db"),
        "pool_size": 5,
        "journal_mode": "WAL",
        "synchronous": "NORMAL",
        "cache_size": -64000,
    },
    "ai": {
        "default_model": "gpt-4",
        "temperature": 0.2,
        "max_tokens": 4096,
        "streaming": True,
        "timeout": 60,
        "api_key_env": "OPENAI_API_KEY",
    },
    "features": {
        "code_generation": True,
        "project_scaffold": True,
        "code_review": True,
        "refactoring": True,
        "multi_file": True,
        "explain_code": True,
        "convert_language": True,
        "fix_code": True,
        "api_from_schema": True,
        "nl_to_sql": True,
        "dependency_analyzer": True,
        "regex_builder": True,
        "git_diff_summary": True,
        "doc_generator": True,
        "performance_profiler": True,
        "shell_command": True,
        "boilerplate_stripper": True,
        "learning_mode": True,
    },
    "rate_limiting": {
        "enabled": True,
        "default_rpm": 60,
        "default_burst": 10,
        "per_feature": {},
    },
    "metering": {
        "enabled": True,
        "persist_interval_seconds": 30,
    },
    "session": {
        "ttl_seconds": 86400,
        "max_sessions": 1000,
    },
    "logging": {
        "level": "INFO",
        "format": "json",
    },
    "hot_reload": {
        "enabled": True,
        "watch_interval": 1.0,
    },
    "plugins": {
        "directory": str(PLUGINS_DIR),
        "auto_load": True,
    },
    "ui": {
        "theme": "dark",
        "syntax_theme": "monokai",
        "page_size": 50,
    },
}


def _deep_merge(base: dict, override: dict) -> dict:
    result = base.copy()
    for k, v in override.items():
        if k in result and isinstance(result[k], dict) and isinstance(v, dict):
            result[k] = _deep_merge(result[k], v)
        else:
            result[k] = v
    return result


def _parse_toml(path: Path) -> dict:
    if sys.version_info >= (3, 11):
        import tomllib
        with open(path, "rb") as f:
            return tomllib.load(f)
    else:
        data = {}
        current_section = data
        section_name = None
        with open(path, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                if line.startswith("[") and line.endswith("]"):
                    section_name = line[1:-1].strip()
                    parts = section_name.split(".")
                    current_section = data
                    for part in parts:
                        if part not in current_section:
                            current_section[part] = {}
                        current_section = current_section[part]
                elif "=" in line:
                    key, _, value = line.partition("=")
                    key = key.strip()
                    value = value.strip()
                    if value.startswith('"') and value.endswith('"'):
                        parsed = value[1:-1]
                    elif value.startswith("'") and value.endswith("'"):
                        parsed = value[1:-1]
                    elif value.lower() == "true":
                        parsed = True
                    elif value.lower() == "false":
                        parsed = False
                    elif value.startswith("["):
                        try:
                            parsed = json.loads(value)
                        except json.JSONDecodeError:
                            parsed = value
                    else:
                        try:
                            parsed = int(value)
                        except ValueError:
                            try:
                                parsed = float(value)
                            except ValueError:
                                parsed = value
                    current_section[key] = parsed
        return data


class Config:
    __slots__ = ("_data", "_lock", "_mtime", "_watcher", "_callbacks")

    def __init__(self):
        self._data: dict = {}
        self._lock = threading.RLock()
        self._mtime: float = 0.0
        self._watcher: Optional[threading.Thread] = None
        self._callbacks: list = []
        self.reload()

    def reload(self):
        with self._lock:
            self._data = _DEFAULTS.copy()
            self._data = _deep_merge(_DEFAULTS, {})
            if CONFIG_PATH.exists():
                try:
                    file_config = _parse_toml(CONFIG_PATH)
                    self._data = _deep_merge(self._data, file_config)
                    self._mtime = CONFIG_PATH.stat().st_mtime
                except Exception:
                    pass
            DATA_DIR.mkdir(parents=True, exist_ok=True)
            PLUGINS_DIR.mkdir(parents=True, exist_ok=True)
            STATIC_DIR.mkdir(parents=True, exist_ok=True)
            TEMPLATES_DIR.mkdir(parents=True, exist_ok=True)

    def get(self, section: str, key: Optional[str] = None, default: Any = None) -> Any:
        with self._lock:
            s = self._data.get(section, {})
            if key is None:
                return s if s else default
            return s.get(key, default)

    def set(self, section: str, key: str, value: Any):
        with self._lock:
            if section not in self._data:
                self._data[section] = {}
            self._data[section][key] = value

    def is_feature_enabled(self, feature_name: str) -> bool:
        return self.get("features", feature_name, False)

    def on_reload(self, callback):
        self._callbacks.append(callback)

    def start_watcher(self):
        if not self.get("hot_reload", "enabled", True):
            return
        if self._watcher and self._watcher.is_alive():
            return
        self._watcher = threading.Thread(target=self._watch_loop, daemon=True)
        self._watcher.start()

    def stop_watcher(self):
        pass

    def _watch_loop(self):
        interval = self.get("hot_reload", "watch_interval", 1.0)
        while True:
            time.sleep(interval)
            if CONFIG_PATH.exists():
                try:
                    mtime = CONFIG_PATH.stat().st_mtime
                    if mtime > self._mtime:
                        self.reload()
                        for cb in self._callbacks:
                            try:
                                cb(self)
                            except Exception:
                                pass
                except Exception:
                    pass

    @property
    def data(self) -> dict:
        with self._lock:
            return self._data.copy()

    def __getitem__(self, key: str) -> Any:
        return self._data[key]

    def __contains__(self, key: str) -> bool:
        return key in self._data


cfg = Config()
