"""Example plugin: Template library for common code patterns."""

from plugins import register_tool, register_page


TEMPLATES = {
    "python_cli": {
        "name": "Python CLI Application",
        "language": "python",
        "files": {
            "main.py": '''"""CLI Application."""
import argparse
import sys

def create_parser():
    parser = argparse.ArgumentParser(description="CLI Application")
    parser.add_argument("command", choices=["run", "status", "config"], help="Command to execute")
    parser.add_argument("-v", "--verbose", action="store_true", help="Verbose output")
    parser.add_argument("-o", "--output", default="-", help="Output file (- for stdout)")
    return parser

def cmd_run(args):
    print("Running..." if not args.verbose else "Running with verbose output...")

def cmd_status(args):
    print("Status: OK")

def cmd_config(args):
    print("Configuration: default")

def main():
    parser = create_parser()
    args = parser.parse_args()
    commands = {"run": cmd_run, "status": cmd_status, "config": cmd_config}
    commands[args.command](args)

if __name__ == "__main__":
    main()
''',
            "requirements.txt": "# No external dependencies\n",
        },
    },
    "python_server": {
        "name": "Python HTTP Server",
        "language": "python",
        "files": {
            "server.py": '''"""Simple HTTP Server."""
from http.server import HTTPServer, BaseHTTPRequestHandler
import json

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"status": "ok"}).encode())

    def log_message(self, format, *args):
        pass

if __name__ == "__main__":
    server = HTTPServer(("127.0.0.1", 8080), Handler)
    print("Server on http://127.0.0.1:8080")
    server.serve_forever()
''',
        },
    },
    "html_page": {
        "name": "HTML Starter Page",
        "language": "html",
        "files": {
            "index.html": '''<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Starter Page</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { font-family: system-ui, sans-serif; background: #0a0a0a; color: #e0e0e0; display: flex; justify-content: center; align-items: center; min-height: 100vh; }
        .container { text-align: center; padding: 2rem; }
        h1 { font-size: 2.5rem; margin-bottom: 1rem; background: linear-gradient(135deg, #667eea, #764ba2); -webkit-background-clip: text; -webkit-text-fill-color: transparent; }
    </style>
</head>
<body>
    <div class="container">
        <h1>Hello World</h1>
        <p>Your starter page is ready.</p>
    </div>
</body>
</html>
''',
        },
    },
}


@register_tool("template_library", "Browse and use code templates")
def template_library(template_name: str = "", **kwargs) -> dict:
    if not template_name:
        return {"templates": [{"id": k, "name": v["name"], "language": v["language"]} for k, v in TEMPLATES.items()]}
    t = TEMPLATES.get(template_name)
    if not t:
        return {"error": f"Template '{template_name}' not found", "available": list(TEMPLATES.keys())}
    return {"template": t}


@register_page("templates", "Template library browser page")
def templates_page(**kwargs) -> str:
    items = ""
    for tid, t in TEMPLATES.items():
        items += f'<div class="card"><h3>{t["name"]}</h3><span class="badge">{t["language"]}</span>'
        items += f'<p>{len(t["files"])} file(s)</p></div>'
    return f'<div class="grid">{items}</div>'
