#!/usr/bin/env bash
set -euo pipefail

PURGE=0
ROLLBACK=0
TARGET_DIR="${CONTEXT_PULSE_TARGET_DIR:-$HOME/.gemini/config/plugins/context-pulse}"
DATA_DIR="${CONTEXT_PULSE_DATA_DIR:-$HOME/.gemini/config/plugin_data/context-pulse}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --purge)
      PURGE=1
      shift
      ;;
    --rollback)
      ROLLBACK=1
      shift
      ;;
    --target-dir)
      TARGET_DIR="$2"
      shift 2
      ;;
    --data-dir)
      DATA_DIR="$2"
      shift 2
      ;;
    *)
      echo "[context-pulse] Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

info() {
  echo "[context-pulse] $*"
}

if [[ "$ROLLBACK" -eq 1 ]]; then
  BACKUPS_DIR="$DATA_DIR/backups"
  if [[ ! -d "$BACKUPS_DIR" ]]; then
    echo "[context-pulse] No backups directory found at $BACKUPS_DIR." >&2
    exit 1
  fi
  LATEST_BACKUP="$(ls -1dt "$BACKUPS_DIR"/plugin-* 2>/dev/null | head -n 1 || true)"
  if [[ -z "$LATEST_BACKUP" || ! -d "$LATEST_BACKUP" ]]; then
    echo "[context-pulse] No plugin-* backup snapshots found in $BACKUPS_DIR." >&2
    exit 1
  fi
  rm -rf "$TARGET_DIR"
  mkdir -p "$(dirname "$TARGET_DIR")"
  cp -R "$LATEST_BACKUP" "$TARGET_DIR"
  info "Restored backup $(basename "$LATEST_BACKUP") -> $TARGET_DIR"
  info "Restart Antigravity or refresh MCP Servers to reload the restored version."
  exit 0
fi

if [[ -d "$TARGET_DIR" ]]; then
  rm -rf "$TARGET_DIR"
  info "Removed plugin directory: $TARGET_DIR"
else
  info "Plugin directory not present: $TARGET_DIR"
fi

if [[ "$PURGE" -eq 1 ]]; then
  if [[ -d "$DATA_DIR" ]]; then
    rm -rf "$DATA_DIR"
    info "Purged plugin data directory: $DATA_DIR"
  else
    info "Plugin data directory not present: $DATA_DIR"
  fi
else
  info "Preserved plugin data & backups in $DATA_DIR (pass --purge to delete them)."
fi
