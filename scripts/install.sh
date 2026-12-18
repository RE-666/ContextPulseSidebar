#!/usr/bin/env bash
set -euo pipefail

VERSION="${CONTEXT_PULSE_VERSION:-latest}"
TARGET_DIR="${CONTEXT_PULSE_TARGET_DIR:-$HOME/.gemini/config/plugins/context-pulse}"
DATA_DIR="${CONTEXT_PULSE_DATA_DIR:-$HOME/.gemini/config/plugin_data/context-pulse}"
REPO="${CONTEXT_PULSE_REPO:-RE-666/ContextPulseSidebar}"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --version)
      VERSION="$2"
      shift 2
      ;;
    --target-dir)
      TARGET_DIR="$2"
      shift 2
      ;;
    --data-dir)
      DATA_DIR="$2"
      shift 2
      ;;
    --repo)
      REPO="$2"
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

if ! command -v node >/dev/null 2>&1; then
  echo "[context-pulse] Node.js >= 20 is required, but 'node' was not found in PATH." >&2
  exit 1
fi

NODE_VER="$(node -v)"
NODE_MAJOR="$(printf '%s' "$NODE_VER" | sed -E 's/^v?([0-9]+)\..*/\1/')"
if [[ -z "$NODE_MAJOR" || "$NODE_MAJOR" -lt 20 ]]; then
  echo "[context-pulse] Node.js >= 20 is required, found $NODE_VER." >&2
  exit 1
fi
info "Detected Node.js $NODE_VER"

TEMP_DIR=""
cleanup() {
  if [[ -n "$TEMP_DIR" && -d "$TEMP_DIR" ]]; then
    rm -rf "$TEMP_DIR"
  fi
}
trap cleanup EXIT

SCRIPT_PATH="${BASH_SOURCE[0]:-}"
SCRIPT_DIR=""
if [[ -n "$SCRIPT_PATH" && -f "$SCRIPT_PATH" ]]; then
  SCRIPT_DIR="$(cd "$(dirname "$SCRIPT_PATH")" && pwd)"
fi

SOURCE_PLUGIN_DIR=""

if [[ -n "$SCRIPT_DIR" && -f "$SCRIPT_DIR/context-pulse/plugin.json" && -f "$SCRIPT_DIR/context-pulse/dist/server.mjs" ]]; then
  info "Installing from offline release package: $SCRIPT_DIR/context-pulse"
  SOURCE_PLUGIN_DIR="$SCRIPT_DIR/context-pulse"
elif [[ -n "$SCRIPT_DIR" && -f "$SCRIPT_DIR/../dist/server.mjs" && -f "$SCRIPT_DIR/../plugin-template/plugin.json" ]]; then
  REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
  info "Installing from local source build: $REPO_ROOT"
  TEMP_DIR="$(mktemp -d)"
  STAGED="$TEMP_DIR/context-pulse"
  cp -R "$REPO_ROOT/plugin-template" "$STAGED"
  mkdir -p "$STAGED/dist"
  cp -R "$REPO_ROOT/dist/." "$STAGED/dist/"
  if [[ -f "$REPO_ROOT/LICENSE" ]]; then
    cp "$REPO_ROOT/LICENSE" "$STAGED/LICENSE"
  fi
  SOURCE_PLUGIN_DIR="$STAGED"
else
  if ! command -v curl >/dev/null 2>&1; then
    echo "[context-pulse] 'curl' is required for online installation." >&2
    exit 1
  fi

  if [[ "$VERSION" == "latest" || -z "$VERSION" ]]; then
    API_URL="https://api.github.com/repos/${REPO}/releases/latest"
  else
    NORM_TAG="$VERSION"
    if [[ "$NORM_TAG" != v* ]]; then
      NORM_TAG="v${NORM_TAG}"
    fi
    API_URL="https://api.github.com/repos/${REPO}/releases/tags/${NORM_TAG}"
  fi

  info "Querying GitHub Release: $API_URL"
  TEMP_DIR="$(mktemp -d)"
  RELEASE_JSON="$TEMP_DIR/release.json"
  curl -fsSL -H "User-Agent: ContextPulseSidebar-Installer" "$API_URL" -o "$RELEASE_JSON"

  ASSET_INFO="$(node -e '
    const fs = require("node:fs");
    const rel = JSON.parse(fs.readFileSync(process.argv[1], "utf-8"));
    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    const zip = assets.find((a) => /^context-pulse-.*\.zip$/.test(a.name)) || assets.find((a) => /\.zip$/.test(a.name));
    if (!zip) { process.exit(2); }
    const sums = assets.find((a) => a.name === "SHA256SUMS.txt");
    console.log([rel.tag_name || "", zip.name, zip.browser_download_url, sums ? sums.browser_download_url : ""].join("\t"));
  ' "$RELEASE_JSON")"

  IFS=$'\t' read -r TAG_NAME ZIP_NAME ZIP_URL SUMS_URL <<< "$ASSET_INFO"
  ZIP_PATH="$TEMP_DIR/$ZIP_NAME"
  info "Downloading $ZIP_NAME ($TAG_NAME)..."
  curl -fsSL -H "User-Agent: ContextPulseSidebar-Installer" "$ZIP_URL" -o "$ZIP_PATH"

  if [[ -n "$SUMS_URL" ]]; then
    SUMS_PATH="$TEMP_DIR/SHA256SUMS.txt"
    curl -fsSL -H "User-Agent: ContextPulseSidebar-Installer" "$SUMS_URL" -o "$SUMS_PATH"
    node -e '
      const fs = require("node:fs");
      const crypto = require("node:crypto");
      const sums = fs.readFileSync(process.argv[1], "utf-8").split(/\r?\n/);
      const name = process.argv[2];
      const zipPath = process.argv[3];
      const line = sums.find((l) => l.includes(name));
      if (!line) process.exit(0);
      const m = line.match(/^([0-9a-fA-F]{64})\s+/);
      if (!m) process.exit(0);
      const expected = m[1].toLowerCase();
      const actual = crypto.createHash("sha256").update(fs.readFileSync(zipPath)).digest("hex").toLowerCase();
      if (expected !== actual) {
        console.error(`[context-pulse] SHA256 mismatch! Expected ${expected}, got ${actual}`);
        process.exit(1);
      }
      console.log(`[context-pulse] Verified SHA256 checksum (${actual})`);
    ' "$SUMS_PATH" "$ZIP_NAME" "$ZIP_PATH"
  fi

  EXTRACT_DIR="$TEMP_DIR/extracted"
  mkdir -p "$EXTRACT_DIR"
  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$ZIP_PATH" -d "$EXTRACT_DIR"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -m zipfile -e "$ZIP_PATH" "$EXTRACT_DIR"
  else
    echo "[context-pulse] Neither 'unzip' nor 'python3' was found to extract $ZIP_NAME." >&2
    exit 1
  fi

  if [[ ! -f "$EXTRACT_DIR/context-pulse/plugin.json" ]]; then
    echo "[context-pulse] Extracted archive does not contain context-pulse/plugin.json." >&2
    exit 1
  fi
  SOURCE_PLUGIN_DIR="$EXTRACT_DIR/context-pulse"
fi

HAD_EXISTING=0
if [[ -f "$TARGET_DIR/dist/server.mjs" ]]; then
  HAD_EXISTING=1
  BACKUPS_DIR="$DATA_DIR/backups"
  mkdir -p "$BACKUPS_DIR"
  STAMP="$(date -u +"%Y-%m-%dT%H-%M-%SZ")-$$"
  BACKUP_PATH="$BACKUPS_DIR/plugin-$STAMP"
  cp -R "$TARGET_DIR" "$BACKUP_PATH"
  info "Backed up previous installation to $BACKUP_PATH"

  # Keep latest 3 backups (Bash 3.2+ compatible)
  idx=0
  while IFS= read -r old_backup; do
    [[ -z "$old_backup" ]] && continue
    idx=$((idx + 1))
    if [[ "$idx" -gt 3 ]]; then
      rm -rf "$old_backup"
    fi
  done < <(ls -1dt "$BACKUPS_DIR"/plugin-* 2>/dev/null || true)
fi

rm -rf "$TARGET_DIR"
mkdir -p "$(dirname "$TARGET_DIR")"
cp -R "$SOURCE_PLUGIN_DIR" "$TARGET_DIR"

INSTALLED_VER="$(node -e '
  const fs = require("node:fs");
  try {
    const m = JSON.parse(fs.readFileSync(process.argv[1], "utf-8"));
    console.log(m.version || "unknown");
  } catch { console.log("unknown"); }
' "$TARGET_DIR/plugin.json")"

echo ""
info "Installed Context Pulse v${INSTALLED_VER} -> $TARGET_DIR"
if [[ "$HAD_EXISTING" -eq 1 ]]; then
  info "Upgraded existing installation. Restart Antigravity or refresh MCP Servers if the old process is still running."
else
  info "Ready to use! Open a new conversation (auto-opens via rules/AGENTS.md), or open from '+' menu / left sidebar -> Context Pulse."
fi
