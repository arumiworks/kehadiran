# Visuals

Still images for PRIMA Absensi, made by agents that are good at them. A reviewed file is installed into `public/illustrations/` with provenance. The app keeps using those public paths.

| File         | What it is                                                                                      |
| ------------ | ----------------------------------------------------------------------------------------------- |
| `MASTER.md`  | **The mandatory design guide**: light neutral shadcn/studio surfaces, catalog, and prohibitions |
| `AGENTS.md`  | How to take a task and deliver it                                                               |
| `INDEX.md`   | Every task with a complete prompt, ready to paste. Generated                                    |
| `style.json` | The words of the master design that go into each prompt                                         |
| `tasks/`     | One file per allowed catalog row                                                                |
| `out/`       | Deliveries, one folder per task                                                                 |

Where each kind appears:

| Slot    | Where                                                                                     |
| ------- | ----------------------------------------------------------------------------------------- |
| `empty` | Empty student or class state                                                              |
| `scan`  | Scan path: no arrivals, camera denied, or holiday. Text stays primary                     |
| `login` | Sign-in scene                                                                             |
| `layer` | Supporting object or background for a share card or changelog cover. Not a UI replacement |

`pnpm visuals` checks every task and delivery. `pnpm visuals:index` rewrites `INDEX.md`. `pnpm visuals:prompt <id>` prints one complete prompt.

Official logos stay in `public/brand/`. Image models do not replace the emblem, a QR code, a student photo, or attendance numbers.
