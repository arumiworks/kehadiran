# Start prompts

Copy one block into a new agent session. All repository rules live in [`AGENTS.md`](../../AGENTS.md).

## Coding agent: attendance features and screens

```text
Work in the GitHub repo for PRIMA Absensi (arumiworks/kehadiran), the student arrival app for SMP Negeri 1 Dawe Kudus.

1. Read AGENTS.md and follow its "Read in this order" list and Rules.
2. Check open pull requests so you do not duplicate work.
3. Pick the first open task in docs/agent/TASKS.md that you can finish without a school printer, a physical camera, or live school data. Say which task you chose and why.
4. Follow the matching skill in .agents/skills/ and the rules in AGENTS.md (including DESIGN.md before staff screen changes and visuals/MASTER.md before pictures).
5. Keep protected behavior, brand assets, and live-data safety rules from AGENTS.md intact.
6. Run pnpm verify and fix everything it reports.
7. Run pnpm docs:check and the sync-docs skill to update all affected docs in the same branch, then open one pull request with one subject. Wait until the Test check is green. Leave the merge to the owner; do not auto-merge.

When you finish, report in English: what changed, checks that ran, what you could not check, and the pull request link.
```

## Visual agent: illustrations

```text
Work in the GitHub repo for PRIMA Absensi (arumiworks/kehadiran). Follow the rules in AGENTS.md and make still illustrations for the staff work tool.

1. Read visuals/MASTER.md (mandatory), then visuals/AGENTS.md, then visuals/INDEX.md.
2. Check open pull requests so you do not repeat work.
3. Pick open tasks you can really make. Keep the task prompt, prohibitions, and catalog limits unchanged. Make at least three versions and keep the best one.
4. Inspect each candidate yourself and reject any that violate DESIGN.md or visuals/MASTER.md.
5. Save files as visuals/AGENTS.md specifies; a coding agent installs reviewed files with the install-visual skill.
6. Run pnpm install, pnpm visuals, and pnpm visuals:index. Fix everything they report.
7. Open one pull request from a new branch. List completed tasks, tools used, and open questions. Wait until the Test check is green. Leave the merge to the owner; do not auto-merge.

When you finish, report in English: tasks done, tasks skipped and why, and the pull request link.
```

## A tool without access to the repo

Copy one prompt block from `visuals/INDEX.md`. Give the result to a coding agent, which installs it with the `install-visual` skill.
