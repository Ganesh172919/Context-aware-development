"""Autonomous stateful agent with multi-step reasoning, task decomposition, self-correction, and execution state management."""

import time
import json
import uuid
import threading
from typing import Any, Optional, Callable
from enum import Enum

from config import cfg
from ai_engine import engine
from context_manager import context_window
from agent_memory import agent_memory
from safety import guard, containment, loop_detector
import database as db


class TaskStatus(Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    BLOCKED = "blocked"
    CANCELLED = "cancelled"


class TaskStep:
    __slots__ = ("id", "description", "status", "result", "error",
                 "dependencies", "created_at", "started_at", "completed_at",
                 "retries", "max_retries")

    def __init__(self, description: str, dependencies: list[str] = None, max_retries: int = 2):
        self.id = uuid.uuid4().hex[:8]
        self.description = description
        self.status = TaskStatus.PENDING
        self.result: Optional[Any] = None
        self.error: Optional[str] = None
        self.dependencies = dependencies or []
        self.created_at = time.time()
        self.started_at: Optional[float] = None
        self.completed_at: Optional[float] = None
        self.retries = 0
        self.max_retries = max_retries

    def to_dict(self) -> dict:
        return {
            "id": self.id, "description": self.description,
            "status": self.status.value, "result": self.result,
            "error": self.error, "dependencies": self.dependencies,
            "created_at": self.created_at, "started_at": self.started_at,
            "completed_at": self.completed_at, "retries": self.retries,
        }


class Task:
    __slots__ = ("id", "name", "description", "steps", "status",
                 "context", "created_at", "completed_at", "metadata")

    def __init__(self, name: str, description: str, context: dict = None):
        self.id = uuid.uuid4().hex[:12]
        self.name = name
        self.description = description
        self.steps: list[TaskStep] = []
        self.status = TaskStatus.PENDING
        self.context = context or {}
        self.created_at = time.time()
        self.completed_at: Optional[float] = None
        self.metadata: dict = {}

    def add_step(self, description: str, dependencies: list[str] = None) -> TaskStep:
        step = TaskStep(description, dependencies)
        self.steps.append(step)
        return step

    def get_next_step(self) -> Optional[TaskStep]:
        for step in self.steps:
            if step.status == TaskStatus.PENDING:
                all_deps_done = all(
                    any(s.id == dep and s.status == TaskStatus.COMPLETED for s in self.steps)
                    for dep in step.dependencies
                )
                if all_deps_done:
                    return step
        return None

    def is_complete(self) -> bool:
        return all(s.status in (TaskStatus.COMPLETED, TaskStatus.CANCELLED) for s in self.steps)

    def has_failures(self) -> bool:
        return any(s.status == TaskStatus.FAILED for s in self.steps)

    def to_dict(self) -> dict:
        return {
            "id": self.id, "name": self.name, "description": self.description,
            "status": self.status.value, "steps": [s.to_dict() for s in self.steps],
            "context": self.context, "created_at": self.created_at,
            "completed_at": self.completed_at, "metadata": self.metadata,
        }


class TaskDecomposer:
    _DECOMPOSE_PROMPT = """Decompose the following task into atomic executable steps.
Each step should be a specific, actionable instruction.
Output as JSON array of objects with "description" and "dependencies" (array of step indices, 0-based).

Task: {task}

Context: {context}

Respond ONLY with a valid JSON array."""

    def decompose(self, task_description: str, context: str = "") -> list[dict]:
        prompt = self._DECOMPOSE_PROMPT.format(task=task_description, context=context)
        result = engine.generate("code_generation", prompt, language="json")
        content = result.get("content", "")
        steps = self._parse_steps(content)
        if not steps:
            steps = [{"description": task_description, "dependencies": []}]
        return steps

    @staticmethod
    def _parse_steps(content: str) -> list[dict]:
        import re
        json_match = re.search(r'\[[\s\S]*\]', content)
        if json_match:
            try:
                parsed = json.loads(json_match.group())
                if isinstance(parsed, list):
                    valid = []
                    for item in parsed:
                        if isinstance(item, dict) and "description" in item:
                            valid.append({
                                "description": str(item["description"]),
                                "dependencies": [str(d) for d in item.get("dependencies", [])],
                            })
                    return valid
            except json.JSONDecodeError:
                pass
        return []


class SelfCorrector:
    _CORRECTION_PROMPT = """The previous execution produced an error.

Original task: {task}
Step: {step}
Error: {error}
Previous result: {result}

Analyze the error and provide a corrected approach. Output the corrected solution."""

    def attempt_correction(self, task_desc: str, step_desc: str,
                           error: str, previous_result: str = "") -> dict:
        prompt = self._CORRECTION_PROMPT.format(
            task=task_desc, step=step_desc,
            error=error, result=previous_result[:2000]
        )
        return engine.generate("fix_code", prompt)


class AutonomousAgent:
    __slots__ = ("_tasks", "_lock", "_decomposer", "_corrector",
                 "_execution_history", "_state")

    def __init__(self):
        self._tasks: dict[str, Task] = {}
        self._lock = threading.RLock()
        self._decomposer = TaskDecomposer()
        self._corrector = SelfCorrector()
        self._execution_history: list[dict] = []
        self._state: dict[str, Any] = {
            "total_tasks": 0, "completed_tasks": 0, "failed_tasks": 0,
            "total_steps": 0, "completed_steps": 0,
            "corrections_attempted": 0, "corrections_succeeded": 0,
        }

    def create_task(self, name: str, description: str,
                    context: dict = None, auto_decompose: bool = True) -> dict:
        task = Task(name, description, context)
        if auto_decompose:
            ctx_str = json.dumps(context) if context else ""
            steps = self._decomposer.decompose(description, ctx_str)
            step_ids = {}
            for i, step_data in enumerate(steps):
                step = task.add_step(step_data["description"])
                step_ids[str(i)] = step.id
            for i, step_data in enumerate(steps):
                task_step = task.steps[i]
                task_step.dependencies = [
                    step_ids[d] for d in step_data.get("dependencies", [])
                    if d in step_ids
                ]
        else:
            task.add_step(description)
        with self._lock:
            self._tasks[task.id] = task
            self._state["total_tasks"] += 1
            self._state["total_steps"] += len(task.steps)
        agent_memory.store(f"task:{task.id}", task.to_dict(), "tasks", 2.0, [name])
        return task.to_dict()

    def execute_task(self, task_id: str) -> dict:
        with self._lock:
            task = self._tasks.get(task_id)
            if not task:
                return {"error": f"Task not found: {task_id}"}
        if not containment.can_execute("agent"):
            return {"error": "Agent subsystem circuit breaker is open"}
        task.status = TaskStatus.RUNNING
        results = []
        while True:
            step = task.get_next_step()
            if not step:
                break
            if not loop_detector.tick(f"task:{task_id}"):
                task.status = TaskStatus.FAILED
                return {"error": "Infinite loop detected in task execution"}
            step_result = self._execute_step(task, step)
            results.append(step_result)
            if step.status == TaskStatus.FAILED and step.retries >= step.max_retries:
                correction = self._attempt_self_correction(task, step)
                results.append(correction)
                if step.status != TaskStatus.COMPLETED:
                    recovery = self._try_recovery_path(task, step)
                    if recovery:
                        results.append(recovery)
        if task.is_complete():
            task.status = TaskStatus.COMPLETED
            task.completed_at = time.time()
            with self._lock:
                self._state["completed_tasks"] += 1
            containment.record_success("agent")
        elif task.has_failures():
            task.status = TaskStatus.FAILED
            with self._lock:
                self._state["failed_tasks"] += 1
            containment.record_failure("agent", "Task had failed steps")
        self._execution_history.append({
            "task_id": task_id, "status": task.status.value,
            "steps": len(results), "timestamp": time.time(),
        })
        if len(self._execution_history) > 500:
            self._execution_history = self._execution_history[-500:]
        return task.to_dict()

    def _execute_step(self, task: Task, step: TaskStep) -> dict:
        step.status = TaskStatus.RUNNING
        step.started_at = time.time()
        context_entries = context_window.build_context(step.description, max_tokens=4000)
        context_text = "\n".join(e["content"] for e in context_entries)
        execution = guard.run_with_timeout(
            engine.generate,
            args=("code_generation", step.description, context_text),
            timeout=60
        )
        if execution["timed_out"] or execution["error"]:
            step.status = TaskStatus.FAILED
            step.error = execution.get("error", "Execution timed out")
            step.retries += 1
            return step.to_dict()
        result = execution["value"]
        if result and isinstance(result, dict):
            step.result = result.get("content", "")
            step.status = TaskStatus.COMPLETED
            step.completed_at = time.time()
            with self._lock:
                self._state["completed_steps"] += 1
            context_window.add(
                f"step_result:{step.id}",
                step.result[:2000],
                priority=3, category="step_results"
            )
        else:
            step.status = TaskStatus.FAILED
            step.error = "No valid response from engine"
            step.retries += 1
        return step.to_dict()

    def _attempt_self_correction(self, task: Task, step: TaskStep) -> dict:
        with self._lock:
            self._state["corrections_attempted"] += 1
        correction = self._corrector.attempt_correction(
            task.description, step.description,
            step.error or "Unknown error",
            str(step.result or "")[:2000]
        )
        if correction.get("status") == "success":
            step.result = correction.get("content", "")
            step.status = TaskStatus.COMPLETED
            step.completed_at = time.time()
            step.error = None
            with self._lock:
                self._state["corrections_succeeded"] += 1
                self._state["completed_steps"] += 1
        return {"correction_applied": step.status == TaskStatus.COMPLETED, **step.to_dict()}

    def _try_recovery_path(self, task: Task, failed_step: TaskStep) -> Optional[dict]:
        dependent_steps = [
            s for s in task.steps
            if failed_step.id in s.dependencies and s.status == TaskStatus.PENDING
        ]
        for dep_step in dependent_steps:
            dep_step.status = TaskStatus.CANCELLED
        if dependent_steps:
            return {
                "recovery": "cancelled_dependent_steps",
                "cancelled": [s.id for s in dependent_steps],
            }
        return None

    def get_task(self, task_id: str) -> Optional[dict]:
        with self._lock:
            task = self._tasks.get(task_id)
            return task.to_dict() if task else None

    def list_tasks(self, status: str = "") -> list[dict]:
        with self._lock:
            tasks = list(self._tasks.values())
        if status:
            try:
                filter_status = TaskStatus(status)
                tasks = [t for t in tasks if t.status == filter_status]
            except ValueError:
                pass
        return [t.to_dict() for t in tasks]

    def cancel_task(self, task_id: str) -> bool:
        with self._lock:
            task = self._tasks.get(task_id)
            if task and task.status in (TaskStatus.PENDING, TaskStatus.RUNNING):
                task.status = TaskStatus.CANCELLED
                for step in task.steps:
                    if step.status in (TaskStatus.PENDING, TaskStatus.RUNNING):
                        step.status = TaskStatus.CANCELLED
                return True
        return False

    def get_execution_state(self) -> dict:
        with self._lock:
            return {
                "state": self._state.copy(),
                "active_tasks": [
                    t.to_dict() for t in self._tasks.values()
                    if t.status == TaskStatus.RUNNING
                ],
                "recent_history": self._execution_history[-20:],
            }

    def reason(self, prompt: str, session_id: str = "", max_steps: int = 5) -> dict:
        context_entries = context_window.build_context(prompt, max_tokens=4000)
        context_text = "\n".join(e["content"] for e in context_entries)
        memory_items = agent_memory.search(prompt, max_results=5)
        if memory_items:
            context_text += "\n\nRelevant memories:\n"
            for item in memory_items:
                context_text += f"- {item['key']}: {str(item['value'])[:200]}\n"
        steps_taken = []
        current_prompt = prompt
        for i in range(max_steps):
            if not loop_detector.tick(f"reason:{hash(prompt)}"):
                break
            result = engine.generate("code_generation", current_prompt, context_text)
            step_info = {
                "step": i + 1,
                "prompt": current_prompt[:200],
                "result": result.get("content", "")[:500],
                "tokens": result.get("tokens_out", 0),
            }
            steps_taken.append(step_info)
            content = result.get("content", "")
            if content and ("COMPLETE" in content or "DONE" in content or i == max_steps - 1):
                break
            if self._needs_followup(content):
                current_prompt = f"Continue from the previous response:\n{content[-1000:]}\n\nOriginal task: {prompt}"
            else:
                break
        agent_memory.store(
            f"reasoning:{uuid.uuid4().hex[:6]}",
            {"prompt": prompt[:200], "steps": len(steps_taken)},
            "reasoning", 1.5
        )
        final_content = steps_taken[-1]["result"] if steps_taken else ""
        return {
            "result": final_content,
            "steps_taken": len(steps_taken),
            "steps": steps_taken,
        }

    @staticmethod
    def _needs_followup(content: str) -> bool:
        indicators = [
            "to be continued", "next step", "continuing",
            "...", "TODO", "INCOMPLETE", "part 1",
        ]
        content_lower = content.lower()
        return any(ind.lower() in content_lower for ind in indicators)


agent = AutonomousAgent()
containment.register_subsystem("agent")
