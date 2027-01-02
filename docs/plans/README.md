# Feature plans

Active feature plans live in this folder as `docs/plans/<ID>.md` (maximum 8,000 bytes each). Keep only open or in-progress plans here. Once a plan ships to production and its live behavior is recorded in [`docs/spec/`](../spec/README.md), move the finished plan to [`docs/agent/archive/`](../agent/archive/absensi/plans/README.md).

Completed historical plans live in:

- [Original ABS feature plans](../agent/archive/absensi/plans/README.md)
- [Spensada adaptation implementation plan (ADP-P1 to ADP-P7)](../agent/archive/adaptasi/implementation-plan.md)

## Template for a new plan

Copy the sections below into `docs/plans/<ID>.md`:

```markdown
# <ID>: <Short title>

- Status: Ready | In progress | Waiting for owner | Blocked
- Related tasks: `<ID>` in `docs/agent/TASKS.md`

## Goal

What problem this change solves for school staff, and how you will know it worked.

## Decisions

Binding `D-xx` decisions that govern this plan, plus any new owner decision still needed.

## Out of scope

What this plan explicitly will not change (roles, attendance rules, QR cards, PDF/flyer output, `public/brand/`, Firebase setup, or unrelated refactors).

## PR slices

Small sequential pull requests (near 800 changed code lines each, tests excluded), noting the branch base and verification gate for each slice.

## Data and API contract

Firestore documents/fields, R2 prefixes, shared Zod schemas, Worker endpoints, cron jobs, and role permissions added or modified. Note Workers Free 50-subrequest budget impact.

## Acceptance

Concrete behavioral criteria and automated tests that must pass before merge.

## Effect on backups and old data

How existing Firestore records, pre-change R2 backups, and legacy schemas hydrate, back up, and restore safely.

## Staff notice

Plain Indonesian note for staff (or "No visible change for staff").
```
