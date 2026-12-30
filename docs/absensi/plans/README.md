# Feature plans

The user asked on 27 December 2026 for the full planning set before any code, then a build in stages (D-73). Stages 1, 2 (ABS-24), 3, 4, and 6 shipped in PR #34 (D-81); stages 2 (ABS-25), 5 (ABS-28), 7 (ABS-30), and ABS-32 shipped together in `feat/abs-25-28-30-32` (D-85); stage 8 (ABS-31) shipped on stacked branch `feat/abs-31-flyer` (D-86). Their rules now live in the [attendance design](../rancangan.md). Staff screens were subsequently migrated from Carbon to shadcn/studio full React in ABS-33 (D-87); the historical stage summaries below reflect what each stage delivered at the time. The dashboard plan's Look section now says shipped Beranda charts use lazy Recharts, and keeps the Carbon chart sentence as the original stage plan.

## Stages

Each stage is usable on its own. ABS-25, ABS-28, ABS-30, and ABS-32 shipped together per D-85, and ABS-31 shipped per D-86.

| Stage | Task   | Plan                                          | Status | Staff notice                                                                    | Needs first |
| ----- | ------ | --------------------------------------------- | ------ | ------------------------------------------------------------------------------- | ----------- |
| 1     | ABS-23 | [School calendar](school-calendar.md)         | Done   | Days off are filled in, and no student looks missing on them                    | -           |
| 2     | ABS-24 | [Emblem and covers](emblem-and-covers.md)     | Done   | The emblem has no black square                                                  | -           |
| 2     | ABS-25 | [Emblem and covers](emblem-and-covers.md)     | Done   | Release covers and the share image show the Carbon look                         | -           |
| 3     | ABS-26 | [Row numbers](row-numbers.md)                 | Done   | Tables, Excel, and PDF have a "No." column                                      | -           |
| 4     | ABS-27 | [Faster scanning](scan.md), part A            | Done   | A result appears sooner, with the same rules                                    | -           |
| 5     | ABS-28 | [Faster scanning](scan.md), part B            | Done   | The result appears at once, also when the internet drops                        | -           |
| 6     | ABS-29 | [Bulk student photos](student-photos.md)      | Done   | A folder of photos named by NISN lands on the right students                    | -           |
| 7     | ABS-30 | [Dashboard](dashboard.md)                     | Done   | Home shows charts for the day and the last 30 school days                       | -           |
| 8     | ABS-31 | [Recap flyer](flyer.md)                       | Done   | The flyer is cleaner and leads with one number                                  | -           |
| -     | ABS-32 | [Students who did not arrive](not-arrived.md) | Done   | A homeroom teacher can record Izin, Sakit, or Alfa for a student with no record | -           |

## Rules for every stage

- Use fictional data only. Do not touch or restore live school data (D-65, D-72).
- One record per student per day stays (D-01). The Worker stays the only path to Firestore.
- Roles stay as in D-47 and D-48, unless the plan names a decision that changes one.
- Staff copy follows `bahasa-indonesia-plain`. Screens follow `DESIGN.md`, then `deslop-ui`.
- A change to a stored document must still read old documents and old backups. Test a restore from a snapshot made before the change.
- Run `pnpm verify`. Merge only on the user's word, because a merge deploys to the school.

## Questions for the user

All open questions (W-09, W-10, and W-11) are closed in [decisions](../../agent/DECISIONS.md). The user selected Opsi C (**Matriks Dua Zona**) for ABS-31 (D-86), and all planned ABS stages are complete. Later corrections to shipped scan, backup, restore, and export behavior are recorded in the attendance design. Spensada adaptation phases live in [implementation-plan.md](../../adaptasi/implementation-plan.md) (`ADP-P1`, `ADP-P2`, and `ADP-P3` done; `ADP-P4` through `ADP-P7` waiting for owner opening per D-122). Stages stay Done.
