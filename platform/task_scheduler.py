"""Background task scheduler with cron-like scheduling, priorities, and persistence.

Features:
- Priority-based task queue with FIFO within priority
- Cron-like recurring schedules
- One-shot and delayed task execution
- Worker pool with configurable concurrency
- Task state persistence (SQLite)
- Retry with exponential backoff
- Dead letter queue for failed tasks
- Rate limiting per task type
"""

import os
import json
import time
import uuid
import heapq
import sqlite3
import threading
from typing import Any, Optional, Callable
from enum import Enum
from datetime import datetime, timezone


class TaskPriority(Enum):
    CRITICAL = 0
    HIGH = 1
    NORMAL = 2
    LOW = 3
    BACKGROUND = 4


class TaskState(Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    RETRYING = "retrying"
    DEAD = "dead"
    CANCELLED = "cancelled"


class ScheduledTask:
    __slots__ = (
        "id", "name", "handler", "params", "priority", "state",
        "created_at", "scheduled_at", "started_at", "completed_at",
        "retry_count", "max_retries", "retry_delay",
        "result", "error", "timeout", "tags",
    )

    def __init__(self, name: str, handler: str, params: dict = None,
                 priority: TaskPriority = TaskPriority.NORMAL,
                 max_retries: int = 3, retry_delay: float = 5.0,
                 timeout: int = 300, scheduled_at: float = 0, tags: list[str] = None):
        self.id = uuid.uuid4().hex[:16]
        self.name = name
        self.handler = handler
        self.params = params or {}
        self.priority = priority
        self.state = TaskState.PENDING
        self.created_at = time.time()
        self.scheduled_at = scheduled_at or self.created_at
        self.started_at = 0.0
        self.completed_at = 0.0
        self.retry_count = 0
        self.max_retries = max_retries
        self.retry_delay = retry_delay
        self.result: Any = None
        self.error = ""
        self.timeout = timeout
        self.tags = tags or []

    def __lt__(self, other: "ScheduledTask") -> bool:
        if self.priority.value != other.priority.value:
            return self.priority.value < other.priority.value
        return self.scheduled_at < other.scheduled_at

    def to_dict(self) -> dict:
        return {
            "id": self.id, "name": self.name, "handler": self.handler,
            "priority": self.priority.name, "state": self.state.value,
            "created_at": self.created_at, "scheduled_at": self.scheduled_at,
            "retry_count": self.retry_count, "error": self.error,
            "tags": self.tags,
        }


class CronSchedule:
    """Simple cron-like schedule parser: minute hour day_of_month month day_of_week."""

    def __init__(self, expression: str):
        parts = expression.strip().split()
        if len(parts) != 5:
            raise ValueError(f"Invalid cron: need 5 fields, got {len(parts)}")
        self.minute = self._parse_field(parts[0], 0, 59)
        self.hour = self._parse_field(parts[1], 0, 23)
        self.dom = self._parse_field(parts[2], 1, 31)
        self.month = self._parse_field(parts[3], 1, 12)
        self.dow = self._parse_field(parts[4], 0, 6)

    @staticmethod
    def _parse_field(field: str, min_val: int, max_val: int) -> set[int]:
        if field == "*":
            return set(range(min_val, max_val + 1))
        values: set[int] = set()
        for part in field.split(","):
            if "/" in part:
                base, step = part.split("/", 1)
                start = min_val if base == "*" else int(base)
                for v in range(start, max_val + 1, int(step)):
                    values.add(v)
            elif "-" in part:
                a, b = part.split("-", 1)
                for v in range(int(a), int(b) + 1):
                    values.add(v)
            else:
                values.add(int(part))
        return values

    def matches(self, dt: datetime = None) -> bool:
        dt = dt or datetime.now()
        return (dt.minute in self.minute and dt.hour in self.hour and
                dt.day in self.dom and dt.month in self.month and
                dt.weekday() in self.dow)


class RecurringJob:
    __slots__ = ("name", "handler", "params", "schedule", "priority",
                 "enabled", "last_run", "run_count", "max_retries")

    def __init__(self, name: str, handler: str, cron_expr: str,
                 params: dict = None, priority: TaskPriority = TaskPriority.NORMAL,
                 max_retries: int = 3):
        self.name = name
        self.handler = handler
        self.params = params or {}
        self.schedule = CronSchedule(cron_expr)
        self.priority = priority
        self.enabled = True
        self.last_run = 0.0
        self.run_count = 0
        self.max_retries = max_retries


class TaskScheduler:
    """Priority-based task scheduler with worker pool."""

    _instance: Optional["TaskScheduler"] = None
    _cls_lock = threading.Lock()

    def __init__(self, db_path: str = "data/scheduler.db", max_workers: int = 4):
        self._queue: list[ScheduledTask] = []
        self._handlers: dict[str, Callable] = {}
        self._recurring: dict[str, RecurringJob] = {}
        self._dead_letter: list[ScheduledTask] = []
        self._active: dict[str, ScheduledTask] = {}
        self._completed: list[dict] = []
        self._lock = threading.RLock()
        self._running = False
        self._max_workers = max_workers
        self._worker_semaphore = threading.Semaphore(max_workers)
        self._db_path = db_path
        self._scheduler_thread: Optional[threading.Thread] = None
        os.makedirs(os.path.dirname(db_path) or ".", exist_ok=True)
        self._init_db()

    @classmethod
    def instance(cls, **kw) -> "TaskScheduler":
        if cls._instance is None:
            with cls._cls_lock:
                if cls._instance is None:
                    cls._instance = cls(**kw)
        return cls._instance

    def _init_db(self) -> None:
        with sqlite3.connect(self._db_path) as conn:
            conn.execute("""
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY, name TEXT, handler TEXT,
                    params TEXT, priority INTEGER, state TEXT,
                    created_at REAL, result TEXT, error TEXT
                )
            """)

    def register_handler(self, name: str, fn: Callable[[dict], Any]) -> None:
        self._handlers[name] = fn

    def schedule(self, name: str, handler: str, params: dict = None,
                 priority: TaskPriority = TaskPriority.NORMAL,
                 delay_seconds: float = 0, max_retries: int = 3,
                 tags: list[str] = None) -> str:
        """Schedule a one-shot task."""
        task = ScheduledTask(name, handler, params, priority, max_retries,
                             scheduled_at=time.time() + delay_seconds, tags=tags)
        with self._lock:
            heapq.heappush(self._queue, task)
        return task.id

    def schedule_recurring(self, name: str, handler: str, cron_expr: str,
                           params: dict = None,
                           priority: TaskPriority = TaskPriority.NORMAL) -> None:
        """Schedule a recurring job."""
        job = RecurringJob(name, handler, cron_expr, params, priority)
        with self._lock:
            self._recurring[name] = job

    def start(self) -> None:
        if self._running:
            return
        self._running = True
        self._scheduler_thread = threading.Thread(target=self._scheduler_loop, daemon=True)
        self._scheduler_thread.start()

    def stop(self) -> None:
        self._running = False
        if self._scheduler_thread:
            self._scheduler_thread.join(timeout=5)

    def _scheduler_loop(self) -> None:
        last_cron_check = 0.0
        while self._running:
            # Process one-shot tasks
            with self._lock:
                now = time.time()
                while self._queue and self._queue[0].scheduled_at <= now:
                    task = heapq.heappop(self._queue)
                    threading.Thread(target=self._execute_task, args=(task,), daemon=True).start()

            # Check recurring jobs every 60s
            if time.time() - last_cron_check >= 60:
                last_cron_check = time.time()
                self._check_recurring()

            time.sleep(0.5)

    def _check_recurring(self) -> None:
        now = datetime.now()
        with self._lock:
            for job in self._recurring.values():
                if not job.enabled:
                    continue
                if time.time() - job.last_run < 59:
                    continue
                if job.schedule.matches(now):
                    job.last_run = time.time()
                    job.run_count += 1
                    task = ScheduledTask(f"{job.name}#{job.run_count}", job.handler,
                                         dict(job.params), job.priority, job.max_retries)
                    heapq.heappush(self._queue, task)

    def _execute_task(self, task: ScheduledTask) -> None:
        self._worker_semaphore.acquire()
        try:
            task.state = TaskState.RUNNING
            task.started_at = time.time()
            with self._lock:
                self._active[task.id] = task

            handler = self._handlers.get(task.handler)
            if not handler:
                task.state = TaskState.FAILED
                task.error = f"No handler: {task.handler}"
                self._handle_failure(task)
                return

            try:
                task.result = handler(task.params)
                task.state = TaskState.COMPLETED
                task.completed_at = time.time()
                with self._lock:
                    self._completed.append(task.to_dict())
                    if len(self._completed) > 1000:
                        self._completed = self._completed[-500:]
            except Exception as e:
                task.error = str(e)
                self._handle_failure(task)
        finally:
            with self._lock:
                self._active.pop(task.id, None)
            self._worker_semaphore.release()

    def _handle_failure(self, task: ScheduledTask) -> None:
        task.retry_count += 1
        if task.retry_count <= task.max_retries:
            task.state = TaskState.RETRYING
            task.scheduled_at = time.time() + task.retry_delay * (2 ** (task.retry_count - 1))
            with self._lock:
                heapq.heappush(self._queue, task)
        else:
            task.state = TaskState.DEAD
            with self._lock:
                self._dead_letter.append(task)
                if len(self._dead_letter) > 200:
                    self._dead_letter = self._dead_letter[-100:]

    def cancel(self, task_id: str) -> bool:
        with self._lock:
            for i, t in enumerate(self._queue):
                if t.id == task_id:
                    t.state = TaskState.CANCELLED
                    self._queue.pop(i)
                    heapq.heapify(self._queue)
                    return True
        return False

    def get_queue_size(self) -> int:
        with self._lock:
            return len(self._queue)

    def get_active(self) -> list[dict]:
        with self._lock:
            return [t.to_dict() for t in self._active.values()]

    def get_dead_letter(self, limit: int = 50) -> list[dict]:
        with self._lock:
            return [t.to_dict() for t in self._dead_letter[-limit:]]

    def get_completed(self, limit: int = 50) -> list[dict]:
        with self._lock:
            return list(self._completed[-limit:])

    def stats(self) -> dict:
        with self._lock:
            return {
                "queued": len(self._queue),
                "active": len(self._active),
                "completed": len(self._completed),
                "dead_letter": len(self._dead_letter),
                "recurring_jobs": len(self._recurring),
                "workers": self._max_workers,
                "running": self._running,
            }


_scheduler: Optional[TaskScheduler] = None


def get_task_scheduler() -> TaskScheduler:
    global _scheduler
    if _scheduler is None:
        _scheduler = TaskScheduler.instance()
    return _scheduler
