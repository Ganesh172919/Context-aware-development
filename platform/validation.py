"""Hallucination reduction and output validation: syntax checking, semantic validation, self-consistency, tool-assisted grounding."""

import re
import json
import time
import threading
from typing import Any, Optional


class ValidationResult:
    __slots__ = ("valid", "errors", "warnings", "confidence", "checks_passed", "checks_total")

    def __init__(self):
        self.valid = True
        self.errors: list[str] = []
        self.warnings: list[str] = []
        self.confidence = 1.0
        self.checks_passed = 0
        self.checks_total = 0

    def add_error(self, msg: str):
        self.errors.append(msg)
        self.valid = False

    def add_warning(self, msg: str):
        self.warnings.append(msg)
        self.confidence -= 0.1

    def pass_check(self):
        self.checks_passed += 1
        self.checks_total += 1

    def fail_check(self, msg: str):
        self.checks_total += 1
        self.add_error(msg)

    def to_dict(self) -> dict:
        return {
            "valid": self.valid,
            "errors": self.errors,
            "warnings": self.warnings,
            "confidence": round(max(0, min(1, self.confidence)), 4),
            "checks_passed": self.checks_passed,
            "checks_total": self.checks_total,
        }


class SyntaxValidator:

    @staticmethod
    def validate_python(code: str) -> tuple[bool, str]:
        try:
            compile(code, "<validation>", "exec")
            return True, ""
        except SyntaxError as e:
            return False, f"SyntaxError at line {e.lineno}: {e.msg}"

    @staticmethod
    def validate_json(text: str) -> tuple[bool, str]:
        try:
            json.loads(text)
            return True, ""
        except json.JSONDecodeError as e:
            return False, f"JSONDecodeError: {e.msg} at line {e.lineno}"

    @staticmethod
    def validate_brackets(code: str) -> tuple[bool, str]:
        pairs = {"(": ")", "[": "]", "{": "}"}
        stack = []
        in_string = False
        string_char = None
        escape = False
        for i, ch in enumerate(code):
            if escape:
                escape = False
                continue
            if ch == "\\":
                escape = True
                continue
            if in_string:
                if ch == string_char:
                    in_string = False
                continue
            if ch in ("'", '"', '`'):
                in_string = True
                string_char = ch
                continue
            if ch in pairs:
                stack.append((pairs[ch], i))
            elif ch in pairs.values():
                if not stack:
                    return False, f"Unexpected closing bracket '{ch}' at position {i}"
                expected, open_pos = stack.pop()
                if ch != expected:
                    return False, f"Mismatched bracket at position {i}: expected '{expected}', got '{ch}'"
        if stack:
            unclosed = ", ".join(f"'{e}' opened at pos {p}" for e, p in stack)
            return False, f"Unclosed brackets: {unclosed}"
        return True, ""

    def validate(self, code: str, language: str) -> tuple[bool, str]:
        if language in ("python", "py"):
            return self.validate_python(code)
        if language == "json":
            return self.validate_json(code)
        return self.validate_brackets(code)


class SemanticValidator:

    @staticmethod
    def check_completeness(code: str, language: str) -> list[str]:
        issues = []
        if language in ("python", "py"):
            if re.search(r"def\s+\w+\s*\([^)]*\)\s*:\s*\n\s*pass\b", code):
                issues.append("Contains stub function with 'pass'")
            if "# TODO" in code or "# FIXME" in code:
                issues.append("Contains TODO/FIXME comments")
            if re.search(r"raise\s+NotImplementedError", code):
                issues.append("Contains NotImplementedError")
        elif language in ("javascript", "typescript", "js", "ts"):
            if re.search(r"function\s+\w+\s*\([^)]*\)\s*\{\s*\}", code):
                issues.append("Contains empty function body")
            if "// TODO" in code or "/* TODO" in code:
                issues.append("Contains TODO comments")
            if "throw new Error('Not implemented')" in code:
                issues.append("Contains Not Implemented error")
        return issues

    @staticmethod
    def check_consistency(code: str, language: str) -> list[str]:
        issues = []
        if language in ("python", "py"):
            defined_funcs = set(re.findall(r"def\s+(\w+)\s*\(", code))
            called_funcs = set(re.findall(r"(?<!\bdef\s)(\w+)\s*\(", code))
            builtins = {"print", "len", "range", "int", "str", "float", "list",
                        "dict", "set", "tuple", "type", "isinstance", "hasattr",
                        "getattr", "setattr", "super", "open", "input", "sorted",
                        "enumerate", "zip", "map", "filter", "any", "all", "min",
                        "max", "sum", "abs", "round", "reversed", "bool", "bytes",
                        "chr", "ord", "hex", "oct", "bin", "id", "hash", "repr",
                        "format", "property", "staticmethod", "classmethod",
                        "ValueError", "TypeError", "KeyError", "IndexError",
                        "AttributeError", "RuntimeError", "Exception", "object",
                        "next", "iter", "compile", "eval", "exec", "dir", "vars",
                        "globals", "locals", "callable", "issubclass", "breakpoint"}
            imports = set(re.findall(r"from\s+\w+\s+import\s+(\w+)", code))
            imports.update(re.findall(r"import\s+(\w+)", code))
            undefined = called_funcs - defined_funcs - builtins - imports
            undefined = {f for f in undefined if not f.startswith("_") and f[0].islower()}
            if len(undefined) > 5:
                issues.append(f"Potentially undefined functions: {', '.join(list(undefined)[:5])}")
        return issues

    @staticmethod
    def check_security(code: str, language: str) -> list[str]:
        issues = []
        dangerous_patterns = [
            (r"eval\s*\(", "Use of eval() is dangerous"),
            (r"exec\s*\(", "Use of exec() is dangerous"),
            (r"os\.system\s*\(", "Use of os.system() — prefer subprocess"),
            (r"__import__\s*\(", "Dynamic import detected"),
            (r"pickle\.loads?\s*\(", "Pickle deserialization security risk"),
            (r"subprocess\.call\s*\([^,]*shell\s*=\s*True", "subprocess with shell=True"),
        ]
        for pattern, msg in dangerous_patterns:
            if re.search(pattern, code):
                issues.append(msg)
        return issues


class SelfConsistencyChecker:

    @staticmethod
    def check_response_coherence(prompt: str, response: str) -> float:
        if not response.strip():
            return 0.0
        score = 0.5
        prompt_words = set(prompt.lower().split())
        response_words = set(response.lower().split())
        overlap = prompt_words & response_words
        if len(prompt_words) > 0:
            relevance = len(overlap) / len(prompt_words)
            score += min(relevance * 0.3, 0.3)
        if "```" in response:
            score += 0.1
        code_block_count = response.count("```")
        if code_block_count % 2 != 0:
            score -= 0.2
        if len(response) < 20:
            score -= 0.2
        if len(response) > 50000:
            score -= 0.1
        repetition_score = SelfConsistencyChecker._check_repetition(response)
        score -= repetition_score * 0.3
        return max(0.0, min(1.0, score))

    @staticmethod
    def _check_repetition(text: str) -> float:
        lines = text.split("\n")
        if len(lines) < 3:
            return 0.0
        unique_lines = set(line.strip() for line in lines if line.strip())
        if len(lines) > 0:
            repetition_ratio = 1.0 - (len(unique_lines) / len(lines))
            return max(0.0, repetition_ratio - 0.5) * 2
        return 0.0


class OutputValidator:
    __slots__ = ("_syntax", "_semantic", "_consistency", "_lock", "_stats")

    def __init__(self):
        self._syntax = SyntaxValidator()
        self._semantic = SemanticValidator()
        self._consistency = SelfConsistencyChecker()
        self._lock = threading.Lock()
        self._stats = {
            "validations": 0, "passed": 0, "failed": 0,
            "avg_confidence": 0.0, "_confidence_sum": 0.0,
        }

    def validate(self, content: str, language: str = "",
                 prompt: str = "", strict: bool = False) -> dict:
        result = ValidationResult()
        code_blocks = self._extract_code_blocks(content)
        for lang, code in code_blocks:
            actual_lang = lang or language or "text"
            valid, error = self._syntax.validate(code, actual_lang)
            if valid:
                result.pass_check()
            else:
                if strict:
                    result.fail_check(f"Syntax [{actual_lang}]: {error}")
                else:
                    result.add_warning(f"Syntax [{actual_lang}]: {error}")
                    result.checks_total += 1
            completeness = self._semantic.check_completeness(code, actual_lang)
            if completeness:
                for issue in completeness:
                    result.add_warning(f"Completeness: {issue}")
            else:
                result.pass_check()
            security = self._semantic.check_security(code, actual_lang)
            for issue in security:
                result.add_warning(f"Security: {issue}")
            if not security:
                result.pass_check()
        if prompt:
            coherence = self._consistency.check_response_coherence(prompt, content)
            result.confidence = min(result.confidence, coherence + 0.3)
            if coherence < 0.2:
                result.add_warning(f"Low coherence score: {coherence:.2f}")
            else:
                result.pass_check()
        with self._lock:
            self._stats["validations"] += 1
            if result.valid:
                self._stats["passed"] += 1
            else:
                self._stats["failed"] += 1
            self._stats["_confidence_sum"] += result.confidence
            self._stats["avg_confidence"] = round(
                self._stats["_confidence_sum"] / self._stats["validations"], 4
            )
        return result.to_dict()

    @staticmethod
    def _extract_code_blocks(text: str) -> list[tuple[str, str]]:
        pattern = r"```(\w*)\n(.*?)```"
        matches = re.findall(pattern, text, re.DOTALL)
        if matches:
            return [(lang or "text", code.strip()) for lang, code in matches]
        return []

    def get_stats(self) -> dict:
        with self._lock:
            s = self._stats.copy()
            s.pop("_confidence_sum", None)
            return s


validator = OutputValidator()
