# Attendance app task list

Only open, in-progress, or blocked tasks live here. Completed tasks (ABS-01 through ABS-33 and AUD-01 through AUD-04) are archived in [Completed tasks](archive/TASKS-done.md).

| ID     | Work                                                                              | Status | Owner and acceptance                                                                                                                                                                          |
| ------ | --------------------------------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AUD-05 | Prune 13 unused skills from `.agents/skills/` (keep `deslopify-ui` per D-68)      | Ready  | Stacked PR 5. Remove approved unused skills and update repo docs with zero stale references.                                                                                                  |
| AUD-06 | Add Claude Code support (`CLAUDE.md`, `.claude/`, `scripts/agent-setup.sh`)       | Ready  | Stacked PR 6. Mirror Codex hooks, symlink `.claude/skills`, extract idempotent setup script.                                                                                                  |
| AUD-07 | Route-level code splitting for non-hot pages and CI bundle size summary           | Ready  | Stacked PR 7. Keep Login/Home/Scan eager, lazy-load other routes with shadcn `Skeleton`, report dist gzip sizes in `test.yml`.                                                                |
| AUD-08 | Alias deduplication, shadcn/studio token discipline rule, and secret-mapping docs | Ready  | Stacked PR 8. Remove unused `@web`, centralize aliases in `config/aliases.ts`, remove missing `tests/` glob, add token rule in `DESIGN.md`, document secret mappings in `docs/deployment.md`. |

Use the statuses Waiting, Ready, In progress, Blocked, or Done. When starting, write the ID, owner, intended result, and how to verify it. Move completed tasks to [Completed tasks](archive/TASKS-done.md) after recording verification evidence in [Progress](PROGRESS.md).

ABS-15 and ABS-16 stay closed; the owner restores live school data themselves. The physical phone offline-morning check for ABS-28 remains optional at school.
