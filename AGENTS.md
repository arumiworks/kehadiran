# Attendance app agent guide

Start a session with a short interview when a request is ambiguous. Read [session context](docs/agent/CONTEXT.md) and continue any open questions. Record the user's answers in [decisions](docs/agent/DECISIONS.md).

Follow the [agent workflow](docs/agent/README.md) to start work, coordinate subagents, record progress, and hand off context. Use the [attendance design](docs/absensi/rancangan.md) as the feature reference. Remaining work is in the [task list](docs/agent/TASKS.md). Ready-made session prompts are in [start prompts](docs/agent/START-PROMPTS.md).

## Read in this order

1. [Session context](docs/agent/CONTEXT.md): what the owner wants and has decided.
2. [Decisions](docs/agent/DECISIONS.md), [progress](docs/agent/PROGRESS.md), and the [task list](docs/agent/TASKS.md): what is agreed, what is done, and what is next.
3. The [attendance design](docs/absensi/rancangan.md) for feature rules.
4. The skill for the job in `.agents/skills/`. Staff copy uses `bahasa-indonesia-plain`. Screen cleaning uses `deslop-ui`. Interface work also uses Impeccable. Visual requests use `request-visual` and `install-visual`. Post-PR documentation sync uses `sync-docs`.
5. Before any change to a staff screen: [`DESIGN.md`](DESIGN.md). shadcn/studio `DESIGN.md` and `deslop-ui` win when Impeccable conflicts (D-87, replacing Carbon from D-67).
6. Before any picture: [`visuals/MASTER.md`](visuals/MASTER.md). Agents that only make visuals start at [`visuals/AGENTS.md`](visuals/AGENTS.md) (D-71).

## Rules

Write repository documents, pull request titles and bodies, and agent prompts in English. Keep staff-facing interface copy in Indonesian. Address staff as "Anda". Use fictional student data in development logs, screenshots, and tests.

Keep attendance rules, roles, QR cards, PDF and flyer output, Firebase, and official logos in `public/brand/`. The only exceptions are the changes written in the [feature plans](docs/absensi/plans/README.md), and only when the user starts that stage. Do not copy Pusat IFP content, the clay cast, 3D, or video. Do not create videos as part of a task unless the user explicitly asks for one (D-54).

The user restores live school data themselves. An agent must not run restore against live school data. Never use production Firebase, production R2, or a live snapshot for development or tests (D-65, D-72).

Whenever work in a branch or pull request finishes, automatically run the `sync-docs` workflow (`.agents/skills/sync-docs/SKILL.md` and `pnpm docs:check`) to update every affected document (including `docs/agent/PROGRESS.md`, `docs/agent/CONTEXT.md`, `docs/agent/TASKS.md`, and any impacted design, product, plan, or workflow docs) in the same pull request before the final `pnpm verify` and push. If a pull request was already merged, run `pnpm docs:check -- --last-merge` on a fresh branch to sync any remaining docs.

## Commands

| Command                    | Use                                                                     |
| -------------------------- | ----------------------------------------------------------------------- |
| `pnpm install`             | Install. Node 26 or newer, pnpm from `package.json`.                    |
| `pnpm verify`              | Everything the Test check runs. Run it before you push.                 |
| `pnpm docs:check`          | List repository documents affected by branch or post-merge changes.     |
| `pnpm calendar:pull`       | Refresh `src/shared/calendar/kalender.json` from `arumiworks/kalender`. |
| `pnpm visuals`             | Check visual tasks and deliveries.                                      |
| `pnpm visuals:index`       | Rewrite `visuals/INDEX.md` after a change in `visuals/`.                |
| `pnpm visuals:prompt <id>` | Print one complete visual prompt.                                       |

## Pull requests

Branch from `main`, keep one subject per pull request, run `sync-docs` (`pnpm docs:check`) before the final `pnpm verify`, and wait for the Test check. There is no pull-request preview (D-72). A merge to `main` [deploys by itself](docs/deployment.md). Do not auto-merge pull requests.
