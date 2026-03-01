"""Example plugin: Custom linter rules for code review."""

from plugins import register_tool, register_endpoint


@register_tool("custom_linter", "Applies custom organization-specific linting rules")
def custom_linter(code: str, language: str = "python", **kwargs) -> dict:
    issues = []
    lines = code.split("\n")
    for i, line in enumerate(lines, 1):
        if len(line) > 120:
            issues.append({"line": i, "severity": "warning", "message": f"Line exceeds 120 characters ({len(line)} chars)", "rule": "line-length"})
        if line.rstrip() != line:
            issues.append({"line": i, "severity": "info", "message": "Trailing whitespace", "rule": "no-trailing-whitespace"})
        if "\t" in line and language == "python":
            issues.append({"line": i, "severity": "warning", "message": "Tab character found, use spaces", "rule": "no-tabs"})
    if language == "python":
        for i, line in enumerate(lines, 1):
            stripped = line.strip()
            if stripped.startswith("import *") or "import *" in stripped:
                issues.append({"line": i, "severity": "error", "message": "Wildcard imports are not allowed", "rule": "no-wildcard-import"})
            if "eval(" in stripped or "exec(" in stripped:
                issues.append({"line": i, "severity": "error", "message": "eval/exec usage is prohibited", "rule": "no-eval"})
            if "# TODO" in stripped or "# FIXME" in stripped or "# HACK" in stripped:
                issues.append({"line": i, "severity": "warning", "message": "Unresolved TODO/FIXME/HACK comment", "rule": "no-unresolved-comments"})
    return {"issues": issues, "total": len(issues), "language": language}


@register_tool("style_enforcer", "Enforces organization coding style conventions")
def style_enforcer(code: str, language: str = "python", **kwargs) -> dict:
    suggestions = []
    lines = code.split("\n")
    if language == "python":
        for i, line in enumerate(lines, 1):
            stripped = line.strip()
            if stripped.startswith("class ") and not any(c.isupper() for c in stripped.split("(")[0].split()[-1]):
                suggestions.append({"line": i, "message": "Class names should use CamelCase", "type": "naming"})
            if stripped.startswith("def ") and any(c.isupper() for c in stripped.split("(")[0].split()[-1]):
                suggestions.append({"line": i, "message": "Function names should use snake_case", "type": "naming"})
    return {"suggestions": suggestions, "total": len(suggestions), "language": language}
