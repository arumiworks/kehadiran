---
name: sync-docs
description: >-
  Automatically audit and update every repository document affected by completed
  branch or pull request work. Run this workflow at the end of every coding or
  visual PR before final `pnpm verify` and push, or immediately after a PR
  merges when asked to sync follow-up documentation.
---

# Post-PR documentation sync workflow

Run this workflow automatically whenever implementation, test, visual, or tooling work in a pull request is finished. Updating related docs in the same pull request prevents stale references and avoids follow-up cleanup pull requests.

## When to run

1. **Before opening or updating a PR (default, preferred):** right after code/test/visual edits pass local checks, before the final `pnpm verify` and `git push`. Keep documentation updates in the same PR.
2. **After a PR is merged:** when the owner reports a PR was merged and asks to update related docs, pull `main`, inspect the merged commit, and open a clean docs-only PR from a new branch.

## Steps

### 1. Identify every affected document

Run the repository helper command:

- **Pre-push (current branch vs `origin/main` + working tree):**
  ```sh
  pnpm docs:check
  ```
- **Post-merge (inspect the latest merged commit on `main`):**
  ```sh
  pnpm docs:check -- --last-merge
  ```
- **Specific commit range:**
  ```sh
  pnpm docs:check -- --range <base>..<head>
  ```

### 2. Review and update every flagged document

Open each `[review]` file reported by `pnpm docs:check` and update only what actually changed:

- **Always check on every task PR:**
  - `docs/agent/TASKS.md`: update the task row status (`In progress`, `Done`, etc.), owner, and acceptance notes; update footer summaries if a task closes.
  - `docs/agent/PROGRESS.md`: record exact verification commands, test counts, and browser checks that actually ran; add a short summary to `## History` when a task finishes.
  - `docs/agent/CONTEXT.md`: update the completed task range, active caveats, decision references, and handoff facts the next session needs.
- **Conditional documents (when triggered by `pnpm docs:check`):**
  - `DESIGN.md`: sync the component/test table, `src/web/styles.css` and `components.json` tokens, and UI/copy rules when staff screens, shadcn/studio primitives, or screen tests change.
  - `docs/absensi/rancangan.md`: sync architecture, routes, roles, rules, or data model when Worker/shared code or a planned stage ships.
  - `docs/absensi/plans/README.md`: mark a planned stage done once shipped and move its rules into `docs/absensi/rancangan.md`.
  - `PRODUCT.md`: keep shipped capabilities, constraints, and decision ranges (`D-01` through latest) aligned.
  - `README.md`: keep `Main commands` and `Documents` links aligned with `package.json`, skills, and workflows.
  - `AGENTS.md`, `docs/agent/README.md`, `docs/agent/START-PROMPTS.md`: keep agent read order, commands, skills, and prompt text free of stale caveats.
  - `docs/deployment.md`: keep CI/deploy steps aligned with `.github/workflows/` and deploy scripts.
  - `visuals/INDEX.md`: regenerate with `pnpm visuals:index` and validate with `pnpm visuals` when anything in `visuals/` or `public/illustrations/` changes.

### 3. Check for stale mentions

Before finishing, grep the docs for any task ID or PR reference touched by the work to make sure no file still says "in progress", "not yet built", or points to an outdated PR number.

### 4. Format, verify, and ship

1. Run `pnpm lint:fix` if Markdown tables were edited, then run `pnpm verify`.
2. Re-run `pnpm docs:check` to confirm every needed document has been reviewed or updated.
3. Commit the documentation updates into the **same branch/PR** (pre-push mode), or push a fresh `docs/...` branch and open a PR (post-merge mode). Wait for the GitHub Actions **Test** check to pass. Never auto-merge.

## Guardrails

- Write all repository documents, commits, and PR descriptions in **English** (D-57). Keep staff-facing UI copy in Indonesian.
- Record **only** checks and evidence that were actually executed. Never invent test results or browser checks.
- Do not touch or restore live school data, production Firebase, or production R2 (D-65, D-72).
- Do not create videos unless the owner explicitly asks for one (D-54).
