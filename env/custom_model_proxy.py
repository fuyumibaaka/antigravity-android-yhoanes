#!/usr/bin/env python3
"""Lightweight zero-dependency local proxy for custom OpenAI-compatible providers.

Binds strictly to 127.0.0.1:8046 by default.
Endpoints:
  GET  /health              -> health check
  POST /scan                -> CORS-free proxy for GET {baseUrl}/models
  POST /v1/chat/completions -> OpenAI-compatible forwarding with reasoning_effort
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import urllib.error
import urllib.request

HOST = os.environ.get("AGY_CM_HOST", "127.0.0.1")
PORT = int(os.environ.get("AGY_CM_PORT", "8046"))

EFFORT_MAP = {
    "Low": "low",
    "Medium": "medium",
    "High": "high",
    "Extra": "high",
    "Max": "high",
}


def candidate_urls(base_url: str, suffix: str) -> list[str]:
    b = (base_url or "").strip().rstrip("/")
    if not b:
        return []
    if b.lower().endswith("/v1"):
        return [f"{b}{suffix}"]
    return [f"{b}/v1{suffix}", f"{b}{suffix}"]


class Handler(BaseHTTPRequestHandler):
    def _cors(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Target-Base-Url")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")

    def _json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self._cors()
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._cors()
        self.end_headers()

    def do_GET(self) -> None:
        if self.path == "/health":
            self._json(200, {"ok": True, "bind": f"{HOST}:{PORT}"})
            return
        self._json(404, {"error": "not_found"})

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length) if length > 0 else b"{}"

        if self.path == "/scan":
            try:
                req_data = json.loads(body.decode("utf-8"))
            except Exception:
                self._json(400, {"error": "invalid_json"})
                return
            base_url = req_data.get("baseUrl", "")
            api_key = req_data.get("apiKey", "")
            headers = {"Accept": "application/json"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            last_err = "no_candidate_url"
            for url in candidate_urls(base_url, "/models"):
                try:
                    req = urllib.request.Request(url, headers=headers, method="GET")
                    with urllib.request.urlopen(req, timeout=15) as resp:
                        data = resp.read()
                        self.send_response(resp.status)
                        self._cors()
                        self.send_header("Content-Type", "application/json")
                        self.send_header("Content-Length", str(len(data)))
                        self.end_headers()
                        self.wfile.write(data)
                        return
                except Exception as exc:
                    last_err = str(exc)
            self._json(502, {"error": "scan_failed", "detail": last_err})
            return

        if self.path == "/v1/chat/completions":
            target_base = self.headers.get("X-Target-Base-Url", "")
            auth = self.headers.get("Authorization", "")
            if not target_base:
                self._json(400, {"error": "missing X-Target-Base-Url header"})
                return
            try:
                payload = json.loads(body.decode("utf-8"))
                eff = payload.pop("thinking_effort", None)
                if eff in EFFORT_MAP and "reasoning_effort" not in payload:
                    payload["reasoning_effort"] = EFFORT_MAP[eff]
                fwd_body = json.dumps(payload).encode("utf-8")
            except Exception:
                fwd_body = body

            headers = {"Content-Type": "application/json"}
            if auth:
                headers["Authorization"] = auth

            urls = candidate_urls(target_base, "/chat/completions")
            if not urls:
                self._json(400, {"error": "invalid target base url"})
                return
            try:
                req = urllib.request.Request(urls[0], data=fwd_body, headers=headers, method="POST")
                with urllib.request.urlopen(req, timeout=120) as resp:
                    self.send_response(resp.status)
                    self._cors()
                    self.send_header("Content-Type", resp.headers.get("Content-Type", "application/json"))
                    self.end_headers()
                    while True:
                        chunk = resp.read(4096)
                        if not chunk:
                            break
                        self.wfile.write(chunk)
                        self.wfile.flush()
            except urllib.error.HTTPError as exc:
                err_body = exc.read()
                self.send_response(exc.code)
                self._cors()
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(err_body)
            except Exception as exc:
                self._json(502, {"error": "upstream_failed", "detail": str(exc)})
            return

        self._json(404, {"error": "not_found"})

    def log_message(self, fmt: str, *args) -> None:
        return


def main() -> None:
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"agy custom model proxy listening on http://{HOST}:{PORT}")
    server.serve_forever()


if __name__ == "__main__":
    main()
