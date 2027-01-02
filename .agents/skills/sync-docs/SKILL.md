---
name: sync-docs
description: >-
  Sync affected repository documentation at the end of a branch or PR before
  running final checks and pushing.
---

# Documentation sync (3 steps)

Follow all rules in [`AGENTS.md`](../../../AGENTS.md).

1. **Update the spec topic you changed:** Run `pnpm docs:check` (advisory) to see which `docs/spec/*.md` files match your diff, update only what actually changed in live behavior, and update `docs/agent/DECISIONS.md` plus `docs/agent/decisions/` if new owner decisions were made. If `DESIGN.md` changed, keep `.impeccable/design.json` and `visuals/MASTER.md` aligned.
2. **Update `TASKS.md` and one `PROGRESS.md` line:** Update task status in `docs/agent/TASKS.md` (only `Ready`, `In progress`, `Waiting for owner`, or `Blocked`; move done items to `docs/agent/archive/TASKS-done.md`), and add one `- YYYY-MM-DD | ID | result` line to `docs/agent/PROGRESS.md` (moving the 11th line to `docs/agent/archive/PROGRESS-history.md`).
3. **Run `pnpm docs:lint`:** Fix any byte-limit, link, anchor, decision-index, forbidden-phrase, or task-status error before running `pnpm verify` and pushing.
