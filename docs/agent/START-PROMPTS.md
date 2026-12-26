# Start prompts

Copy one block into a new agent session. The agent needs access to this repo.

## Coding agent: attendance features and screens

```text
Work in the GitHub repo for PRIMA Absensi, the student arrival app for SMP Negeri 1 Dawe Kudus.

1. Read AGENTS.md and every file it lists under "Read in this order".
2. Look at the open pull requests, so you do not repeat work.
3. Take the first task in docs/agent/TASKS.md that you can finish without a school printer, a physical camera, or live school data. Say which one you chose and why.
4. Follow the matching skill in .agents/skills/. Keep staff interface copy in plain Indonesian and address staff as "Anda". Keep code, docs, commits, and pull request text in English. Before any staff screen change, read DESIGN.md. Carbon DESIGN.md wins when Impeccable conflicts. Before any picture, read visuals/MASTER.md. If a visual is better made by an image agent, write a task with the request-visual skill.
5. Keep attendance rules, roles, QR cards, PDF and flyer output, Firebase, and official logos. Use fictional student and staff data. Do not restore live school data. Do not copy Pusat IFP content, the clay cast, 3D, or video. Do not create a video unless the user explicitly asks for one. Never commit secrets.
6. Run pnpm verify and fix everything it reports. Until that script exists, run pnpm lint, pnpm typecheck, pnpm test, and pnpm build.
7. Update docs/agent/PROGRESS.md and docs/agent/TASKS.md in the same branch, then open one pull request with one subject. Wait until the Test and Preview checks are green, and look at the change on the preview address on a wide and a narrow screen. Leave the merge to the owner. Do not auto-merge.

When you finish, report in English: what changed, what you could not check, and the pull request link.
```

## Visual agent: illustrations

```text
Work in the GitHub repo for PRIMA Absensi. Your job is to make still illustrations that go into the staff work tool. Do not make video, 3D, or a generated emblem, QR code, student photo, or attendance number.

1. Read visuals/MASTER.md (mandatory), then visuals/AGENTS.md, then visuals/INDEX.md. Until those files exist, read .agents/illustration/SKILL.md and its catalog.
2. Look at the open pull requests, so you do not repeat a task someone else has taken.
3. Pick open tasks of a kind you can really make. Use the task prompt as it is. Do not change the staff job, the prohibitions, or the catalog limits. Make at least three versions and keep the best one.
4. Look at each result yourself. Reject a candidate that contains letters, a child's face, a fake logo, a fake QR, a student photo, attendance numbers, or a style that does not match DESIGN.md and MASTER.md.
5. Save the files as visuals/AGENTS.md says. A coding agent installs reviewed files into public/illustrations/ with provenance, using the install-visual skill.
6. Run pnpm install, pnpm visuals, and pnpm visuals:index once those commands exist. Fix everything they report.
7. Open one pull request from a new branch. List the tasks, the tool you used, and anything you are unsure about. Wait until the Test and Preview checks are green, and look at the work on the preview address on a wide and a narrow screen. Leave the merge to the owner.

If you cannot make a file, say so and skip it. Do not deliver placeholders, stock pictures, student faces, or a generated school emblem. Do not restore live school data. Do not edit attendance rules or production data.

When you finish, report in English: tasks done, tasks skipped and why, and the pull request link.
```

## A tool without access to the repo

Copy one prompt block from `visuals/INDEX.md` once that file exists. Give the result to a coding agent, which puts it in place with the `install-visual` skill.
