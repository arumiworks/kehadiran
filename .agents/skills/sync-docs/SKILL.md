---
name: sync-docs
description: >-
  Automatically audit and update every repository document affected by completed
  branch or pull request work. Run this workflow at the end of every coding or
  visual PR before final `pnpm verify` and push, or immediately after a PR
  merges when asked to sync follow-up documentation.
---

# Post-PR documentation sync workflow

Run this workflow automatically whenever implementation, test, visual, or tooling work in a pull request is finished. Follow all repository rules in [`AGENTS.md`](../../../AGENTS.md).

## When to run

1. **Before opening or updating a PR (default, preferred):** right after code/test/visual edits pass local checks, before the final `pnpm verify` and `git push`. Keep doc updates in the same PR.
2. **After a PR is merged:** pull `main`, run `pnpm docs:check -- --last-merge`, and open a clean docs-only PR from a new branch if anything remains out of sync.

## Steps

### 1. Identify affected documents

- Pre-push (current branch vs `origin/main` + working tree): `pnpm docs:check`
- Post-merge (latest merge on `main`): `pnpm docs:check -- --last-merge`
- Specific commit range (useful on stacked PRs): `pnpm docs:check -- --range <base>..<head>`

### 2. Review and update every flagged document

Open each `[review]` file reported by `pnpm docs:check` and update only what changed:

- **Always check on every task PR** (archives under `docs/agent/archive/` and `docs/agent/decisions/` are never `always` docs):
  - `docs/agent/TASKS.md`: keep only open/in-progress/blocked tasks; move completed tasks to `docs/agent/archive/TASKS-done.md`.
  - `docs/agent/PROGRESS.md`: record exact verification commands and results; keep current state and the 10 most recent history entries (move older entries to `docs/agent/archive/PROGRESS-history.md`).
  - `docs/agent/CONTEXT.md`: keep under 8 KB with current decision range, shipped state, and handoff facts.
- **Conditional documents (when flagged by `pnpm docs:check`):**
  - `docs/agent/DECISIONS.md` + `docs/agent/decisions/D-xx-D-yy.md`: add one index line in `DECISIONS.md` and full verbatim text in the matching range file when new owner decisions are recorded.
  - `DESIGN.md`, `docs/absensi/rancangan.md`, `docs/absensi/plans/README.md`, `PRODUCT.md`, `README.md`, `AGENTS.md`, `docs/agent/README.md`, `docs/agent/START-PROMPTS.md`, `docs/deployment.md`, and `visuals/INDEX.md` (`pnpm visuals:index` + `pnpm visuals`).

### 3. Check for stale mentions, format, and verify

1. Grep docs for touched task IDs or PR references to clear stale "in progress" or outdated PR notes.
2. Run `pnpm lint:fix` if Markdown tables changed, then run `pnpm verify`.
3. Re-run `pnpm docs:check` and commit doc updates into the same branch. Follow the PR and safety rules in [`AGENTS.md`](../../../AGENTS.md).
