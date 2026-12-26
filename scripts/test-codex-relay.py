"""Run with Python 3.11+ and Codex CLI. Optional first argument is the native CLI path."""

import http.server
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import tomllib


ROOT = Path(__file__).resolve().parents[1]
KEY = "fake-managed-relay-new"
MODEL = "gpt-5.6-sol"
GATEWAY = "https://api.bob-api.com/v1"


class Endpoint(http.server.BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.server.calls.append((
            self.path, body["model"], self.headers.get_all("Authorization") == [f"Bearer {KEY}"],
            self.headers.get("X-Group"),
        ))
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        message = {"type": "message", "role": "assistant", "id": "msg_1",
                   "content": [{"type": "output_text", "text": "OK"}]}
        for event in [
            {"type": "response.created", "response": {"id": "resp_1"}},
            {"type": "response.output_item.done", "item": message},
            {"type": "response.completed", "response": {
                "id": "resp_1", "status": "completed", "output": [message]}},
        ]:
            self.wfile.write(f"data: {json.dumps(event)}\n\n".encode())


def run_case(cli, label, raw, server):
    config = tomllib.loads(raw)
    assert config["model_provider"] == "custom" and config["model"] == MODEL
    provider = config["model_providers"]["custom"]
    assert provider["base_url"] == GATEWAY and provider["wire_api"] == "responses"
    assert provider["env_key"] == "CUSTOM_OPENAI_API_KEY"
    assert "experimental_bearer_token" not in provider and KEY not in raw
    if label.endswith("/minimal"):
        assert config["model_providers"]["other"] == {"name": "preserved"}
        assert config["model_providers"]["unnamed"] == {
            "name": "unnamed", "base_url": "https://example.invalid/v1",
        }
        assert set(config["model_providers"]) == {"custom", "other", "unnamed"}
    else:
        assert set(config["model_providers"]) == {"custom"}
    server.calls = []
    with tempfile.TemporaryDirectory() as tmp:
        # The new provider must win even if the previous relay left an API key.
        (Path(tmp) / "auth.json").write_text(
            json.dumps({"OPENAI_API_KEY": "fake-old-auth-file", "auth_mode": "apikey"}),
            encoding="utf-8",
        )
        local = f"http://127.0.0.1:{server.server_port}/v1"
        (Path(tmp) / "config.toml").write_text(raw.replace(GATEWAY, local), encoding="utf-8")
        env = {k: v for k, v in os.environ.items() if k.upper() in {
            "SYSTEMROOT", "WINDIR", "TEMP", "TMP", "PATH", "PATHEXT",
            "COMSPEC", "PROGRAMFILES", "SYSTEMDRIVE",
        }}
        env.update(CODEX_HOME=tmp, HOME=tmp, USERPROFILE=tmp, CUSTOM_OPENAI_API_KEY=KEY,
                   OPENAI_API_KEY="fake-old", OPENAI_BASE_URL="http://127.0.0.1:1",
                   OLD_GROUP="old", NO_PROXY="127.0.0.1,localhost")
        result = subprocess.run(
            [cli, "exec", "--skip-git-repo-check", "--ephemeral", "--sandbox", "read-only", "Hi"],
            env=env, cwd=tmp, input=b"", capture_output=True, timeout=45,
        )
        assert result.returncode == 0, (label, result.stderr.decode(errors="replace"))
        assert server.calls == [("/v1/responses", MODEL, True, None)], (label, server.calls)
        print(f"PASS {label} POST /v1/responses {MODEL}", flush=True)


def main():
    cli = sys.argv[1] if len(sys.argv) > 1 else shutil.which("codex")
    if os.name == "nt" and (not cli or not cli.endswith(".exe")):
        package = Path(os.environ["APPDATA"]) / "npm/node_modules/@openai/codex"
        cli = next(package.rglob("codex.exe"), None)
    if not cli:
        raise SystemExit("Pass the path to the native Codex CLI as the first argument.")
    cli = Path(cli).resolve()
    subprocess.run([cli, "--version"], check=True)
    test = subprocess.run([
        "cargo", "test", "--manifest-path", "src-tauri/Cargo.toml", "--locked", "--offline",
        "--lib", "bob_relay_fresh_empty_and_legacy_installs", "--", "--nocapture",
    ], cwd=ROOT, stdout=subprocess.PIPE, check=True, encoding="utf-8")
    fixtures = re.findall(r'relay-fixture (\w+) (\w+) (".*")', test.stdout)
    cases = {
        "absent", "empty", "whitespace", "backup_only", "legacy", "minimal", "stale_headers", "dangling", "old_inline", "gateway",
    }
    assert {(p, case) for p, case, _ in fixtures} == {(p, case) for p in ("windows", "macos") for case in cases}
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Endpoint) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            for platform, label, raw in fixtures:
                run_case(cli, f"{platform}/{label}", json.loads(raw), server)
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
