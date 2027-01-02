# Spensada adaptation open questions

All adaptation interview questions (`W-12` through `W-33`) are now **closed** by binding owner decisions (`D-96` through `D-122`). Zero open questions remain before implementation planning.

The owner opened every approved implementation stage, and `ADP-P1` through `ADP-P7` are in production (D-123). WhatsApp parent notices are built but switched off in production until the owner enables them (D-126). Remaining owner setup steps live in [Tasks](../agent/TASKS.md) under Waiting for owner.

## Closed in batch 2 (W-13 through W-16)

| ID   | Decision | Owner answer                                                                                                                                   |
| ---- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| W-13 | D-101    | Document only the topics already selected in D-97. Unselected topics stay open.                                                                |
| W-14 | D-102    | Students keep no accounts and no portal. Staff record and verify leave.                                                                        |
| W-15 | D-103    | Add counselor teacher and vice headmaster. Vice headmaster has the same rights as headmaster. Do not add a basic staff role for every teacher. |
| W-16 | D-104    | Scanning stays with the duty teacher or admin. No station account.                                                                             |

## Closed before batches 3–5 (W-17 through W-33)

| ID   | Decision | Owner answer                                                                                                                                                     |
| ---- | -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| W-17 | D-105    | Keep arrival-only attendance (D-01 stays). Drop checkout scan, departure windows, early-leave events, and no-checkout notices from the adaptation target.        |
| W-18 | D-106    | Use Fonnte (unofficial WhatsApp gateway) via HTTPS outbox and Worker adapter; owner accepts unofficial-gateway risk; token in Worker secrets + safety guards.    |
| W-19 | D-107    | Enable automatic Alfa after the arrival session closes for active students with no arrival and no approved leave on effective school days, never on closed days. |
| W-20 | D-108    | Approved Izin, Sakit, or Dispensasi wins over a later arrival scan or correction; keep the scan/correction in history and show a staff conflict marker.          |
| W-21 | D-109    | Count Dispensasi as attendance in `(Present + Late + Dispensasi) / school days` (integer, half-up) and keep it out of absence totals (`Sakit + Izin + Alfa`).    |
| W-22 | D-110    | Replace single global threshold (D-03) with versioned weekly arrival-hours pattern (open, start, tolerance, close) plus school-wide special schedules.           |
| W-23 | D-111    | Add grade-level (grades 7/8/9) and class-level holidays in addition to school-wide holidays.                                                                     |
| W-24 | D-112    | Both Admin and Duty Teacher (`Guru Piket`) may override today's arrival hours (today only, mandatory reason).                                                    |
| W-25 | D-114    | Keep emergency mode and the 7-day backdate limit out of the adaptation target; keep D-22 no-auto-lock rule.                                                      |
| W-26 | D-115    | Extend student master data (D-30) with optional `parentWhatsapp`, `parentName`, and `address` fields (and XLSX import columns).                                  |
| W-27 | D-116    | Public pages show school info, public announcements, and today's aggregate counts per class with zero student names, NISN, or photos.                            |
| W-28 | D-117    | Class schedules are visible on both staff screens and public pages as read-only school info (no personal student data; does not alter attendance).               |
| W-29 | D-118    | Adopt Spensada retention policy: do not auto-delete school or attendance records until a written school data policy is set (replaces D-25 auto-deletion).        |
| W-30 | D-119    | Leave attachments: up to 3 optional files (JPG/PNG/WebP/PDF, <=10 MB) in private R2 (`leave-attachments/`) with append-only staff open/download logging.         |
| W-31 | D-120    | Adopt standardized Spensada reason lists plus optional notes (mandatory 5–255 chars for "Lainnya") for manual entry and corrections (replaces D-35/D-49).        |
| W-32 | D-121    | Do not add CSV export; keep Excel (XLSX), PDF, and daily Option C JPG flyer.                                                                                     |
| W-33 | D-113    | Counselor teacher (`Guru BK`) gets school-wide view, recaps, attendance correction, and leave recording/verification across all classes; no scan or restore.     |

## Open questions

None. Any future scope change opens a new question (`W-34` onward) before altering approved plans or live rules.
