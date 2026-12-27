# Attendance app progress

## Current state

- ABS-22 is in progress. D-67 through D-71 record the full Carbon staff theme, uploaded copy and deslop skills, adapted agent workflow, and the `visuals/` pipeline. This session recorded those decisions, ABS-22, and the agent docs. Carbon is installed, and every staff screen, dialog, share card, and changelog cover now uses it. shadcn/ui, Radix UI, and Hugeicons are gone. The visuals pipeline is in `visuals/`. A camera check on a school day and new covers (ABS-25) remain. Pull request 28 adds the `deslop-ui` skill. Agents still must not restore live school data.
- ABS-22 screen checks on Node.js 26.15.1: `pnpm lint`, `pnpm typecheck`, Vitest, and `pnpm build`. `src/web/__tests__/screens.test.tsx` opens every screen and the main dialogs in jsdom with fictional data. It checks for one main button, Indonesian labels, named fields, unique ids, and no React errors. The restyle is live since 27 December 2026. The user looked at it on a phone and a laptop that day and said it looks good. The camera was not tried on the new screen, because the scanner is off outside school days. The covers and `public/og-login.png` were not recaptured, because the session had no browser that could open a local address.
- ABS-22 visuals: `pnpm visuals` reports 8 tasks, 7 delivered. `changelog-cover` is open. `empty-scans` and `og-support` are installed, but no screen uses them yet.
- ABS-01 through ABS-21 are done. Changelog notes cover backup, restore, and student photos. Stale restore and decision-range docs are corrected.
- Automatic backup runs on the last day of each month at 22:00 Asia/Jakarta. Manual backup remains. Older `harian-YYYY-MM-DD` backups stay readable.
- Admin can restore a stored backup after a safety backup and by typing the current school name. Restore replaces the Firestore snapshot and student photos. The user restores live school data themselves. Agents do not run that restore.
- TU and admin can upload a student photo. Any signed-in staff member can view it. QR cards stay in the browser. Photos are copied into backups.
- The user confirmed ABS-15 and ABS-16 already worked. Treat those camera and print checks as done.
- Node.js 26.15.1 and pnpm 12.31.0 are the current local toolchain. Direct dependencies match the latest published versions. `@types/node` is 26.6.12.
- Repository documents and prompts are English. Staff UI stays Indonesian.
- Video creation is not part of a task unless the user explicitly asks for a video.
- The archived UI overhaul prompt was deleted. Older session logs are summarized below.
- Stack update checks on Node.js 26.15.1: `pnpm lint`, `pnpm typecheck`, Vitest 18 files 104/104, and `pnpm build`. ABS-17 and ABS-18 checks remain: restore preview photo counts 1 and 1, TU restore preview 403, and browser checks that did not submit restore. ABS-19 checks remain: Vitest 16 files 95/95 at that time, with the monthly backup sentence visible to fictional admin `uji.admin.abs10`.
- ABS-20 and ABS-21 checks on Node.js 26.15.1: `pnpm lint`, `pnpm typecheck`, Vitest 18 files 104/104, `pnpm build`, Impeccable detect `[]` on the cover scenes, and recaptured covers at 2400×1260. Browser checks opened `/cover/cadangan-pemulihan` and `/cover/foto-siswa` without signing in and without restoring school data.
- ABS-22 workflows: `pnpm verify`, Test, and Deploy are on `main`. Deploy waits for Test. The user dropped the pull-request preview (D-72), so it was removed before it was ever used. No preview secrets are needed.

- Planning on 27 December 2026: `docs/absensi/plans/` covers the school calendar, emblem and covers, row numbers, scanning, bulk photos, dashboard, and flyer. The plans come from reading the code and `arumiworks/kalender` at commit `9cdb9ab`. No feature code changed. Not checked: the Cloudflare and Firebase plans of the school project, and whether Admin uploaded an emblem.

## History

The first interviews set one school, one arrival record per student per day, five staff roles, a free username plus an allowed Google email, and Hono on Cloudflare Workers. The official repository is `akubapakmu/kehadiran`. Decisions D-14 through D-26 fixed the stack, R2 prefixes, Excel diff import, correction rules, school calendar, homeroom history, three-year retention, and the 13 GitHub secrets.

ABS-13 moved the repo to pnpm, Biome, Vitest, Node.js 26, and GitHub Actions. ABS-05 added auth, sessions, RBAC, school settings, and the admin shell. ABS-06 added students, classes, XLSX import, and QR cards. ABS-07 added the QR scanner and manual NISN entry. The Gerbang pagi redesign shipped the light navy staff UI, catalog illustrations, the share card, and the first changelog. ABS-08 added class attendance correction and the report table. ABS-09 added Excel, PDF, and JPG downloads plus R2 export archives. ABS-10 tested roles, tables, import, print files, and a fake camera. ABS-14 added manual and scheduled backups with a 1,095-day retention. The scheduled job was daily at 22:00 Asia/Jakarta until D-55 changed it to monthly.

Checks recorded in those sessions included `pnpm lint`, `pnpm typecheck`, Vitest, `pnpm build`, Impeccable detect, and browser checks at 1280x800 and 390x844 with fictional staff. Physical cameras and school printers were not available. Restore was not built in those earlier sessions. ABS-17 later added admin restore.
