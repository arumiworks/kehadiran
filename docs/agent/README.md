# Agent coordination workflow

All repository rules, read order, commands, skills, and pull-request requirements live in [`AGENTS.md`](../../AGENTS.md). This document covers only multi-agent coordination.

## Subagent coordination

1. The coordinator may assign separate work to subagents when the environment supports it.
2. Assign one writer per file area and use a separate worktree (or exclusive file boundaries) whenever edits could collide. State the data contract and file boundary clearly in each subagent brief.
3. Each subagent reports: result, modified files and evidence, exact checks that ran, decisions needed, and blockers.
4. The coordinator reviews all changes, resolves integration boundaries, runs end-to-end verification (`pnpm docs:check` and `pnpm verify`), records any new owner decisions in [Decisions](DECISIONS.md) + `docs/agent/decisions/`, and updates [Progress](PROGRESS.md), [Tasks](TASKS.md), and [Context](CONTEXT.md).
5. Before closing a session, save active tasks, open questions, and handoff facts in [Context](CONTEXT.md) and [Tasks](TASKS.md). If a decision is blocked on the owner, continue independent work that does not depend on it.
