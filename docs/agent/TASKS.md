# Attendance app task list

Only open, in-progress, or blocked tasks live here. Completed tasks (ABS-01 through ABS-33, AUD-01 through AUD-08, ADP-01 through ADP-05, ADP-P1, ADP-P2, ADP-P3, and ADP-P4) are archived in [Completed tasks](archive/TASKS-done.md).

All Spensada adaptation documentation (`ADP-01` through `ADP-05`, `D-96` through `D-122`) is complete, and **Phase 1 (`ADP-P1`), Phase 2 (`ADP-P2`), Phase 3 (`ADP-P3`), and Phase 4 (`ADP-P4`) are done**. Remaining phases (`ADP-P5` through `ADP-P7`) stay postponed until the owner explicitly opens each phase below ([implementation plan](../adaptasi/implementation-plan.md), D-73, D-96, D-122).

| ID     | Work                                                                                                | Status  | Owner and acceptance                                                                                              |
| ------ | --------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| ADP-P5 | Reports, Dispensasi analytics, semester report card, student history, Option C flyer, activity logs | Waiting | Agent, after ADP-P4 and owner approval (D-109, D-121). XLSX, PDF, and JPG flyer only (no CSV).                    |
| ADP-P6 | Public zero-PII pages (info, announcements, today's class counts, class schedules) & Admin CRUD     | Waiting | Agent, after ADP-P4 and owner approval (D-116, D-117). Automated negative-PII tests required.                     |
| ADP-P7 | Fonnte WhatsApp parent notices, outbox cron, absent delay/sync/50%-floor safeguards, hold controls  | Waiting | Agent, after ADP-P4 and owner approval (D-106). `FONNTE_API_TOKEN` in Worker secrets only; never blocks scanning. |

Use the statuses Waiting, Ready, In progress, Blocked, or Done when adding new work, and move completed tasks to [Completed tasks](archive/TASKS-done.md) after recording verification evidence in [Progress](PROGRESS.md).

ABS-15 and ABS-16 stay closed; the owner restores live school data themselves. The physical phone offline-morning check for ABS-28 remains optional at school.
