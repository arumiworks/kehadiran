# Attendance app task list

Only open, in-progress, or blocked tasks live here. Completed tasks (ABS-01 through ABS-33, AUD-01 through AUD-08, ADP-01 through ADP-05, ADP-P1, ADP-P2, ADP-P3, ADP-P4, ADP-P5, and ADP-P6) are archived in [Completed tasks](archive/TASKS-done.md).

All Spensada adaptation documentation (`ADP-01` through `ADP-05`, `D-96` through `D-122`) is complete, and **Phase 1 (`ADP-P1`), Phase 2 (`ADP-P2`), Phase 3 (`ADP-P3`), Phase 4 (`ADP-P4`), Phase 5 (`ADP-P5`), and Phase 6 (`ADP-P6`) are done**. The remaining phase (`ADP-P7`) stays postponed until the owner explicitly opens it below ([implementation plan](../adaptasi/implementation-plan.md), D-73, D-96, D-122).

| ID     | Work                                                                                               | Status  | Owner and acceptance                                                                                              |
| ------ | -------------------------------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| ADP-P7 | Fonnte WhatsApp parent notices, outbox cron, absent delay/sync/50%-floor safeguards, hold controls | Waiting | Agent, after ADP-P4 and owner approval (D-106). `FONNTE_API_TOKEN` in Worker secrets only; never blocks scanning. |

Use the statuses Waiting, Ready, In progress, Blocked, or Done when adding new work, and move completed tasks to [Completed tasks](archive/TASKS-done.md) after recording verification evidence in [Progress](PROGRESS.md).

ABS-15 and ABS-16 stay closed; the owner restores live school data themselves. The physical phone offline-morning check for ABS-28 remains optional at school.
