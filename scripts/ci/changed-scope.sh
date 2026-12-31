#!/usr/bin/env bash
set -euo pipefail

is_doc_only() {
  case "$1" in
    visuals/*|public/*|src/*|changelog/*|scripts/*|.github/*|.agents/*|.claude/*|.codex/*)
      return 1
      ;;
    docs/*|*.md)
      return 0
      ;;
    *)
      return 1
      ;;
  esac
}

classify_paths() {
  local changed_files="$1"
  if [ -z "$changed_files" ]; then
    echo "code=true"
    return 0
  fi

  local code="false"
  while IFS= read -r file; do
    [ -z "$file" ] && continue
    if ! is_doc_only "$file"; then
      code="true"
      break
    fi
  done <<< "$changed_files"

  echo "code=${code}"
}

if [ "${1:-}" = "--stdin" ]; then
  INPUT="$(cat || true)"
  classify_paths "$INPUT"
  exit 0
fi

BASE_REF="${BASE_REF:-}"
BASE_SHA="${BASE_SHA:-}"
BASE_TARGET="$BASE_SHA"
if [ -n "$BASE_REF" ] && git rev-parse --verify "origin/${BASE_REF}" >/dev/null 2>&1; then
  BASE_TARGET="origin/${BASE_REF}"
fi

if [ -z "$BASE_TARGET" ]; then
  CHANGED_FILES=""
else
  CHANGED_FILES="$(git diff --name-only "${BASE_TARGET}...HEAD")"
fi

RESULT="$(classify_paths "$CHANGED_FILES")"
if [ -z "$CHANGED_FILES" ]; then
  echo "No changed files detected; defaulting to ${RESULT}."
else
  echo "Changed files classification: ${RESULT}"
fi

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  echo "$RESULT" >> "$GITHUB_OUTPUT"
else
  echo "$RESULT"
fi
