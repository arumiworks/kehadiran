# Attendance app agent guide

Start a session with a short interview when a request is ambiguous. Record new owner-facing decisions in [Decisions](docs/agent/DECISIONS.md) and the matching file under `docs/agent/decisions/`. Multi-agent coordination lives in [Agent workflow](docs/agent/README.md); session prompts live in [Start prompts](docs/agent/START-PROMPTS.md).

## Read in this order

1. [Session context](docs/agent/CONTEXT.md) (**mandatory**).
2. [Decisions](docs/agent/DECISIONS.md), [Task list](docs/agent/TASKS.md) (open tasks), and the touched topic in [Live specification](docs/spec/README.md).
3. Matching skill in `.agents/skills/`: `ship-slice` (coding PR), `review-pr` (different session), `verify-production` (post-merge), `sync-docs` (doc sync), `bahasa-indonesia-plain` (staff copy), `deslop-ui` (screen cleaning; keep `deslopify-ui` installed per D-68), `impeccable` (UI), `request-visual` / `install-visual` (pictures), `write-changelog` / `og-image` (releases/share cards). Read [`DESIGN.md`](DESIGN.md) before staff screen changes (`DESIGN.md` + `deslop-ui` win over Impeccable, D-87). Read [`visuals/MASTER.md`](visuals/MASTER.md) before pictures (visual-only agents start at [`visuals/AGENTS.md`](visuals/AGENTS.md), D-71).

## Rules

- **Language and data:** Write repo docs, commits, PR text, and prompts in English (D-57). Keep staff-facing UI copy in plain Indonesian addressing staff as "Anda" (D-41, D-68). Use fictional data in logs, screenshots, and tests.
- **Protected product behavior and brand:** Do not change attendance rules, roles, QR cards, PDF/flyer output, Firebase setup, or `public/brand/` unless written in an active plan in [feature plans](docs/plans/README.md).
- **Design and media boundaries:** Keep `deslopify-ui` installed; `deslop-ui` is required (D-68). Do not reintroduce Carbon (D-87), copy Pusat IFP/clay/3D, or create unrequested videos (D-54). Never replace the emblem, QR code, student photo, or draw invented charts with image models.
- **Live-data safety:** Owner restores live school data and deletes unused GitHub secrets themselves (D-65, D-72, D-128). Never use production Firebase, R2, or live snapshots in dev/tests. Never call real Fonnte or send WhatsApp messages (D-126). Never commit secrets.
- **Documentation sync:** Before final `pnpm verify` and push, run the 3-step `sync-docs` skill: update the changed `docs/spec/` topic, update `TASKS.md` and one `PROGRESS.md` line, and run `pnpm docs:lint`. Move older records to archives instead of deleting.
- **Evidence honesty:** Report only commands, tests, and checks that actually ran. Never invent results.

## Commands

| Command | Use |
| --- | --- |
| `bash scripts/agent-setup.sh` | Install Node 26+ and pnpm in environments without Node 26. |
| `pnpm install` | Install dependencies (Node 26+, pnpm from `package.json`). |
| `pnpm docs:lint` | Enforce doc size limits, links/anchors, decisions, phrases, task statuses. |
| `pnpm docs:check` | Advisory list of docs affected by branch or post-merge changes. |
| `pnpm verify:static` | Lint, docs:lint, typecheck, tests, and visuals check (no build). |
| `pnpm verify` | Everything CI's Test check runs. Run before pushing. |
| `pnpm calendar:pull` | Refresh `src/shared/calendar/kalender.json`. |
| `pnpm visuals` / `visuals:index` | Validate visual tasks / rewrite `visuals/INDEX.md`. |
| `pnpm visuals:prompt <id>` | Print one complete visual prompt. |

## Pull requests

Branch from `main` (or the preceding stacked branch). Keep one subject per PR and keep each PR near **800 changed code lines** (tests excluded). Run `sync-docs` (`pnpm docs:lint`) before final `pnpm verify`, and wait for the Test check to pass. No PR preview (D-72). Every push to `main` [deploys automatically](docs/deployment.md) (D-124). Never auto-merge PRs. Do not check, propose, or ask about `main` ruleset or repo visibility (D-125).
