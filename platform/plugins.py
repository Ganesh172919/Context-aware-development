"""Plugin system with hot-reload, decorator API, and lifecycle management."""

import os
import sys
import time
import importlib
import importlib.util
import threading
from pathlib import Path
from typing import Any, Callable, Optional
from config import cfg, PLUGINS_DIR
import database as db


class PluginCapability:
    __slots__ = ("name", "handler", "description", "plugin_name")

    def __init__(self, name: str, handler: Callable, description: str = "", plugin_name: str = ""):
        self.name = name
        self.handler = handler
        self.description = description
        self.plugin_name = plugin_name


class PluginRegistry:
    __slots__ = ("tools", "ui_pages", "endpoints", "strategies", "languages", "_lock")

    def __init__(self):
        self.tools: dict[str, PluginCapability] = {}
        self.ui_pages: dict[str, PluginCapability] = {}
        self.endpoints: dict[str, PluginCapability] = {}
        self.strategies: dict[str, PluginCapability] = {}
        self.languages: dict[str, PluginCapability] = {}
        self._lock = threading.Lock()

    def register_tool(self, name: str, handler: Callable, description: str = "", plugin_name: str = ""):
        with self._lock:
            self.tools[name] = PluginCapability(name, handler, description, plugin_name)

    def register_ui_page(self, name: str, handler: Callable, description: str = "", plugin_name: str = ""):
        with self._lock:
            self.ui_pages[name] = PluginCapability(name, handler, description, plugin_name)

    def register_endpoint(self, path: str, handler: Callable, description: str = "", plugin_name: str = ""):
        with self._lock:
            self.endpoints[path] = PluginCapability(path, handler, description, plugin_name)

    def register_strategy(self, name: str, handler: Callable, description: str = "", plugin_name: str = ""):
        with self._lock:
            self.strategies[name] = PluginCapability(name, handler, description, plugin_name)

    def register_language(self, name: str, handler: Callable, description: str = "", plugin_name: str = ""):
        with self._lock:
            self.languages[name] = PluginCapability(name, handler, description, plugin_name)

    def unregister_plugin(self, plugin_name: str):
        with self._lock:
            for registry in (self.tools, self.ui_pages, self.endpoints, self.strategies, self.languages):
                to_remove = [k for k, v in registry.items() if v.plugin_name == plugin_name]
                for k in to_remove:
                    del registry[k]

    def summary(self) -> dict:
        return {
            "tools": list(self.tools.keys()),
            "ui_pages": list(self.ui_pages.keys()),
            "endpoints": list(self.endpoints.keys()),
            "strategies": list(self.strategies.keys()),
            "languages": list(self.languages.keys()),
        }


registry = PluginRegistry()


def register_tool(name: str, description: str = ""):
    def decorator(func):
        func._plugin_type = "tool"
        func._plugin_name = name
        func._plugin_desc = description
        return func
    return decorator


def register_page(name: str, description: str = ""):
    def decorator(func):
        func._plugin_type = "ui_page"
        func._plugin_name = name
        func._plugin_desc = description
        return func
    return decorator


def register_endpoint(path: str, description: str = ""):
    def decorator(func):
        func._plugin_type = "endpoint"
        func._plugin_name = path
        func._plugin_desc = description
        return func
    return decorator


def register_strategy(name: str, description: str = ""):
    def decorator(func):
        func._plugin_type = "strategy"
        func._plugin_name = name
        func._plugin_desc = description
        return func
    return decorator


def register_language(name: str, description: str = ""):
    def decorator(func):
        func._plugin_type = "language"
        func._plugin_name = name
        func._plugin_desc = description
        return func
    return decorator


class PluginInfo:
    __slots__ = ("name", "path", "module", "enabled", "loaded_at", "error", "capabilities")

    def __init__(self, name: str, path: Path):
        self.name = name
        self.path = path
        self.module = None
        self.enabled = True
        self.loaded_at: Optional[float] = None
        self.error: Optional[str] = None
        self.capabilities: list[str] = []

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "path": str(self.path),
            "enabled": self.enabled,
            "loaded_at": self.loaded_at,
            "error": self.error,
            "capabilities": self.capabilities,
        }


class PluginManager:
    __slots__ = ("_plugins", "_lock", "_watcher")

    def __init__(self):
        self._plugins: dict[str, PluginInfo] = {}
        self._lock = threading.Lock()
        self._watcher: Optional[threading.Thread] = None

    def load_all(self):
        plugins_dir = Path(cfg.get("plugins", "directory", str(PLUGINS_DIR)))
        plugins_dir.mkdir(parents=True, exist_ok=True)
        if not cfg.get("plugins", "auto_load", True):
            return
        for path in sorted(plugins_dir.glob("*.py")):
            if path.name.startswith("_"):
                continue
            self.load_plugin(path)

    def load_plugin(self, path: Path) -> bool:
        name = path.stem
        with self._lock:
            if name in self._plugins and self._plugins[name].module:
                registry.unregister_plugin(name)
        info = PluginInfo(name, path)
        try:
            spec = importlib.util.spec_from_file_location(f"plugins.{name}", str(path))
            if not spec or not spec.loader:
                info.error = "Invalid plugin file"
                self._plugins[name] = info
                return False
            module = importlib.util.module_from_spec(spec)
            sys.modules[f"plugins.{name}"] = module
            spec.loader.exec_module(module)
            info.module = module
            info.loaded_at = time.time()
            for attr_name in dir(module):
                attr = getattr(module, attr_name)
                if callable(attr) and hasattr(attr, "_plugin_type"):
                    ptype = attr._plugin_type
                    pname = attr._plugin_name
                    pdesc = attr._plugin_desc
                    if ptype == "tool":
                        registry.register_tool(pname, attr, pdesc, name)
                    elif ptype == "ui_page":
                        registry.register_ui_page(pname, attr, pdesc, name)
                    elif ptype == "endpoint":
                        registry.register_endpoint(pname, attr, pdesc, name)
                    elif ptype == "strategy":
                        registry.register_strategy(pname, attr, pdesc, name)
                    elif ptype == "language":
                        registry.register_language(pname, attr, pdesc, name)
                    info.capabilities.append(f"{ptype}:{pname}")
            db_state = db.execute("SELECT enabled FROM plugins WHERE name = ?", (name,))
            if db_state:
                info.enabled = bool(db_state[0]["enabled"])
            else:
                db.execute("INSERT INTO plugins (name, enabled, loaded_at) VALUES (?, 1, ?)",
                          (name, time.time()))
            with self._lock:
                self._plugins[name] = info
            return True
        except Exception as e:
            info.error = str(e)
            with self._lock:
                self._plugins[name] = info
            return False

    def enable_plugin(self, name: str) -> bool:
        with self._lock:
            if name not in self._plugins:
                return False
            self._plugins[name].enabled = True
        db.execute("UPDATE plugins SET enabled = 1 WHERE name = ?", (name,))
        return True

    def disable_plugin(self, name: str) -> bool:
        with self._lock:
            if name not in self._plugins:
                return False
            self._plugins[name].enabled = False
        registry.unregister_plugin(name)
        db.execute("UPDATE plugins SET enabled = 0 WHERE name = ?", (name,))
        return True

    def reload_plugin(self, name: str) -> bool:
        with self._lock:
            info = self._plugins.get(name)
            if not info:
                return False
            path = info.path
        return self.load_plugin(path)

    def list_plugins(self) -> list[dict]:
        with self._lock:
            return [p.to_dict() for p in self._plugins.values()]

    def get_plugin(self, name: str) -> Optional[dict]:
        with self._lock:
            p = self._plugins.get(name)
            return p.to_dict() if p else None

    def start_watcher(self):
        if self._watcher and self._watcher.is_alive():
            return
        self._watcher = threading.Thread(target=self._watch_loop, daemon=True)
        self._watcher.start()

    def _watch_loop(self):
        mtimes: dict[str, float] = {}
        plugins_dir = Path(cfg.get("plugins", "directory", str(PLUGINS_DIR)))
        while True:
            time.sleep(2.0)
            try:
                for path in plugins_dir.glob("*.py"):
                    if path.name.startswith("_"):
                        continue
                    mtime = path.stat().st_mtime
                    name = path.stem
                    if name not in mtimes:
                        mtimes[name] = mtime
                        if name not in self._plugins:
                            self.load_plugin(path)
                    elif mtime > mtimes[name]:
                        mtimes[name] = mtime
                        self.reload_plugin(name)
            except Exception:
                pass


plugin_manager = PluginManager()
