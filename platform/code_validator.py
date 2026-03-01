"""Code validation pipeline for generated output quality assurance.

Validates AI-generated code through multiple stages:
1. Syntax validation (per-language)
2. Security scanning (dangerous patterns)
3. Import resolution (verify imports exist)
4. Architecture rule checking (naming conventions, module boundaries)
5. Quality scoring (complexity, readability metrics)

Produces a ValidationReport with pass/fail, issues, and confidence score.
"""

import re
import ast
import json
import time
import threading
from typing import Any, Optional
from enum import Enum


class Severity(Enum):
    INFO = "info"
    WARNING = "warning"
    ERROR = "error"
    CRITICAL = "critical"


class ValidationIssue:
    """A single validation finding."""

    __slots__ = ("rule", "severity", "message", "line", "column", "suggestion")

    def __init__(self, rule: str, severity: Severity, message: str,
                 line: int = 0, column: int = 0, suggestion: str = ""):
        self.rule = rule
        self.severity = severity
        self.message = message
        self.line = line
        self.column = column
        self.suggestion = suggestion

    def to_dict(self) -> dict:
        d: dict[str, Any] = {
            "rule": self.rule,
            "severity": self.severity.value,
            "message": self.message,
        }
        if self.line > 0:
            d["line"] = self.line
        if self.column > 0:
            d["column"] = self.column
        if self.suggestion:
            d["suggestion"] = self.suggestion
        return d


class ValidationReport:
    """Aggregate result of all validation stages."""

    def __init__(self, code: str, language: str):
        self.code = code
        self.language = language
        self.issues: list[ValidationIssue] = []
        self.stages_run: list[str] = []
        self.confidence: float = 1.0
        self.duration_ms: float = 0
        self.metadata: dict[str, Any] = {}

    @property
    def passed(self) -> bool:
        return not any(i.severity in (Severity.ERROR, Severity.CRITICAL) for i in self.issues)

    @property
    def error_count(self) -> int:
        return sum(1 for i in self.issues if i.severity in (Severity.ERROR, Severity.CRITICAL))

    @property
    def warning_count(self) -> int:
        return sum(1 for i in self.issues if i.severity == Severity.WARNING)

    def add_issue(self, issue: ValidationIssue) -> None:
        self.issues.append(issue)
        # Degrade confidence per issue
        penalty = {Severity.INFO: 0.01, Severity.WARNING: 0.05,
                    Severity.ERROR: 0.15, Severity.CRITICAL: 0.30}
        self.confidence = max(0.0, self.confidence - penalty.get(issue.severity, 0.05))

    def to_dict(self) -> dict:
        return {
            "passed": self.passed,
            "confidence": round(self.confidence, 3),
            "error_count": self.error_count,
            "warning_count": self.warning_count,
            "issues": [i.to_dict() for i in self.issues],
            "stages_run": self.stages_run,
            "duration_ms": round(self.duration_ms, 2),
            "language": self.language,
            "metadata": self.metadata,
        }

    def summary(self) -> str:
        status = "PASSED" if self.passed else "FAILED"
        return (f"Validation {status}: {self.error_count} errors, "
                f"{self.warning_count} warnings, confidence={self.confidence:.2f}")


class SyntaxValidator:
    """Validate syntax correctness for multiple languages."""

    def validate(self, code: str, language: str, report: ValidationReport) -> None:
        report.stages_run.append("syntax")
        lang = language.lower()
        if lang in ("python", "py"):
            self._validate_python(code, report)
        elif lang in ("javascript", "js", "typescript", "ts", "jsx", "tsx"):
            self._validate_js_ts(code, report)
        elif lang in ("json",):
            self._validate_json(code, report)
        elif lang in ("html",):
            self._validate_html(code, report)
        elif lang in ("sql",):
            self._validate_sql(code, report)

    def _validate_python(self, code: str, report: ValidationReport) -> None:
        try:
            ast.parse(code)
        except SyntaxError as e:
            report.add_issue(ValidationIssue(
                "syntax.python", Severity.ERROR,
                f"Python syntax error: {e.msg}",
                line=e.lineno or 0, column=e.offset or 0,
                suggestion="Check for missing colons, indentation, or unclosed brackets",
            ))

    def _validate_js_ts(self, code: str, report: ValidationReport) -> None:
        # Basic bracket/paren/brace matching
        stack: list[tuple[str, int]] = []
        pairs = {"(": ")", "[": "]", "{": "}"}
        in_string = False
        string_char = ""
        for line_no, line in enumerate(code.split("\n"), 1):
            for col, ch in enumerate(line):
                if in_string:
                    if ch == string_char and (col == 0 or line[col - 1] != "\\"):
                        in_string = False
                    continue
                if ch in ("'", '"', "`"):
                    in_string = True
                    string_char = ch
                elif ch in pairs:
                    stack.append((ch, line_no))
                elif ch in pairs.values():
                    if not stack:
                        report.add_issue(ValidationIssue(
                            "syntax.brackets", Severity.ERROR,
                            f"Unexpected closing '{ch}'", line=line_no, column=col,
                        ))
                    else:
                        open_ch, _ = stack.pop()
                        if pairs.get(open_ch) != ch:
                            report.add_issue(ValidationIssue(
                                "syntax.brackets", Severity.ERROR,
                                f"Mismatched brackets: '{open_ch}' and '{ch}'", line=line_no,
                            ))
        for open_ch, line_no in stack:
            report.add_issue(ValidationIssue(
                "syntax.brackets", Severity.ERROR,
                f"Unclosed '{open_ch}' from line {line_no}", line=line_no,
            ))

    def _validate_json(self, code: str, report: ValidationReport) -> None:
        try:
            json.loads(code)
        except json.JSONDecodeError as e:
            report.add_issue(ValidationIssue(
                "syntax.json", Severity.ERROR,
                f"Invalid JSON: {e.msg}", line=e.lineno, column=e.colno,
            ))

    def _validate_html(self, code: str, report: ValidationReport) -> None:
        # Basic tag matching
        open_tags: list[tuple[str, int]] = []
        void_elements = {"area", "base", "br", "col", "embed", "hr", "img",
                         "input", "link", "meta", "param", "source", "track", "wbr"}
        for line_no, line in enumerate(code.split("\n"), 1):
            for m in re.finditer(r"<(/?)(\w+)[^>]*(/?)>", line):
                is_close = m.group(1) == "/"
                tag = m.group(2).lower()
                is_self_close = m.group(3) == "/"
                if tag in void_elements or is_self_close:
                    continue
                if is_close:
                    if open_tags and open_tags[-1][0] == tag:
                        open_tags.pop()
                    elif open_tags:
                        report.add_issue(ValidationIssue(
                            "syntax.html", Severity.WARNING,
                            f"Unexpected closing tag </{tag}>", line=line_no,
                        ))
                else:
                    open_tags.append((tag, line_no))

    def _validate_sql(self, code: str, report: ValidationReport) -> None:
        # Basic SQL validation
        upper = code.upper().strip()
        keywords = ["SELECT", "INSERT", "UPDATE", "DELETE", "CREATE", "ALTER", "DROP"]
        if not any(upper.startswith(kw) for kw in keywords):
            report.add_issue(ValidationIssue(
                "syntax.sql", Severity.WARNING,
                "Code doesn't start with a recognized SQL keyword",
            ))


class SecurityScanner:
    """Detect dangerous patterns in generated code."""

    _DANGEROUS_PATTERNS = {
        "python": [
            (r"\beval\s*\(", "Use of eval() is dangerous — consider ast.literal_eval()"),
            (r"\bexec\s*\(", "Use of exec() can execute arbitrary code"),
            (r"\b__import__\s*\(", "Dynamic imports via __import__ are risky"),
            (r"\bos\.system\s*\(", "os.system() is vulnerable to shell injection — use subprocess"),
            (r"\bsubprocess\..*shell\s*=\s*True", "shell=True with user input is a command injection risk"),
            (r"\bpickle\.loads?\s*\(", "pickle deserialization can execute arbitrary code"),
            (r"password\s*=\s*['\"](?!\\{|<)", "Hardcoded password detected"),
            (r"api_key\s*=\s*['\"][A-Za-z0-9]", "Hardcoded API key detected"),
        ],
        "javascript": [
            (r"\beval\s*\(", "Use of eval() is dangerous"),
            (r"\bnew\s+Function\s*\(", "Dynamic function creation is risky"),
            (r"innerHTML\s*=", "Setting innerHTML can lead to XSS — use textContent"),
            (r"document\.write\s*\(", "document.write() can overwrite the entire page"),
            (r"\.exec\s*\(", "RegExp.exec with user input can cause ReDoS"),
            (r"password\s*[:=]\s*['\"][A-Za-z0-9]", "Hardcoded password detected"),
        ],
        "sql": [
            (r"['\"]\s*\+\s*\w+", "String concatenation in SQL — use parameterized queries"),
            (r"DROP\s+TABLE", "DROP TABLE statement detected"),
            (r"DELETE\s+FROM\s+\w+\s*$", "DELETE without WHERE clause"),
            (r"GRANT\s+ALL", "GRANT ALL PRIVILEGES is overly permissive"),
        ],
    }

    def scan(self, code: str, language: str, report: ValidationReport) -> None:
        report.stages_run.append("security")
        lang = language.lower()
        # Map aliases
        lang_map = {"py": "python", "js": "javascript", "ts": "javascript",
                     "jsx": "javascript", "tsx": "javascript"}
        effective_lang = lang_map.get(lang, lang)
        patterns = self._DANGEROUS_PATTERNS.get(effective_lang, [])
        for pattern, message in patterns:
            for m in re.finditer(pattern, code, re.IGNORECASE):
                # Find line number
                line_no = code[:m.start()].count("\n") + 1
                report.add_issue(ValidationIssue(
                    "security.dangerous_pattern", Severity.WARNING,
                    message, line=line_no,
                    suggestion="Review this pattern for security implications",
                ))


class ImportValidator:
    """Validate that imports reference known modules."""

    _PYTHON_STDLIB = {
        "os", "sys", "re", "json", "time", "math", "hashlib", "uuid",
        "threading", "typing", "enum", "abc", "ast", "collections",
        "datetime", "functools", "itertools", "pathlib", "subprocess",
        "sqlite3", "io", "logging", "unittest", "dataclasses", "copy",
        "shutil", "gzip", "base64", "hmac", "secrets", "tempfile",
        "contextlib", "traceback", "importlib", "struct", "socket",
        "http", "urllib", "asyncio", "concurrent", "multiprocessing",
    }

    _COMMON_PACKAGES = {
        "flask", "django", "fastapi", "requests", "numpy", "pandas",
        "pytest", "pydantic", "sqlalchemy", "redis", "celery",
        "aiohttp", "httpx", "click", "rich", "typer",
    }

    def validate(self, code: str, language: str, report: ValidationReport) -> None:
        report.stages_run.append("imports")
        lang = language.lower()
        if lang in ("python", "py"):
            self._validate_python_imports(code, report)
        elif lang in ("javascript", "js", "typescript", "ts"):
            self._validate_js_imports(code, report)

    def _validate_python_imports(self, code: str, report: ValidationReport) -> None:
        for line_no, line in enumerate(code.split("\n"), 1):
            line = line.strip()
            m = re.match(r"^(?:from\s+(\S+)|import\s+(\S+))", line)
            if m:
                module = (m.group(1) or m.group(2)).split(".")[0]
                if module.startswith("_") or module.startswith("."):
                    continue
                known = self._PYTHON_STDLIB | self._COMMON_PACKAGES
                if module not in known:
                    report.add_issue(ValidationIssue(
                        "imports.unknown", Severity.INFO,
                        f"Import '{module}' is not in standard library or common packages",
                        line=line_no,
                        suggestion=f"Verify that '{module}' is installed: pip install {module}",
                    ))

    def _validate_js_imports(self, code: str, report: ValidationReport) -> None:
        for line_no, line in enumerate(code.split("\n"), 1):
            m = re.match(r"""(?:import\s+.*?from\s+['"](.+?)['"]|require\(['"](.+?)['"]\))""", line.strip())
            if m:
                module = m.group(1) or m.group(2)
                if module.startswith(".") or module.startswith("@"):
                    continue
                # Flag if it looks like a typo (very short, no /)
                if len(module) <= 2 and "/" not in module:
                    report.add_issue(ValidationIssue(
                        "imports.suspicious", Severity.WARNING,
                        f"Suspicious import '{module}' — very short name",
                        line=line_no,
                    ))


class ArchitectureChecker:
    """Validate generated code follows architectural patterns and conventions."""

    def __init__(self, rules: list[dict] = None):
        self._rules = rules or self._default_rules()

    def _default_rules(self) -> list[dict]:
        return [
            {
                "id": "arch.class_naming",
                "pattern": r"class\s+([a-z]\w*)",
                "message": "Class names should use PascalCase",
                "severity": "warning",
                "languages": ["python", "javascript", "typescript"],
            },
            {
                "id": "arch.no_global_state",
                "pattern": r"^[A-Z_]+\s*=\s*(?:{}|\[\]|set\(\))",
                "message": "Avoid mutable global state — use class attributes or dependency injection",
                "severity": "warning",
                "languages": ["python"],
            },
            {
                "id": "arch.no_magic_numbers",
                "pattern": r"(?<!['\"\w])(?:100|1000|1024|3600|86400)\b(?!['\"])",
                "message": "Consider extracting magic number to a named constant",
                "severity": "info",
                "languages": ["python", "javascript", "typescript"],
            },
            {
                "id": "arch.function_length",
                "check": "function_length",
                "max_lines": 50,
                "message": "Function exceeds {max_lines} lines — consider splitting",
                "severity": "warning",
                "languages": ["python"],
            },
            {
                "id": "arch.no_bare_except",
                "pattern": r"except\s*:",
                "message": "Avoid bare except — catch specific exceptions",
                "severity": "warning",
                "languages": ["python"],
            },
            {
                "id": "arch.no_console_log",
                "pattern": r"console\.log\s*\(",
                "message": "Use a structured logger instead of console.log()",
                "severity": "info",
                "languages": ["javascript", "typescript"],
            },
        ]

    def check(self, code: str, language: str, report: ValidationReport) -> None:
        report.stages_run.append("architecture")
        lang = language.lower()
        lang_map = {"py": "python", "js": "javascript", "ts": "typescript"}
        effective_lang = lang_map.get(lang, lang)

        for rule in self._rules:
            if effective_lang not in rule.get("languages", []):
                continue
            if "pattern" in rule:
                self._check_pattern(code, rule, report)
            elif rule.get("check") == "function_length":
                self._check_function_length(code, effective_lang, rule, report)

    def _check_pattern(self, code: str, rule: dict, report: ValidationReport) -> None:
        severity = Severity.WARNING if rule["severity"] == "warning" else Severity.INFO
        for m in re.finditer(rule["pattern"], code, re.MULTILINE):
            line_no = code[:m.start()].count("\n") + 1
            report.add_issue(ValidationIssue(
                rule["id"], severity, rule["message"], line=line_no,
            ))

    def _check_function_length(self, code: str, language: str, rule: dict, report: ValidationReport) -> None:
        max_lines = rule.get("max_lines", 50)
        if language == "python":
            lines = code.split("\n")
            func_start: Optional[int] = None
            func_indent: int = 0
            func_name: str = ""
            for i, line in enumerate(lines):
                stripped = line.lstrip()
                indent = len(line) - len(stripped)
                if stripped.startswith("def "):
                    if func_start is not None:
                        length = i - func_start
                        if length > max_lines:
                            report.add_issue(ValidationIssue(
                                rule["id"], Severity.WARNING,
                                f"Function '{func_name}' is {length} lines long ({max_lines} max)",
                                line=func_start + 1,
                            ))
                    func_start = i
                    func_indent = indent
                    func_name = re.match(r"def\s+(\w+)", stripped).group(1) if re.match(r"def\s+(\w+)", stripped) else "unknown"
            # Check last function
            if func_start is not None:
                length = len(lines) - func_start
                if length > max_lines:
                    report.add_issue(ValidationIssue(
                        rule["id"], Severity.WARNING,
                        f"Function '{func_name}' is {length} lines long ({max_lines} max)",
                        line=func_start + 1,
                    ))


class QualityScorer:
    """Compute code quality metrics."""

    def score(self, code: str, language: str, report: ValidationReport) -> None:
        report.stages_run.append("quality")
        lines = code.split("\n")
        non_empty = [l for l in lines if l.strip()]
        comment_lines = sum(1 for l in lines if l.strip().startswith(("#", "//", "/*", "*", "/**")))

        metrics = {
            "total_lines": len(lines),
            "code_lines": len(non_empty) - comment_lines,
            "comment_lines": comment_lines,
            "comment_ratio": round(comment_lines / max(len(non_empty), 1), 3),
            "avg_line_length": round(sum(len(l) for l in non_empty) / max(len(non_empty), 1), 1),
            "max_line_length": max((len(l) for l in lines), default=0),
        }

        # Long lines
        for i, line in enumerate(lines, 1):
            if len(line) > 120:
                report.add_issue(ValidationIssue(
                    "quality.line_length", Severity.INFO,
                    f"Line {i} is {len(line)} chars (>120)", line=i,
                ))

        # Very low comment ratio
        if metrics["code_lines"] > 20 and metrics["comment_ratio"] < 0.05:
            report.add_issue(ValidationIssue(
                "quality.comments", Severity.INFO,
                "Low comment ratio — consider adding documentation",
            ))

        report.metadata["quality_metrics"] = metrics


class CodeValidator:
    """Orchestrates the full code validation pipeline."""

    def __init__(self):
        self._syntax = SyntaxValidator()
        self._security = SecurityScanner()
        self._imports = ImportValidator()
        self._architecture = ArchitectureChecker()
        self._quality = QualityScorer()
        self._lock = threading.Lock()
        self._history: list[dict] = []

    def validate(self, code: str, language: str = "python",
                 skip_stages: list[str] = None) -> ValidationReport:
        """Run the full validation pipeline on generated code."""
        start = time.monotonic()
        report = ValidationReport(code, language)
        skip = set(skip_stages or [])

        if "syntax" not in skip:
            self._syntax.validate(code, language, report)
        if "security" not in skip:
            self._security.scan(code, language, report)
        if "imports" not in skip:
            self._imports.validate(code, language, report)
        if "architecture" not in skip:
            self._architecture.check(code, language, report)
        if "quality" not in skip:
            self._quality.score(code, language, report)

        report.duration_ms = (time.monotonic() - start) * 1000

        # Record history
        with self._lock:
            self._history.append({
                "timestamp": time.time(),
                "language": language,
                "passed": report.passed,
                "confidence": report.confidence,
                "issues": report.error_count + report.warning_count,
            })
            if len(self._history) > 500:
                self._history = self._history[-250:]

        return report

    def validate_and_suggest(self, code: str, language: str = "python") -> dict:
        """Validate and produce a structured response with suggestions."""
        report = self.validate(code, language)
        result = report.to_dict()
        if not report.passed:
            result["action"] = "reject"
            result["reason"] = f"{report.error_count} errors found"
            result["suggestions"] = [
                i.suggestion for i in report.issues
                if i.suggestion and i.severity in (Severity.ERROR, Severity.CRITICAL)
            ]
        elif report.confidence < 0.5:
            result["action"] = "review"
            result["reason"] = f"Low confidence: {report.confidence:.2f}"
        else:
            result["action"] = "accept"
        return result

    def get_stats(self) -> dict:
        with self._lock:
            if not self._history:
                return {"total": 0, "pass_rate": 0, "avg_confidence": 0}
            total = len(self._history)
            passed = sum(1 for h in self._history if h["passed"])
            avg_conf = sum(h["confidence"] for h in self._history) / total
            return {
                "total": total,
                "pass_rate": round(passed / total, 3),
                "avg_confidence": round(avg_conf, 3),
            }


# --- Module-level singleton ---

_validator: Optional[CodeValidator] = None


def get_code_validator() -> CodeValidator:
    global _validator
    if _validator is None:
        _validator = CodeValidator()
    return _validator


def validate_code(code: str, language: str = "python") -> ValidationReport:
    return get_code_validator().validate(code, language)
