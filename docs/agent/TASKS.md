# Task list

Only open, in-progress, waiting, or blocked tasks live here. Allowed statuses: `Ready`, `In progress`, `Waiting for owner`, or `Blocked`. Completed tasks live in [Completed tasks](archive/TASKS-done.md).

## Ready

None.

## Waiting for owner

Owner-only setup steps from [implementation plan](archive/adaptasi/implementation-plan.md) Section 4 and [notifications spec](../spec/notifications.md). Agents never perform these steps (`D-65`, `D-72`, `D-126`, `D-128`).

- `OWN-01` | Waiting for owner | Set academic year with odd/even semester dates and grade/class holidays.
- `OWN-02` | Waiting for owner | Check weekly arrival hours (Monday–Saturday) and any special schedules.
- `OWN-03` | Waiting for owner | Assign `counselor` and `vice_headmaster` roles and review `privacyNoticeText`.
- `OWN-04` | Waiting for owner | Switch WhatsApp on (only after PR 1, PR 2, and PR 2B are live, `D-126`): finish `OWN-01`/`OWN-02`; check Cloudflare plan; TU adds optional `parentWhatsapp` via XLSX; add `FONNTE_API_TOKEN` in GitHub secrets and run Deploy manually; send one test to owner's phone; enable `scan_masuk` first; enable `tidak_hadir` ~1 week later (floor 85–90%); decide retention for message text and parent phones (`D-118`).
- `OWN-05` | Waiting for owner | Delete unused GitHub secrets `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and confirm so docs drop them (`K8`, `D-128`); run non-production backup/restore dry run.

## Blocked

None.
