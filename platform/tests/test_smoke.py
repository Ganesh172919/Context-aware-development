import json
import os
import socket
import subprocess
import sys
import time
import unittest
from pathlib import Path
from urllib.request import urlopen

PLATFORM_ROOT = Path(__file__).resolve().parents[1]
CONFIG_PATH = PLATFORM_ROOT / "config.toml"
MAIN_PATH = PLATFORM_ROOT / "main.py"
README_PATH = PLATFORM_ROOT / "README.md"
PYPROJECT_PATH = PLATFORM_ROOT / "pyproject.toml"


def reserve_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


class ContextOSLabsSmokeTest(unittest.TestCase):
    def test_runtime_metadata_exists(self):
        self.assertTrue(README_PATH.exists())
        self.assertTrue(PYPROJECT_PATH.exists())
        self.assertIn("experimental", README_PATH.read_text(encoding="utf-8").lower())
        self.assertIn("contextos-labs-runtime", PYPROJECT_PATH.read_text(encoding="utf-8"))

    def test_server_health_endpoint(self):
        original_config = CONFIG_PATH.read_text(encoding="utf-8")
        port = reserve_port()
        updated_config = original_config.replace('port = 8000', f'port = {port}', 1)
        self.assertNotEqual(updated_config, original_config)

        process = None
        try:
            CONFIG_PATH.write_text(updated_config, encoding="utf-8")
            env = os.environ.copy()
            env.setdefault("PYTHONIOENCODING", "utf-8")
            process = subprocess.Popen(
                [sys.executable, str(MAIN_PATH)],
                cwd=str(PLATFORM_ROOT),
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True
            )

            deadline = time.time() + 20
            while time.time() < deadline:
                self.assertIsNotNone(process)
                if process.poll() is not None:
                    output = process.communicate(timeout=5)[0]
                    self.fail(f"ContextOS Labs runtime exited early.\n{output}")
                try:
                    with urlopen(f"http://127.0.0.1:{port}/health", timeout=1) as response:
                        self.assertEqual(response.status, 200)
                        payload = json.load(response)
                    self.assertEqual(payload["status"], "healthy")
                    self.assertIn("pid", payload)
                    return
                except Exception:
                    time.sleep(0.5)

            output = ""
            if process.stdout is not None:
                try:
                    output = process.stdout.read()
                except Exception:
                    output = ""
            self.fail(f"Timed out waiting for /health on port {port}.\n{output}")
        finally:
            if process is not None and process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)
            if process is not None:
                try:
                    if process.stdout is not None:
                        process.stdout.close()
                except Exception:
                    pass
            CONFIG_PATH.write_text(original_config, encoding="utf-8")
