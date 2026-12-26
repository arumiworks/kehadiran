# Attendance app agent workflow

## Read in this order

1. Open a short interview when a request is ambiguous. Read [context](CONTEXT.md) and [decisions](DECISIONS.md) before asking. Ask only the questions that change the result.
2. Read [progress](PROGRESS.md) and the [task list](TASKS.md). Pick work from the task list. Record the ID, owner, scope, files, and how to verify the result.
3. Use the [attendance design](../absensi/rancangan.md) as the feature reference. Ready-made session prompts are in [start prompts](START-PROMPTS.md).
4. Use the skill for the job in `.agents/skills/`. Before any change to a staff screen, read [`DESIGN.md`](../../DESIGN.md). Carbon `DESIGN.md` wins when Impeccable conflicts (D-67). Before any picture, read [`visuals/MASTER.md`](../../visuals/MASTER.md) (D-71).

## Work

1. The coordinator may assign separate work to subagents when the environment supports it. For file changes, assign one writer per area and use a separate worktree when edits could collide. State the data contract and change boundary for each task.
2. Subagents report the result, files or evidence, checks that ran, decisions needed, and blockers.
3. The coordinator reviews the changes, combines the result, and runs checks that represent the user flow. Write agreed decisions and update [progress](PROGRESS.md).
4. Before closing the session, save the active task, open questions, and the context the next session needs. If a decision is still open, continue work that can proceed on its own.

Use the progress document for actual check results. Use the decision document for the user's choices and their effect. Remaining work that waits on a school environment or a user decision is in the [task list](TASKS.md).

Run `pnpm verify` before you push. Until that script exists, run `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. On a pull request, wait for Test and Preview to pass, then look at the preview on a wide and a narrow screen. Do not auto-merge.

When designing or reviewing an interface, use Impeccable from the repository skill directory, then follow Carbon `DESIGN.md` when the two conflict. Write and review interface copy with `.agents/skills/bahasa-indonesia-plain/SKILL.md`, and address staff as "Anda". Clean screens with `.agents/skills/deslop-ui/SKILL.md`. Keep `deslopify-ui` installed; `deslop-ui` is the required cleaning skill (D-68). When an empty state, sign-in scene, or share-card layer needs an illustration, use the `visuals/` pipeline, `request-visual`, and `install-visual` (D-71). Until that pipeline is in the repository, the current illustration agent remains `.agents/illustration/`. For the camera feature, test permission, a device with no camera, a dropped connection, and a double scan.

Repository documents and prompts are written in English. Do not create videos as part of a task unless the user explicitly asks for one. Do not restore live school data. Preview uses fictional data only (D-70).
