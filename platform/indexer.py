"""Smart codebase indexer with semantic search, symbol mapping, and change tracking."""

import os
import re
import time
import hashlib
import threading
from pathlib import Path
from typing import Any, Optional
from collections import defaultdict


_LANG_EXTENSIONS = {
    ".py": "python", ".js": "javascript", ".ts": "typescript", ".jsx": "javascript",
    ".tsx": "typescript", ".java": "java", ".go": "go", ".rs": "rust",
    ".c": "c", ".cpp": "cpp", ".h": "c", ".hpp": "cpp", ".cs": "csharp",
    ".rb": "ruby", ".php": "php", ".swift": "swift", ".kt": "kotlin",
    ".sql": "sql", ".sh": "bash", ".ps1": "powershell", ".yaml": "yaml",
    ".yml": "yaml", ".json": "json", ".toml": "toml", ".xml": "xml",
    ".html": "html", ".css": "css", ".scss": "scss", ".md": "markdown",
}

_IGNORE_DIRS = {
    ".git", "node_modules", "__pycache__", ".venv", "venv", "env",
    ".idea", ".vscode", "dist", "build", ".next", "target",
    ".tox", ".mypy_cache", ".pytest_cache", "coverage",
}

_IGNORE_FILES = {".DS_Store", "Thumbs.db", ".gitkeep"}

_BINARY_EXTENSIONS = {
    ".png", ".jpg", ".jpeg", ".gif", ".ico", ".bmp", ".svg",
    ".ttf", ".woff", ".woff2", ".eot", ".otf",
    ".zip", ".tar", ".gz", ".bz2", ".7z", ".rar",
    ".exe", ".dll", ".so", ".dylib", ".o", ".a",
    ".pyc", ".pyo", ".class", ".jar",
    ".db", ".sqlite", ".sqlite3",
    ".pdf", ".doc", ".docx", ".xls", ".xlsx",
    ".mp3", ".mp4", ".wav", ".avi", ".mov",
    ".tgz",
}


class FileInfo:
    __slots__ = ("path", "language", "size", "mtime", "hash", "lines",
                 "symbols", "imports", "dependencies")

    def __init__(self, path: str, language: str, size: int, mtime: float, file_hash: str,
                 lines: int, symbols: list, imports: list, dependencies: list):
        self.path = path
        self.language = language
        self.size = size
        self.mtime = mtime
        self.hash = file_hash
        self.lines = lines
        self.symbols = symbols
        self.imports = imports
        self.dependencies = dependencies

    def to_dict(self) -> dict:
        return {
            "path": self.path, "language": self.language, "size": self.size,
            "mtime": self.mtime, "hash": self.hash, "lines": self.lines,
            "symbols": self.symbols, "imports": self.imports,
            "dependencies": self.dependencies,
        }


class SymbolInfo:
    __slots__ = ("name", "kind", "line", "file_path", "signature")

    def __init__(self, name: str, kind: str, line: int, file_path: str, signature: str = ""):
        self.name = name
        self.kind = kind
        self.line = line
        self.file_path = file_path
        self.signature = signature

    def to_dict(self) -> dict:
        return {
            "name": self.name, "kind": self.kind, "line": self.line,
            "file_path": self.file_path, "signature": self.signature,
        }


_SYMBOL_PATTERNS = {
    "python": [
        (r"^\s*class\s+(\w+)", "class"),
        (r"^\s*def\s+(\w+)\s*\(([^)]*)\)", "function"),
        (r"^\s*async\s+def\s+(\w+)\s*\(([^)]*)\)", "async_function"),
        (r"^(\w+)\s*=\s*", "variable"),
    ],
    "javascript": [
        (r"^\s*class\s+(\w+)", "class"),
        (r"^\s*function\s+(\w+)\s*\(([^)]*)\)", "function"),
        (r"^\s*(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s+)?function", "function"),
        (r"^\s*(?:const|let|var)\s+(\w+)\s*=\s*\(", "arrow_function"),
        (r"^\s*export\s+(?:default\s+)?class\s+(\w+)", "class"),
        (r"^\s*export\s+(?:default\s+)?function\s+(\w+)", "function"),
    ],
    "typescript": [
        (r"^\s*class\s+(\w+)", "class"),
        (r"^\s*interface\s+(\w+)", "interface"),
        (r"^\s*type\s+(\w+)", "type"),
        (r"^\s*function\s+(\w+)", "function"),
        (r"^\s*export\s+(?:default\s+)?class\s+(\w+)", "class"),
        (r"^\s*export\s+(?:default\s+)?function\s+(\w+)", "function"),
        (r"^\s*export\s+(?:default\s+)?interface\s+(\w+)", "interface"),
    ],
    "go": [
        (r"^\s*func\s+(?:\(\w+\s+\*?\w+\)\s+)?(\w+)", "function"),
        (r"^\s*type\s+(\w+)\s+struct", "struct"),
        (r"^\s*type\s+(\w+)\s+interface", "interface"),
    ],
    "rust": [
        (r"^\s*(?:pub\s+)?fn\s+(\w+)", "function"),
        (r"^\s*(?:pub\s+)?struct\s+(\w+)", "struct"),
        (r"^\s*(?:pub\s+)?enum\s+(\w+)", "enum"),
        (r"^\s*(?:pub\s+)?trait\s+(\w+)", "trait"),
        (r"^\s*(?:pub\s+)?impl(?:<[^>]*>)?\s+(\w+)", "impl"),
    ],
    "java": [
        (r"^\s*(?:public|private|protected)?\s*(?:static\s+)?class\s+(\w+)", "class"),
        (r"^\s*(?:public|private|protected)?\s*(?:static\s+)?interface\s+(\w+)", "interface"),
        (r"^\s*(?:public|private|protected)?\s*(?:static\s+)?\w+\s+(\w+)\s*\(", "method"),
    ],
}

_IMPORT_PATTERNS = {
    "python": [
        r"^\s*import\s+([\w.]+)",
        r"^\s*from\s+([\w.]+)\s+import",
    ],
    "javascript": [
        r"""^\s*import\s+.*?\s+from\s+['"](.*?)['"]""",
        r"""^\s*(?:const|let|var)\s+.*?=\s*require\(['"](.*?)['"]\)""",
    ],
    "typescript": [
        r"""^\s*import\s+.*?\s+from\s+['"](.*?)['"]""",
    ],
    "go": [
        r"""^\s*"([\w./]+)"$""",
    ],
}


class CodebaseIndexer:
    __slots__ = ("_root", "_index", "_symbols", "_dep_graph", "_lock",
                 "_watcher", "_file_hashes", "_last_index_time", "_stats")

    def __init__(self, root: str = ""):
        self._root = root
        self._index: dict[str, FileInfo] = {}
        self._symbols: dict[str, list[SymbolInfo]] = {}
        self._dep_graph: dict[str, set[str]] = defaultdict(set)
        self._lock = threading.RLock()
        self._watcher: Optional[threading.Thread] = None
        self._file_hashes: dict[str, str] = {}
        self._last_index_time: float = 0.0
        self._stats = {"files_indexed": 0, "symbols_found": 0, "index_duration_ms": 0}

    def index(self, root: str = "") -> dict:
        target = root or self._root
        if not target:
            return {"error": "No root directory specified"}
        self._root = target
        start = time.time()
        new_index: dict[str, FileInfo] = {}
        new_symbols: dict[str, list[SymbolInfo]] = defaultdict(list)
        new_deps: dict[str, set[str]] = defaultdict(set)
        total_symbols = 0
        root_path = Path(target)
        if not root_path.exists():
            return {"error": f"Directory not found: {target}"}
        for file_path in self._walk(root_path):
            try:
                info = self._index_file(file_path, root_path)
                if info:
                    rel = info.path
                    new_index[rel] = info
                    for sym in info.symbols:
                        s = SymbolInfo(sym["name"], sym["kind"], sym["line"], rel, sym.get("signature", ""))
                        new_symbols[sym["name"]].append(s)
                        total_symbols += 1
                    for imp in info.imports:
                        new_deps[rel].add(imp)
            except Exception:
                continue
        elapsed = (time.time() - start) * 1000
        with self._lock:
            self._index = new_index
            self._symbols = new_symbols
            self._dep_graph = new_deps
            self._last_index_time = time.time()
            self._stats = {
                "files_indexed": len(new_index),
                "symbols_found": total_symbols,
                "index_duration_ms": round(elapsed, 1),
            }
        return self._stats.copy()

    def _walk(self, root: Path):
        try:
            for entry in root.iterdir():
                if entry.name in _IGNORE_DIRS or entry.name in _IGNORE_FILES:
                    continue
                if entry.name.startswith(".") and entry.is_dir():
                    continue
                if entry.is_dir():
                    yield from self._walk(entry)
                elif entry.is_file():
                    ext = entry.suffix.lower()
                    if ext not in _BINARY_EXTENSIONS and ext in _LANG_EXTENSIONS:
                        yield entry
        except PermissionError:
            pass

    def _index_file(self, file_path: Path, root: Path) -> Optional[FileInfo]:
        ext = file_path.suffix.lower()
        language = _LANG_EXTENSIONS.get(ext, "text")
        stat = file_path.stat()
        if stat.st_size > 2 * 1024 * 1024:
            return None
        try:
            content = file_path.read_text(encoding="utf-8", errors="replace")
        except Exception:
            return None
        file_hash = hashlib.md5(content.encode(), usedforsecurity=False).hexdigest()
        rel_path = str(file_path.relative_to(root)).replace("\\", "/")
        old_hash = self._file_hashes.get(rel_path)
        self._file_hashes[rel_path] = file_hash
        lines = content.count("\n") + 1
        symbols = self._extract_symbols(content, language, rel_path)
        imports = self._extract_imports(content, language)
        deps = self._resolve_dependencies(imports, root, file_path)
        return FileInfo(
            path=rel_path, language=language, size=stat.st_size,
            mtime=stat.st_mtime, file_hash=file_hash, lines=lines,
            symbols=symbols, imports=imports, dependencies=deps,
        )

    def _extract_symbols(self, content: str, language: str, file_path: str) -> list[dict]:
        patterns = _SYMBOL_PATTERNS.get(language, [])
        symbols = []
        for i, line in enumerate(content.split("\n"), 1):
            for pattern, kind in patterns:
                match = re.match(pattern, line)
                if match:
                    name = match.group(1)
                    sig = match.group(2) if match.lastindex and match.lastindex >= 2 else ""
                    if not name.startswith("_") or kind in ("class", "function", "async_function"):
                        symbols.append({
                            "name": name, "kind": kind, "line": i,
                            "signature": f"{name}({sig})" if sig else name,
                        })
        return symbols

    def _extract_imports(self, content: str, language: str) -> list[str]:
        patterns = _IMPORT_PATTERNS.get(language, [])
        imports = []
        for line in content.split("\n"):
            for pattern in patterns:
                match = re.match(pattern, line)
                if match:
                    imports.append(match.group(1))
        return imports

    def _resolve_dependencies(self, imports: list[str], root: Path, current: Path) -> list[str]:
        deps = []
        for imp in imports:
            parts = imp.replace(".", "/")
            candidates = [
                root / f"{parts}.py",
                root / parts / "__init__.py",
                current.parent / f"{parts}.py",
            ]
            for c in candidates:
                if c.exists():
                    try:
                        deps.append(str(c.relative_to(root)).replace("\\", "/"))
                    except ValueError:
                        pass
                    break
        return deps

    def search(self, query: str, language: str = "", max_results: int = 50) -> list[dict]:
        query_lower = query.lower()
        results = []
        with self._lock:
            for rel_path, info in self._index.items():
                if language and info.language != language:
                    continue
                score = 0
                if query_lower in rel_path.lower():
                    score += 10
                for sym in info.symbols:
                    if query_lower in sym["name"].lower():
                        score += 5
                if score > 0:
                    results.append({"path": rel_path, "score": score, "language": info.language,
                                    "lines": info.lines, "size": info.size})
        results.sort(key=lambda x: x["score"], reverse=True)
        return results[:max_results]

    def search_symbols(self, name: str, kind: str = "") -> list[dict]:
        name_lower = name.lower()
        results = []
        with self._lock:
            for sym_name, sym_list in self._symbols.items():
                if name_lower in sym_name.lower():
                    for s in sym_list:
                        if kind and s.kind != kind:
                            continue
                        results.append(s.to_dict())
        return results[:100]

    def get_file_info(self, path: str) -> Optional[dict]:
        with self._lock:
            info = self._index.get(path)
            return info.to_dict() if info else None

    def get_dependencies(self, path: str) -> dict:
        with self._lock:
            deps = list(self._dep_graph.get(path, set()))
            dependents = [k for k, v in self._dep_graph.items() if path in v]
        return {"dependencies": deps, "dependents": dependents}

    def get_project_structure(self) -> dict:
        with self._lock:
            by_lang: dict[str, int] = defaultdict(int)
            total_lines = 0
            for info in self._index.values():
                by_lang[info.language] += 1
                total_lines += info.lines
            return {
                "root": self._root,
                "files": len(self._index),
                "total_lines": total_lines,
                "languages": dict(by_lang),
                "stats": self._stats.copy(),
            }

    def get_changed_files(self) -> list[str]:
        changed = []
        root = Path(self._root)
        if not root.exists():
            return changed
        with self._lock:
            for rel_path, old_hash in list(self._file_hashes.items()):
                full = root / rel_path
                if not full.exists():
                    changed.append(rel_path)
                    continue
                try:
                    content = full.read_text(encoding="utf-8", errors="replace")
                    new_hash = hashlib.md5(content.encode(), usedforsecurity=False).hexdigest()
                    if new_hash != old_hash:
                        changed.append(rel_path)
                except Exception:
                    changed.append(rel_path)
        return changed

    def start_watcher(self, interval: float = 5.0):
        if self._watcher and self._watcher.is_alive():
            return
        self._watcher = threading.Thread(target=self._watch_loop, args=(interval,), daemon=True)
        self._watcher.start()

    def _watch_loop(self, interval: float):
        while True:
            time.sleep(interval)
            try:
                changed = self.get_changed_files()
                if changed:
                    self.index()
            except Exception:
                pass

    def get_file_content(self, path: str) -> Optional[str]:
        if not self._root:
            return None
        full = Path(self._root) / path
        if not full.exists() or not full.is_file():
            return None
        try:
            return full.read_text(encoding="utf-8", errors="replace")
        except Exception:
            return None

    def get_context_for_file(self, path: str, max_tokens: int = 4000) -> dict:
        content = self.get_file_content(path)
        if content is None:
            return {"error": f"File not found: {path}"}
        deps = self.get_dependencies(path)
        dep_contexts = []
        token_budget = max_tokens - len(content) // 4
        for dep in deps["dependencies"]:
            if token_budget <= 0:
                break
            dep_content = self.get_file_content(dep)
            if dep_content:
                cost = len(dep_content) // 4
                if cost <= token_budget:
                    dep_contexts.append({"path": dep, "content": dep_content})
                    token_budget -= cost
        return {
            "file": path,
            "content": content,
            "dependencies": dep_contexts,
            "dependents": deps["dependents"],
        }


indexer = CodebaseIndexer()
