# Attendance app task list

Only open, in-progress, or blocked tasks live here. Completed tasks (ABS-01 through ABS-33, AUD-01 through AUD-08, and ADP-01 through ADP-05) are archived in [Completed tasks](archive/TASKS-done.md).

All Spensada adaptation documentation (`ADP-01` through `ADP-05`, `D-96` through `D-122`) is complete. **Full implementation is postponed** until the owner explicitly starts each phase below ([implementation plan](../adaptasi/implementation-plan.md), D-73, D-96, D-122).

| ID     | Work                                                                                                | Status  | Owner and acceptance                                                                                              |
| ------ | --------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| ADP-P1 | Seven staff roles, student contact/active periods, XLSX formula guard, academic years, D-118 guard  | Waiting | Agent, only after owner opens Phase 1 (D-103, D-113, D-115, D-118). Keep legacy docs and backups readable.        |
| ADP-P2 | Versioned weekly arrival hours, special schedules, today override (Admin/Duty), grade/class holiday | Waiting | Agent, after ADP-P1 and owner approval (D-110, D-111, D-112). Arrival-only (D-105).                               |
| ADP-P3 | Staff leave/sick/Dispensasi workflow, bulk Dispensasi, private R2 attachments + open log + backup   | Waiting | Agent, after ADP-P2 and owner approval (D-102, D-109, D-113, D-119).                                              |
| ADP-P4 | Deterministic status engine, automatic Alfa after close, leave priority + marker, standard reasons  | Waiting | Agent, after ADP-P3 and owner approval (D-107, D-108, D-114, D-120). No emergency mode or 7-day backdate lock.    |
| ADP-P5 | Reports, Dispensasi analytics, semester report card, student history, Option C flyer, activity logs | Waiting | Agent, after ADP-P4 and owner approval (D-109, D-121). XLSX, PDF, and JPG flyer only (no CSV).                    |
| ADP-P6 | Public zero-PII pages (info, announcements, today's class counts, class schedules) & Admin CRUD     | Waiting | Agent, after ADP-P4 and owner approval (D-116, D-117). Automated negative-PII tests required.                     |
| ADP-P7 | Fonnte WhatsApp parent notices, outbox cron, absent delay/sync/50%-floor safeguards, hold controls  | Waiting | Agent, after ADP-P4 and owner approval (D-106). `FONNTE_API_TOKEN` in Worker secrets only; never blocks scanning. |

Use the statuses Waiting, Ready, In progress, Blocked, or Done when adding new work, and move completed tasks to [Completed tasks](archive/TASKS-done.md) after recording verification evidence in [Progress](PROGRESS.md).

ABS-15 and ABS-16 stay closed; the owner restores live school data themselves. The physical phone offline-morning check for ABS-28 remains optional at school.
