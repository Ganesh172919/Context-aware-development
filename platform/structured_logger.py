"""Structured logging framework with JSON output, correlation IDs, context propagation, and rotation.

Provides a production-grade logging system that:
- Outputs structured JSON logs with consistent schema
- Propagates correlation IDs across request chains
- Supports multiple log sinks (console, file, callback)
- Implements log rotation with configurable size and retention
- Offers context-aware logging with automatic metadata enrichment
- Thread-safe with minimal overhead
"""

import os
import sys
import json
import time
import uuid
import gzip
import shutil
import threading
import traceback
from typing import Any, Optional, Callable
from enum import IntEnum
from datetime import datetime, timezone
from collections import deque


class LogLevel(IntEnum):
    """Log severity levels (syslog-inspired)."""
    TRACE = 5
    DEBUG = 10
    INFO = 20
    WARN = 30
    ERROR = 40
    CRITICAL = 50
    FATAL = 60

    @classmethod
    def from_string(cls, name: str) -> "LogLevel":
        mapping = {
            "trace": cls.TRACE, "debug": cls.DEBUG, "info": cls.INFO,
            "warn": cls.WARN, "warning": cls.WARN, "error": cls.ERROR,
            "critical": cls.CRITICAL, "fatal": cls.FATAL,
        }
        return mapping.get(name.lower(), cls.INFO)


_LEVEL_NAMES = {
    LogLevel.TRACE: "TRACE", LogLevel.DEBUG: "DEBUG", LogLevel.INFO: "INFO",
    LogLevel.WARN: "WARN", LogLevel.ERROR: "ERROR",
    LogLevel.CRITICAL: "CRITICAL", LogLevel.FATAL: "FATAL",
}


class LogContext:
    """Thread-local log context for correlation IDs and metadata propagation."""

    _local = threading.local()

    @classmethod
    def set_correlation_id(cls, cid: str) -> None:
        cls._local.correlation_id = cid

    @classmethod
    def get_correlation_id(cls) -> str:
        return getattr(cls._local, "correlation_id", "")

    @classmethod
    def new_correlation_id(cls) -> str:
        cid = uuid.uuid4().hex[:16]
        cls._local.correlation_id = cid
        return cid

    @classmethod
    def set_metadata(cls, key: str, value: Any) -> None:
        if not hasattr(cls._local, "metadata"):
            cls._local.metadata = {}
        cls._local.metadata[key] = value

    @classmethod
    def get_metadata(cls) -> dict:
        return dict(getattr(cls._local, "metadata", {}))

    @classmethod
    def clear(cls) -> None:
        cls._local.correlation_id = ""
        cls._local.metadata = {}


class LogEntry:
    """Immutable structured log entry with consistent schema."""

    __slots__ = (
        "timestamp", "level", "level_name", "message", "logger_name",
        "correlation_id", "metadata", "error", "stack_trace",
        "duration_ms", "source",
    )

    def __init__(
        self,
        level: LogLevel,
        message: str,
        logger_name: str = "",
        correlation_id: str = "",
        metadata: dict = None,
        error: str = "",
        stack_trace: str = "",
        duration_ms: float = -1,
        source: str = "",
    ):
        self.timestamp = datetime.now(timezone.utc).isoformat()
        self.level = int(level)
        self.level_name = _LEVEL_NAMES.get(level, "UNKNOWN")
        self.message = message
        self.logger_name = logger_name
        self.correlation_id = correlation_id or LogContext.get_correlation_id()
        self.metadata = {**(metadata or {}), **LogContext.get_metadata()}
        self.error = error
        self.stack_trace = stack_trace
        self.duration_ms = duration_ms
        self.source = source

    def to_dict(self) -> dict:
        d: dict[str, Any] = {
            "ts": self.timestamp,
            "level": self.level_name,
            "msg": self.message,
        }
        if self.logger_name:
            d["logger"] = self.logger_name
        if self.correlation_id:
            d["cid"] = self.correlation_id
        if self.metadata:
            d["meta"] = self.metadata
        if self.error:
            d["error"] = self.error
        if self.stack_trace:
            d["stack"] = self.stack_trace
        if self.duration_ms >= 0:
            d["duration_ms"] = round(self.duration_ms, 2)
        if self.source:
            d["source"] = self.source
        return d

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), separators=(",", ":"))


class LogSink:
    """Base class for log output destinations."""

    def write(self, entry: LogEntry) -> None:
        raise NotImplementedError

    def flush(self) -> None:
        pass

    def close(self) -> None:
        pass


class ConsoleSink(LogSink):
    """Writes structured JSON logs to stdout/stderr."""

    def __init__(self, stderr_threshold: LogLevel = LogLevel.ERROR, colorize: bool = True):
        self._stderr_threshold = stderr_threshold
        self._colorize = colorize and sys.stdout.isatty()
        self._lock = threading.Lock()
        self._colors = {
            "TRACE": "\033[90m", "DEBUG": "\033[36m", "INFO": "\033[32m",
            "WARN": "\033[33m", "ERROR": "\033[31m",
            "CRITICAL": "\033[35m", "FATAL": "\033[91m",
        }
        self._reset = "\033[0m"

    def write(self, entry: LogEntry) -> None:
        stream = sys.stderr if entry.level >= self._stderr_threshold else sys.stdout
        line = entry.to_json()
        if self._colorize:
            color = self._colors.get(entry.level_name, "")
            line = f"{color}{line}{self._reset}"
        with self._lock:
            stream.write(line + "\n")
            stream.flush()


class FileSink(LogSink):
    """Writes logs to file with rotation by size and retention limit."""

    def __init__(
        self,
        path: str,
        max_size_mb: float = 50,
        max_files: int = 10,
        compress_rotated: bool = True,
    ):
        self._path = os.path.abspath(path)
        self._max_bytes = int(max_size_mb * 1024 * 1024)
        self._max_files = max_files
        self._compress = compress_rotated
        self._lock = threading.Lock()
        self._current_size = 0
        os.makedirs(os.path.dirname(self._path) or ".", exist_ok=True)
        if os.path.exists(self._path):
            self._current_size = os.path.getsize(self._path)
        self._file = open(self._path, "a", encoding="utf-8")

    def write(self, entry: LogEntry) -> None:
        line = entry.to_json() + "\n"
        encoded = line.encode("utf-8")
        with self._lock:
            if self._current_size + len(encoded) > self._max_bytes:
                self._rotate()
            self._file.write(line)
            self._file.flush()
            self._current_size += len(encoded)

    def _rotate(self) -> None:
        self._file.close()
        # Shift existing rotated files
        for i in range(self._max_files - 1, 0, -1):
            src = f"{self._path}.{i}" + (".gz" if self._compress else "")
            dst = f"{self._path}.{i + 1}" + (".gz" if self._compress else "")
            if os.path.exists(src):
                if i + 1 >= self._max_files:
                    os.remove(src)
                else:
                    os.rename(src, dst)
        # Rotate current file
        rotated = f"{self._path}.1"
        os.rename(self._path, rotated)
        if self._compress:
            with open(rotated, "rb") as f_in:
                with gzip.open(rotated + ".gz", "wb") as f_out:
                    shutil.copyfileobj(f_in, f_out)
            os.remove(rotated)
        self._file = open(self._path, "a", encoding="utf-8")
        self._current_size = 0

    def flush(self) -> None:
        with self._lock:
            self._file.flush()

    def close(self) -> None:
        with self._lock:
            self._file.close()


class CallbackSink(LogSink):
    """Sends log entries to a callback function for custom processing."""

    def __init__(self, callback: Callable[[LogEntry], None]):
        self._callback = callback

    def write(self, entry: LogEntry) -> None:
        try:
            self._callback(entry)
        except Exception:
            pass


class BufferedSink(LogSink):
    """Buffers log entries and flushes on size threshold or interval."""

    def __init__(self, delegate: LogSink, buffer_size: int = 100, flush_interval_sec: float = 5.0):
        self._delegate = delegate
        self._buffer: deque[LogEntry] = deque(maxlen=buffer_size * 2)
        self._buffer_size = buffer_size
        self._flush_interval = flush_interval_sec
        self._lock = threading.Lock()
        self._last_flush = time.monotonic()
        self._timer: Optional[threading.Timer] = None
        self._schedule_flush()

    def write(self, entry: LogEntry) -> None:
        with self._lock:
            self._buffer.append(entry)
            if len(self._buffer) >= self._buffer_size:
                self._do_flush()

    def _schedule_flush(self) -> None:
        self._timer = threading.Timer(self._flush_interval, self._timed_flush)
        self._timer.daemon = True
        self._timer.start()

    def _timed_flush(self) -> None:
        with self._lock:
            self._do_flush()
        self._schedule_flush()

    def _do_flush(self) -> None:
        while self._buffer:
            entry = self._buffer.popleft()
            self._delegate.write(entry)
        self._delegate.flush()
        self._last_flush = time.monotonic()

    def flush(self) -> None:
        with self._lock:
            self._do_flush()

    def close(self) -> None:
        if self._timer:
            self._timer.cancel()
        self.flush()
        self._delegate.close()


class Logger:
    """Named logger with level filtering and multi-sink output."""

    __slots__ = ("name", "_level", "_sinks", "_parent")

    def __init__(self, name: str, level: LogLevel = LogLevel.INFO, sinks: list[LogSink] = None):
        self.name = name
        self._level = level
        self._sinks: list[LogSink] = sinks or []
        self._parent: Optional["Logger"] = None

    def set_level(self, level: LogLevel) -> None:
        self._level = level

    def add_sink(self, sink: LogSink) -> None:
        self._sinks.append(sink)

    def _effective_sinks(self) -> list[LogSink]:
        sinks = list(self._sinks)
        if self._parent:
            sinks.extend(self._parent._effective_sinks())
        return sinks

    def _log(self, level: LogLevel, message: str, **kwargs: Any) -> None:
        if level < self._level:
            return
        # Capture exception info if available
        error = kwargs.pop("error", "")
        stack = kwargs.pop("stack_trace", "")
        if not stack and level >= LogLevel.ERROR:
            exc = sys.exc_info()
            if exc[1] is not None:
                error = error or str(exc[1])
                stack = traceback.format_exc()
        entry = LogEntry(
            level=level,
            message=message,
            logger_name=self.name,
            error=error,
            stack_trace=stack,
            **kwargs,
        )
        for sink in self._effective_sinks():
            try:
                sink.write(entry)
            except Exception:
                pass

    def trace(self, msg: str, **kw: Any) -> None:
        self._log(LogLevel.TRACE, msg, **kw)

    def debug(self, msg: str, **kw: Any) -> None:
        self._log(LogLevel.DEBUG, msg, **kw)

    def info(self, msg: str, **kw: Any) -> None:
        self._log(LogLevel.INFO, msg, **kw)

    def warn(self, msg: str, **kw: Any) -> None:
        self._log(LogLevel.WARN, msg, **kw)

    def error(self, msg: str, **kw: Any) -> None:
        self._log(LogLevel.ERROR, msg, **kw)

    def critical(self, msg: str, **kw: Any) -> None:
        self._log(LogLevel.CRITICAL, msg, **kw)

    def fatal(self, msg: str, **kw: Any) -> None:
        self._log(LogLevel.FATAL, msg, **kw)

    def timed(self, message: str, level: LogLevel = LogLevel.INFO):
        """Context manager that logs duration of a block."""
        return _TimedBlock(self, message, level)

    def child(self, name: str, level: LogLevel = None) -> "Logger":
        child_logger = Logger(f"{self.name}.{name}", level or self._level)
        child_logger._parent = self
        return child_logger


class _TimedBlock:
    """Context manager for timing code blocks with automatic logging."""

    def __init__(self, logger: Logger, message: str, level: LogLevel):
        self._logger = logger
        self._message = message
        self._level = level
        self._start = 0.0

    def __enter__(self) -> "_TimedBlock":
        self._start = time.monotonic()
        return self

    def __exit__(self, exc_type, exc_val, exc_tb) -> None:
        elapsed = (time.monotonic() - self._start) * 1000
        error = str(exc_val) if exc_val else ""
        self._logger._log(
            self._level if not exc_val else LogLevel.ERROR,
            self._message,
            duration_ms=elapsed,
            error=error,
        )


class LogManager:
    """Central registry for loggers with shared configuration."""

    _instance: Optional["LogManager"] = None
    _lock = threading.Lock()

    def __init__(self):
        self._loggers: dict[str, Logger] = {}
        self._root_level = LogLevel.INFO
        self._global_sinks: list[LogSink] = []
        self._initialized = False

    @classmethod
    def instance(cls) -> "LogManager":
        if cls._instance is None:
            with cls._lock:
                if cls._instance is None:
                    cls._instance = cls()
        return cls._instance

    def configure(
        self,
        level: str = "INFO",
        log_dir: str = "",
        console: bool = True,
        file: bool = True,
        max_size_mb: float = 50,
        max_files: int = 10,
        colorize: bool = True,
    ) -> None:
        self._root_level = LogLevel.from_string(level)
        self._global_sinks.clear()
        if console:
            self._global_sinks.append(ConsoleSink(colorize=colorize))
        if file and log_dir:
            os.makedirs(log_dir, exist_ok=True)
            path = os.path.join(log_dir, "contextos.log")
            self._global_sinks.append(FileSink(path, max_size_mb, max_files))
        self._initialized = True

    def get_logger(self, name: str) -> Logger:
        if name not in self._loggers:
            logger = Logger(name, self._root_level, list(self._global_sinks))
            self._loggers[name] = logger
        return self._loggers[name]

    def shutdown(self) -> None:
        for sink in self._global_sinks:
            try:
                sink.flush()
                sink.close()
            except Exception:
                pass
        self._global_sinks.clear()
        self._loggers.clear()


# --- Module-level convenience ---

def get_logger(name: str) -> Logger:
    """Get or create a named logger from the global LogManager."""
    return LogManager.instance().get_logger(name)


def configure_logging(**kwargs: Any) -> None:
    """Configure the global logging system."""
    LogManager.instance().configure(**kwargs)


def set_correlation_id(cid: str) -> None:
    """Set the correlation ID for the current thread."""
    LogContext.set_correlation_id(cid)


def new_correlation_id() -> str:
    """Generate and set a new correlation ID."""
    return LogContext.new_correlation_id()


def set_log_metadata(key: str, value: Any) -> None:
    """Attach metadata to all subsequent log entries in this thread."""
    LogContext.set_metadata(key, value)
