# Attendance app agent guide

Start a session with a short interview when a request is ambiguous. Record new owner-facing decisions in [Decisions](docs/agent/DECISIONS.md) (index) and the matching file under `docs/agent/decisions/`. Subagent coordination steps live in [Agent workflow](docs/agent/README.md); ready-made session prompts live in [Start prompts](docs/agent/START-PROMPTS.md).

## Read in this order

1. [Session context](docs/agent/CONTEXT.md) (**mandatory**).
2. [Decisions](docs/agent/DECISIONS.md) index, [Task list](docs/agent/TASKS.md) (open tasks), and [Attendance design](docs/absensi/rancangan.md) **only for the sections the task touches**.
3. The skill for the job in `.agents/skills/` (staff copy: `bahasa-indonesia-plain`; screen cleaning: `deslop-ui`, with `deslopify-ui` kept installed per D-68; interface work: `impeccable`; visuals: `request-visual` / `install-visual`; releases and share cards: `write-changelog` / `og-image`; post-PR doc sync: `sync-docs`). Read [`DESIGN.md`](DESIGN.md) before any staff screen change (`DESIGN.md` and `deslop-ui` win when Impeccable conflicts, D-87). Read [`visuals/MASTER.md`](visuals/MASTER.md) before any picture (visual-only agents start at [`visuals/AGENTS.md`](visuals/AGENTS.md), D-71).

## Rules

- **Language and data:** Write repository documents, commit messages, pull request titles/bodies, and agent prompts in English (D-57). Keep staff-facing interface copy in plain Indonesian following `bahasa-indonesia-plain`, addressing staff as "Anda" (D-41, D-68). Use fictional student and staff data in development logs, screenshots, and tests.
- **Protected product behavior and brand:** Do not change attendance rules, roles, QR cards, PDF and flyer output, or Firebase setup, and do not change the official logos in `public/brand/`. The only exceptions are changes written in [feature plans](docs/absensi/plans/README.md) when the owner starts that stage.
- **Design and media boundaries:** Keep `deslopify-ui` installed; `deslop-ui` is the required screen-cleaning skill (D-68). Do not reintroduce Carbon Design (D-87). Do not copy Pusat IFP content, the clay cast, 3D, or video. Do not create videos as part of a task unless the owner explicitly asks for one (D-54). Image models must never replace the emblem, a QR code, a student photo, or draw invented charts.
- **Live data safety:** The owner restores live school data themselves. An agent must never run restore against live school data, and must never use production Firebase, production R2, or a live snapshot for development or tests (D-65, D-72). Never commit secrets.
- **Documentation sync:** Whenever work in a branch finishes, automatically run the `sync-docs` skill (`.agents/skills/sync-docs/SKILL.md` and `pnpm docs:check`) to update every affected document (`docs/agent/PROGRESS.md`, `docs/agent/CONTEXT.md`, `docs/agent/TASKS.md`, and any impacted design, product, plan, or workflow docs) in the same pull request before the final `pnpm verify` and push. If a pull request was already merged, run `pnpm docs:check -- --last-merge` on a fresh branch to sync any remaining docs. Move completed/older content to archives rather than deleting it.
- **Evidence honesty:** Record only commands, tests, and checks that actually ran. Never invent results.

## Commands

| Command                    | Use                                                                     |
| -------------------------- | ----------------------------------------------------------------------- |
| `pnpm install`             | Install. Node 26 or newer, pnpm from `package.json`.                    |
| `pnpm verify:static`       | Lint, typecheck, test, and visuals check (without build).               |
| `pnpm verify`              | Everything the Test check runs. Run it before you push.                 |
| `pnpm docs:check`          | List repository documents affected by branch or post-merge changes.     |
| `pnpm calendar:pull`       | Refresh `src/shared/calendar/kalender.json` from `arumiworks/kalender`. |
| `pnpm visuals`             | Check visual tasks and deliveries.                                      |
| `pnpm visuals:index`       | Rewrite `visuals/INDEX.md` after a change in `visuals/`.                |
| `pnpm visuals:prompt <id>` | Print one complete visual prompt.                                       |

## Pull requests

Branch from `main` (or the preceding stacked PR branch when stacking), keep one subject per pull request, run `sync-docs` (`pnpm docs:check`) before the final `pnpm verify`, and wait for the Test check to pass. There is no pull-request preview (D-72). A merge to `main` [deploys by itself](docs/deployment.md). Do not auto-merge pull requests.
