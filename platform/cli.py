"""ContextOS Labs CLI - Experimental interactive CLI for the local labs runtime."""

import sys
import json
import urllib.request
import urllib.error

BASE_URL = "http://127.0.0.1:8000"

COMMANDS = {
    "generate": ("/api/v1/generate", "Generate code from prompt"),
    "scaffold": ("/api/v1/scaffold", "Generate project scaffold"),
    "review": ("/api/v1/review", "Review code"),
    "refactor": ("/api/v1/refactor", "Refactor code"),
    "explain": ("/api/v1/explain", "Explain code"),
    "convert": ("/api/v1/convert", "Convert between languages"),
    "fix": ("/api/v1/fix", "Fix broken code"),
    "api": ("/api/v1/api-from-schema", "Generate API from schema"),
    "sql": ("/api/v1/nl-to-sql", "Natural language to SQL"),
    "regex": ("/api/v1/regex", "Build regex pattern"),
    "diff": ("/api/v1/diff-summary", "Summarize git diff"),
    "docs": ("/api/v1/doc-gen", "Generate documentation"),
    "profile": ("/api/v1/profile", "Performance profiling"),
    "shell": ("/api/v1/shell", "Generate shell commands"),
    "strip": ("/api/v1/strip", "Strip boilerplate"),
    "deps": ("/api/v1/deps", "Analyze dependencies"),
    "learn": ("/api/v1/learn", "Learning mode"),
    "multifile": ("/api/v1/multifile", "Multi-file generation"),
    "health": ("/health", "Check server health"),
    "metrics": ("/api/v1/metrics", "View usage metrics"),
    "plugins": ("/api/v1/plugins", "List plugins"),
    "export": ("/api/v1/export", "Export all data"),
    "diag": ("/api/v1/diagnostics", "Run system diagnostics"),
    "sysinfo": ("/api/v1/system-info", "System information"),
    "perf": ("/api/v1/performance", "Performance report"),
    "safety": ("/api/v1/safety", "Safety dashboard"),
    "validate": ("/api/v1/validate", "Validate code output"),
    "agent-state": ("/api/v1/agent/state", "Agent execution state"),
    "agent-tasks": ("/api/v1/agent/tasks", "List agent tasks"),
    "memory": ("/api/v1/agent-memory", "Agent memory stats"),
    "context": ("/api/v1/context", "Context window usage"),
    "index-struct": ("/api/v1/index/structure", "Project structure"),
    "val-stats": ("/api/v1/validation/stats", "Validation statistics"),
}

GET_ONLY = {
    "health", "metrics", "plugins", "export", "diag", "sysinfo",
    "perf", "safety", "agent-state", "agent-tasks", "memory",
    "context", "index-struct", "val-stats",
}

POST_COMMANDS = {
    "reason": ("/api/v1/agent/reason", "Multi-step agent reasoning"),
    "create-task": ("/api/v1/agent/create-task", "Create autonomous task"),
    "index": ("/api/v1/index", "Index a codebase directory"),
}


def _post(endpoint: str, data: dict) -> dict:
    body = json.dumps(data).encode()
    req = urllib.request.Request(
        f"{BASE_URL}{endpoint}", data=body,
        headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as e:
        return json.loads(e.read())
    except urllib.error.URLError:
        return {"error": "Cannot connect to server. Is it running?"}


def _get(endpoint: str) -> dict:
    try:
        with urllib.request.urlopen(f"{BASE_URL}{endpoint}", timeout=10) as resp:
            return json.loads(resp.read())
    except urllib.error.URLError:
        return {"error": "Cannot connect to server. Is it running?"}


def _print_result(data: dict):
    if "error" in data:
        print(f"\n❌ Error: {data['error']}")
        return
    content = data.get("content", "")
    if content:
        print(f"\n{content}")
    else:
        print(json.dumps(data, indent=2, default=str))
    if data.get("duration_ms"):
        print(f"\n⏱️  {data['duration_ms']:.0f}ms | Model: {data.get('model', 'unknown')} | Tokens: {data.get('tokens_in', 0)}→{data.get('tokens_out', 0)}")


def _interactive():
    print("ContextOS Labs Interactive CLI v2.0")
    print("Type 'help' for commands, 'quit' to exit\n")
    lang = "python"
    while True:
        try:
            line = input("contextos-labs> ").strip()
        except (EOFError, KeyboardInterrupt):
            print("\nBye!")
            break
        if not line:
            continue
        if line in ("quit", "exit", "q"):
            break
        if line == "help":
            print("\n═══ AI Generation Commands ═══")
            for cmd in ("generate", "scaffold", "review", "refactor", "explain",
                        "convert", "fix", "api", "sql", "regex", "diff", "docs",
                        "profile", "shell", "strip", "deps", "learn", "multifile"):
                _, desc = COMMANDS[cmd]
                print(f"  {cmd:<14} {desc}")
            print("\n═══ Agent Commands ═══")
            for cmd, (_, desc) in POST_COMMANDS.items():
                print(f"  {cmd:<14} {desc}")
            print(f"  {'agent-state':<14} Agent execution state")
            print(f"  {'agent-tasks':<14} List agent tasks")
            print(f"  {'memory':<14} Agent memory stats")
            print(f"  {'context':<14} Context window usage")
            print("\n═══ System Commands ═══")
            for cmd in ("health", "metrics", "plugins", "diag", "sysinfo",
                        "perf", "safety", "validate", "index", "index-struct",
                        "val-stats", "export"):
                if cmd in COMMANDS:
                    _, desc = COMMANDS[cmd]
                elif cmd in POST_COMMANDS:
                    _, desc = POST_COMMANDS[cmd]
                else:
                    continue
                print(f"  {cmd:<14} {desc}")
            print(f"\n  {'lang <name>':<14} Set default language (current: {lang})")
            print(f"  {'help':<14} Show this help")
            print(f"  {'quit':<14} Exit")
            continue
        if line.startswith("lang "):
            lang = line.split(" ", 1)[1].strip()
            print(f"Default language set to: {lang}")
            continue
        parts = line.split(" ", 1)
        cmd = parts[0]
        prompt = parts[1] if len(parts) > 1 else ""
        if cmd in COMMANDS:
            if cmd in GET_ONLY:
                _print_result(_get(COMMANDS[cmd][0]))
            elif cmd == "validate":
                if not prompt:
                    prompt = input("code> ").strip()
                _print_result(_post(COMMANDS[cmd][0], {"content": prompt, "language": lang}))
            else:
                if not prompt:
                    prompt = input("prompt> ").strip()
                _print_result(_post(COMMANDS[cmd][0], {"prompt": prompt, "language": lang}))
        elif cmd == "reason":
            if not prompt:
                prompt = input("prompt> ").strip()
            _print_result(_post(POST_COMMANDS[cmd][0], {"prompt": prompt, "max_steps": 5}))
        elif cmd == "create-task":
            if not prompt:
                prompt = input("description> ").strip()
            _print_result(_post(POST_COMMANDS[cmd][0], {
                "name": prompt[:50], "description": prompt, "auto_decompose": True
            }))
        elif cmd == "index":
            if not prompt:
                prompt = input("directory> ").strip()
            _print_result(_post(POST_COMMANDS[cmd][0], {"root": prompt}))
        else:
            _print_result(_post("/api/v1/generate", {"prompt": line, "language": lang}))


def main():
    if len(sys.argv) < 2:
        _interactive()
        return
    cmd = sys.argv[1]
    if cmd in ("--help", "-h"):
        print("Usage: python cli.py [command] [prompt]")
        print("\nCommands:")
        for c, (_, desc) in sorted({**COMMANDS, **POST_COMMANDS}.items()):
            print(f"  {c:<14} {desc}")
        return
    if cmd in COMMANDS:
        endpoint, _ = COMMANDS[cmd]
        if cmd in GET_ONLY:
            _print_result(_get(endpoint))
        else:
            prompt = " ".join(sys.argv[2:]) if len(sys.argv) > 2 else input("prompt> ")
            _print_result(_post(endpoint, {"prompt": prompt, "language": "python"}))
    elif cmd in POST_COMMANDS:
        endpoint, _ = POST_COMMANDS[cmd]
        prompt = " ".join(sys.argv[2:]) if len(sys.argv) > 2 else input("prompt> ")
        if cmd == "reason":
            _print_result(_post(endpoint, {"prompt": prompt}))
        elif cmd == "create-task":
            _print_result(_post(endpoint, {"name": prompt[:50], "description": prompt}))
        elif cmd == "index":
            _print_result(_post(endpoint, {"root": prompt}))
    else:
        prompt = " ".join(sys.argv[1:])
        _print_result(_post("/api/v1/generate", {"prompt": prompt, "language": "python"}))


if __name__ == "__main__":
    main()
