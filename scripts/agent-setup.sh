#!/usr/bin/env bash
set -euo pipefail

# 1. Ensure Node.js meets the major version pinned in .nvmrc (default 26).
NODE_SPEC="$(tr -d '[:space:]' < .nvmrc 2>/dev/null || echo 26)"

if ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= Number(process.argv[1]) ? 0 : 1)' "$NODE_SPEC" 2>/dev/null; then
  NVM_DIR="${NVM_DIR:-/opt/nvm}"
  if [ ! -s "$NVM_DIR/nvm.sh" ]; then
    NVM_DIR="$HOME/.nvm"
  fi

  # nvm.sh is not strict-mode safe, so disable -e/-u briefly around its calls.
  set +eu
  # shellcheck source=/dev/null
  . "$NVM_DIR/nvm.sh"
  nvm install "$NODE_SPEC"
  NVM_STATUS=$?
  NODE_PATH="$(nvm which "$NODE_SPEC")"
  set -eu

  [ "$NVM_STATUS" -eq 0 ]
  NODE_BIN="$(dirname "$NODE_PATH")"

  # Keep ~/.bashrc PATH updates idempotent for non-interactive shells.
  sed -i '/case \$- in/,/esac/d' "$HOME/.bashrc" 2>/dev/null || true
  EXPORT_LINE="export PATH=\"$NODE_BIN:\$PATH\""
  grep -qxF "$EXPORT_LINE" "$HOME/.bashrc" 2>/dev/null || echo "$EXPORT_LINE" >> "$HOME/.bashrc"
  export PATH="$NODE_BIN:$PATH"
fi

# 2. Ensure pnpm matches package.json's packageManager version.
PNPM_SPEC="$(node -p 'JSON.parse(require("node:fs").readFileSync("package.json", "utf8")).packageManager || "pnpm@12.31.0"')"
PNPM_VER="${PNPM_SPEC#pnpm@}"

if [ "$(pnpm -v 2>/dev/null || true)" != "$PNPM_VER" ]; then
  npm install -g "$PNPM_SPEC"
fi

# 3. Install frozen workspace dependencies.
pnpm install --frozen-lockfile
