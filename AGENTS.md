# Attendance app agent guide

Start a session with a short interview when a request is ambiguous. Read [session context](docs/agent/CONTEXT.md) and continue any open questions. Record the user's answers in [decisions](docs/agent/DECISIONS.md).

Follow the [agent workflow](docs/agent/README.md) to start work, coordinate subagents, record progress, and hand off context. Use the [attendance design](docs/absensi/rancangan.md) as the feature reference. Remaining work is in the [task list](docs/agent/TASKS.md). Ready-made session prompts are in [start prompts](docs/agent/START-PROMPTS.md).

## Read in this order

1. [Session context](docs/agent/CONTEXT.md): what the owner wants and has decided.
2. [Decisions](docs/agent/DECISIONS.md), [progress](docs/agent/PROGRESS.md), and the [task list](docs/agent/TASKS.md): what is agreed, what is done, and what is next.
3. The [attendance design](docs/absensi/rancangan.md) for feature rules.
4. The skill for the job in `.agents/skills/`. Staff copy uses `bahasa-indonesia-plain`. Screen cleaning uses `deslop-ui`. Interface work also uses Impeccable. Visual requests use `request-visual` and `install-visual` once those skills are in the repository.
5. Before any change to a staff screen: [`DESIGN.md`](DESIGN.md). Carbon `DESIGN.md` wins when Impeccable conflicts (D-67).
6. Before any picture: [`visuals/MASTER.md`](visuals/MASTER.md). Agents that only make visuals start at [`visuals/AGENTS.md`](visuals/AGENTS.md) (D-71).

## Rules

Write repository documents, pull request titles and bodies, and agent prompts in English. Keep staff-facing interface copy in Indonesian. Address staff as "Anda". Use fictional student data in development logs, screenshots, and tests.

Keep attendance rules, roles, QR cards, PDF and flyer output, Firebase, and official logos in `public/brand/`. Do not copy Pusat IFP content, the clay cast, 3D, or video. Do not create videos as part of a task unless the user explicitly asks for one (D-54).

The user restores live school data themselves. An agent must not run restore against live school data. Preview uses fictional data only and never falls back to production Firebase, production R2, or a live snapshot (D-65, D-70).

When you learn something the next agent needs, add it to [progress](docs/agent/PROGRESS.md) or [context](docs/agent/CONTEXT.md) in the same pull request.

## Commands

| Command                    | Use                                                                                                                                                 |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm install`             | Install. Node 26 or newer, pnpm from `package.json`.                                                                                                |
| `pnpm verify`              | Everything the Test check runs. Run it before you push. Until that script exists, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. |
| `pnpm visuals`             | Check visual tasks and deliveries, once the visuals pipeline is in the repository.                                                                  |
| `pnpm visuals:index`       | Rewrite `visuals/INDEX.md` after a change in `visuals/`.                                                                                            |
| `pnpm visuals:prompt <id>` | Print one complete visual prompt.                                                                                                                   |

## Pull requests

Branch from `main`, keep one subject per pull request, and wait for the Test check. The Preview check puts the change on a real address, printed as a notice in the run. Look at the change there on a wide and a narrow screen. A merge to `main` deploys by itself. Do not auto-merge pull requests.
