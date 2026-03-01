"""Declarative workflow engine with step execution, conditionals, and templates.

Features:
- Step types: action, condition, parallel, wait
- Variable substitution
- Step retry with backoff
- Built-in action registry
- Workflow templates
- Execution history
"""

import os
import re
import json
import time
import uuid
import copy
import threading
from typing import Any, Optional, Callable
from enum import Enum


class StepStatus(Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    SKIPPED = "skipped"


class WorkflowStatus(Enum):
    DRAFT = "draft"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class StepType(Enum):
    ACTION = "action"
    CONDITION = "condition"
    PARALLEL = "parallel"
    WAIT = "wait"


class WorkflowStep:
    __slots__ = (
        "id", "name", "step_type", "action", "params", "condition",
        "on_success", "on_failure", "retry_count", "max_retries",
        "timeout", "status", "result", "error", "duration_ms",
        "started_at", "completed_at", "parallel_steps",
    )

    def __init__(self, name: str, step_type: StepType = StepType.ACTION,
                 action: str = "", params: dict = None, condition: str = "",
                 on_success: str = "", on_failure: str = "",
                 max_retries: int = 0, timeout: int = 60):
        self.id = uuid.uuid4().hex[:12]
        self.name = name
        self.step_type = step_type
        self.action = action
        self.params = params or {}
        self.condition = condition
        self.on_success = on_success
        self.on_failure = on_failure
        self.retry_count = 0
        self.max_retries = max_retries
        self.timeout = timeout
        self.status = StepStatus.PENDING
        self.result: Any = None
        self.error = ""
        self.duration_ms = 0.0
        self.started_at = 0.0
        self.completed_at = 0.0
        self.parallel_steps: list["WorkflowStep"] = []

    def to_dict(self) -> dict:
        return {
            "id": self.id, "name": self.name, "type": self.step_type.value,
            "action": self.action, "status": self.status.value,
            "error": self.error, "duration_ms": round(self.duration_ms, 2),
        }


class WorkflowDefinition:
    def __init__(self, name: str, description: str = "", version: str = "1.0"):
        self.name = name
        self.description = description
        self.version = version
        self.steps: list[WorkflowStep] = []
        self.variables: dict[str, Any] = {}
        self.tags: list[str] = []

    def add_step(self, name: str, action: str = "", params: dict = None,
                 step_type: StepType = StepType.ACTION, **kw) -> "WorkflowDefinition":
        self.steps.append(WorkflowStep(name, step_type, action, params, **kw))
        return self

    def add_condition(self, name: str, condition: str, on_success: str = "",
                      on_failure: str = "") -> "WorkflowDefinition":
        self.steps.append(WorkflowStep(name, StepType.CONDITION, condition=condition,
                                       on_success=on_success, on_failure=on_failure))
        return self

    def add_parallel(self, name: str, sub_steps: list[dict]) -> "WorkflowDefinition":
        step = WorkflowStep(name, StepType.PARALLEL)
        for s in sub_steps:
            step.parallel_steps.append(WorkflowStep(s.get("name", ""), StepType.ACTION,
                                                     s.get("action", ""), s.get("params", {})))
        self.steps.append(step)
        return self

    def set_variable(self, key: str, value: Any) -> "WorkflowDefinition":
        self.variables[key] = value
        return self

    def to_dict(self) -> dict:
        return {"name": self.name, "description": self.description, "version": self.version,
                "steps": [s.to_dict() for s in self.steps], "variables": self.variables}

    @classmethod
    def from_dict(cls, data: dict) -> "WorkflowDefinition":
        wf = cls(data.get("name", ""), data.get("description", ""), data.get("version", "1.0"))
        wf.variables = data.get("variables", {})
        wf.tags = data.get("tags", [])
        for sd in data.get("steps", []):
            st = StepType(sd.get("type", "action"))
            step = WorkflowStep(sd.get("name", ""), st, sd.get("action", ""), sd.get("params", {}),
                                sd.get("condition", ""), sd.get("on_success", ""), sd.get("on_failure", ""),
                                sd.get("retries", 0), sd.get("timeout", 60))
            if st == StepType.PARALLEL:
                for sub in sd.get("parallel", []):
                    step.parallel_steps.append(WorkflowStep(sub.get("name", ""), StepType.ACTION,
                                                             sub.get("action", ""), sub.get("params", {})))
            wf.steps.append(step)
        return wf


class WorkflowRun:
    def __init__(self, definition: WorkflowDefinition, run_id: str = ""):
        self.run_id = run_id or uuid.uuid4().hex[:16]
        self.definition_name = definition.name
        self.steps = copy.deepcopy(definition.steps)
        self.variables = dict(definition.variables)
        self.status = WorkflowStatus.RUNNING
        self.current_step_index = 0
        self.started_at = time.time()
        self.completed_at = 0.0
        self.error = ""
        self.outputs: dict[str, Any] = {}

    @property
    def progress(self) -> float:
        if not self.steps:
            return 1.0
        done = sum(1 for s in self.steps if s.status in (StepStatus.COMPLETED, StepStatus.SKIPPED))
        return done / len(self.steps)

    def to_dict(self) -> dict:
        return {"run_id": self.run_id, "workflow": self.definition_name,
                "status": self.status.value, "progress": round(self.progress * 100, 1),
                "steps": [s.to_dict() for s in self.steps], "error": self.error}


class ActionRegistry:
    def __init__(self):
        self._actions: dict[str, Callable] = {}
        self._actions["log"] = lambda p, c: f"[LOG] {p.get('message', '')}"
        self._actions["set_variable"] = self._set_var
        self._actions["delay"] = lambda p, c: (time.sleep(min(p.get("seconds", 1), 30)), "delayed")[1]
        self._actions["file_read"] = self._file_read
        self._actions["file_write"] = self._file_write

    def register(self, name: str, fn: Callable) -> None:
        self._actions[name] = fn

    def execute(self, action: str, params: dict, ctx: dict) -> Any:
        fn = self._actions.get(action)
        if not fn:
            raise ValueError(f"Unknown action: {action}")
        return fn(params, ctx)

    @staticmethod
    def _set_var(p: dict, c: dict) -> str:
        c.setdefault("variables", {})[p.get("key", "")] = p.get("value", "")
        return f"Set {p.get('key')}"

    @staticmethod
    def _file_read(p: dict, c: dict) -> str:
        path = p.get("path", "")
        if os.path.isfile(path) and os.path.getsize(path) < 1048576:
            with open(path, "r", encoding="utf-8", errors="replace") as f:
                return f.read()
        return "File not found or too large"

    @staticmethod
    def _file_write(p: dict, c: dict) -> str:
        path = p.get("path", "")
        content = p.get("content", "")
        os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
        with open(path, "w", encoding="utf-8") as f:
            f.write(content)
        return f"Written {len(content)} bytes"


class WorkflowEngine:
    def __init__(self):
        self._definitions: dict[str, WorkflowDefinition] = {}
        self._runs: dict[str, WorkflowRun] = {}
        self._actions = ActionRegistry()
        self._lock = threading.RLock()
        self._history: list[dict] = []
        self._init_builtins()

    def _init_builtins(self) -> None:
        review = WorkflowDefinition("code_review", "Automated code review pipeline")
        review.add_step("analyze", "log", {"message": "Analyzing code structure"})
        review.add_step("security", "log", {"message": "Security check"})
        review.add_step("quality", "log", {"message": "Quality check"})
        self._definitions["code_review"] = review

        ci = WorkflowDefinition("ci_pipeline", "CI check pipeline")
        ci.add_step("lint", "log", {"message": "Linting"})
        ci.add_step("test", "log", {"message": "Testing"})
        ci.add_step("validate", "log", {"message": "Validating"})
        self._definitions["ci_pipeline"] = ci

    def register(self, definition: WorkflowDefinition) -> None:
        with self._lock:
            self._definitions[definition.name] = definition

    def register_action(self, name: str, fn: Callable) -> None:
        self._actions.register(name, fn)

    def execute(self, workflow_name: str, variables: dict = None) -> WorkflowRun:
        with self._lock:
            defn = self._definitions.get(workflow_name)
            if not defn:
                run = WorkflowRun(WorkflowDefinition(workflow_name))
                run.status = WorkflowStatus.FAILED
                run.error = f"Unknown workflow: {workflow_name}"
                return run
        run = WorkflowRun(defn)
        if variables:
            run.variables.update(variables)
        with self._lock:
            self._runs[run.run_id] = run
        try:
            self._run_steps(run)
        except Exception as e:
            run.status = WorkflowStatus.FAILED
            run.error = str(e)
        run.completed_at = time.time()
        if run.status == WorkflowStatus.RUNNING:
            failed = any(s.status == StepStatus.FAILED for s in run.steps)
            run.status = WorkflowStatus.FAILED if failed else WorkflowStatus.COMPLETED
        with self._lock:
            self._history.append({"run_id": run.run_id, "workflow": run.definition_name,
                                   "status": run.status.value, "ts": time.time()})
            if len(self._history) > 500:
                self._history = self._history[-250:]
        return run

    def _run_steps(self, run: WorkflowRun) -> None:
        ctx = {"variables": run.variables, "outputs": run.outputs}
        for i, step in enumerate(run.steps):
            if run.status == WorkflowStatus.CANCELLED:
                step.status = StepStatus.SKIPPED
                continue
            run.current_step_index = i
            if step.step_type == StepType.PARALLEL:
                self._run_parallel(step, ctx)
            elif step.step_type == StepType.WAIT:
                step.status = StepStatus.RUNNING
                step.started_at = time.time()
                time.sleep(min(step.params.get("seconds", 1), 60))
                step.status = StepStatus.COMPLETED
                step.completed_at = time.time()
            else:
                self._run_action(step, ctx)

    def _run_action(self, step: WorkflowStep, ctx: dict) -> None:
        step.status = StepStatus.RUNNING
        step.started_at = time.time()
        params = {k: self._subst(v, ctx.get("variables", {})) if isinstance(v, str) else v
                  for k, v in step.params.items()}
        while step.retry_count <= step.max_retries:
            try:
                step.result = self._actions.execute(step.action, params, ctx)
                step.status = StepStatus.COMPLETED
                ctx["outputs"][step.name] = step.result
                break
            except Exception as e:
                step.error = str(e)
                step.retry_count += 1
                if step.retry_count > step.max_retries:
                    step.status = StepStatus.FAILED
                else:
                    time.sleep(min(2 ** step.retry_count, 10))
        step.completed_at = time.time()
        step.duration_ms = (step.completed_at - step.started_at) * 1000

    def _run_parallel(self, step: WorkflowStep, ctx: dict) -> None:
        step.status = StepStatus.RUNNING
        step.started_at = time.time()
        threads = [threading.Thread(target=self._run_action, args=(s, ctx), daemon=True)
                   for s in step.parallel_steps]
        for t in threads:
            t.start()
        for t in threads:
            t.join(timeout=step.timeout)
        failed = any(s.status == StepStatus.FAILED for s in step.parallel_steps)
        step.status = StepStatus.FAILED if failed else StepStatus.COMPLETED
        step.completed_at = time.time()
        step.duration_ms = (step.completed_at - step.started_at) * 1000

    @staticmethod
    def _subst(text: str, variables: dict) -> str:
        for k, v in variables.items():
            text = text.replace(f"${{{k}}}", str(v))
        return text

    def get_run(self, run_id: str) -> Optional[dict]:
        with self._lock:
            run = self._runs.get(run_id)
            return run.to_dict() if run else None

    def cancel_run(self, run_id: str) -> bool:
        with self._lock:
            run = self._runs.get(run_id)
            if run and run.status == WorkflowStatus.RUNNING:
                run.status = WorkflowStatus.CANCELLED
                return True
            return False

    def list_workflows(self) -> list[dict]:
        with self._lock:
            return [{"name": d.name, "description": d.description, "steps": len(d.steps)}
                    for d in self._definitions.values()]

    def list_runs(self, limit: int = 50) -> list[dict]:
        with self._lock:
            runs = sorted(self._runs.values(), key=lambda r: r.started_at, reverse=True)
            return [r.to_dict() for r in runs[:limit]]


_engine: Optional[WorkflowEngine] = None


def get_workflow_engine() -> WorkflowEngine:
    global _engine
    if _engine is None:
        _engine = WorkflowEngine()
    return _engine
