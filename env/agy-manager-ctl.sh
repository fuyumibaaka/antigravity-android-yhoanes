#!/usr/bin/env bash
# Helper to run bundled Antigravity-Manager (127.0.0.1:8045) + local CORS proxy (127.0.0.1:8046).
set -euo pipefail

ACTION="${1:-status}"
PREFIX_DIR="${PREFIX:-$HOME/usr}"
DATA_DIR="$HOME/.antigravity_tools"
KEY_FILE="$DATA_DIR/local_api_key"
MGR_BIN="$PREFIX_DIR/bin/antigravity-server"
PROXY_PY="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/custom_model_proxy.py"
MGR_PID="$DATA_DIR/manager.pid"
PROXY_PID="$DATA_DIR/proxy.pid"
MGR_LOG="$DATA_DIR/manager.log"
PROXY_LOG="$DATA_DIR/proxy.log"

mkdir -p "$DATA_DIR"

ensure_key() {
  if [ -n "${ABV_API_KEY:-}" ]; then
    return
  fi
  if [ ! -f "$KEY_FILE" ]; then
    python -c "import secrets; print(secrets.token_urlsafe(24))" > "$KEY_FILE"
    chmod 600 "$KEY_FILE"
  fi
  ABV_API_KEY="$(cat "$KEY_FILE")"
  export ABV_API_KEY
}

is_running() {
  local pf="$1"
  [ -f "$pf" ] && kill -0 "$(cat "$pf")" 2>/dev/null
}

start_all() {
  ensure_key
  export ABV_BIND_LOCAL_ONLY=1

  if [ -x "$MGR_BIN" ]; then
    if is_running "$MGR_PID"; then
      echo "antigravity-server: already running (PID $(cat "$MGR_PID"))"
    else
      nohup "$MGR_BIN" -p 8045 >"$MGR_LOG" 2>&1 &
      echo $! > "$MGR_PID"
      echo "antigravity-server: started on http://127.0.0.1:8045 (PID $(cat "$MGR_PID"))"
    fi
  else
    echo "antigravity-server: not found at $MGR_BIN"
  fi

  if [ -f "$PROXY_PY" ]; then
    if is_running "$PROXY_PID"; then
      echo "custom_model_proxy: already running (PID $(cat "$PROXY_PID"))"
    else
      nohup python "$PROXY_PY" >"$PROXY_LOG" 2>&1 &
      echo $! > "$PROXY_PID"
      echo "custom_model_proxy: started on http://127.0.0.1:8046 (PID $(cat "$PROXY_PID"))"
    fi
  fi

  echo "Local API Key file: $KEY_FILE"
}

stop_all() {
  for pair in "antigravity-server:$MGR_PID" "custom_model_proxy:$PROXY_PID"; do
    name="${pair%%:*}"
    pf="${pair#*:}"
    if is_running "$pf"; then
      kill "$(cat "$pf")" 2>/dev/null || true
      rm -f "$pf"
      echo "$name: stopped"
    else
      rm -f "$pf"
      echo "$name: not running"
    fi
  done
}

status_all() {
  for pair in "antigravity-server:$MGR_PID" "custom_model_proxy:$PROXY_PID"; do
    name="${pair%%:*}"
    pf="${pair#*:}"
    if is_running "$pf"; then
      echo "$name: running (PID $(cat "$pf"))"
    else
      echo "$name: stopped"
    fi
  done
}

case "$ACTION" in
  start) start_all ;;
  stop) stop_all ;;
  restart) stop_all; start_all ;;
  status) status_all ;;
  key) ensure_key; echo "$ABV_API_KEY" ;;
  *) echo "usage: bash $0 {start|stop|restart|status|key}"; exit 1 ;;
esac
