# Attendance app progress

## Current state

- ABS-01 through ABS-14, ABS-17, ABS-18, and ABS-19 are done.
- Automatic backup runs on the last day of each month at 22:00 Asia/Jakarta. Manual backup remains. Older `harian-YYYY-MM-DD` backups stay readable.
- Admin can restore a stored backup after a safety backup and by typing the current school name. Restore replaces the Firestore snapshot and student photos. Live school data was not restored during this verification.
- TU and admin can upload a student photo. Any signed-in staff member can view it. QR cards stay in the browser. Photos are copied into backups.
- Remaining work is in the [task list](TASKS.md): ABS-15 field camera test and ABS-16 print check.
- Repository documents and prompts are English. Staff UI stays Indonesian.
- Video creation is not part of a task unless the user explicitly asks for a video.
- The archived UI overhaul prompt was deleted. Older session logs are summarized below.
- ABS-17 and ABS-18 checks: `pnpm lint`, `pnpm typecheck`, Vitest 18 files 104/104, `pnpm build`, and Impeccable detect `[]`. Live API with fictional admin `uji.admin.abs17` created a backup and opened restore preview: current and backup photo counts were both 1. TU restore preview returned 403. A wrong confirmation returned 400. TU uploaded a photo for fictional student Aisyah Putri Ramadhani. Duty teacher `uji.piket.abs17` could view the photo and could not upload. Browser checks at 1280x800 and 390x844 opened the restore dialog, showed Foto siswa 1 and 1, blocked a wrong school name, and did not submit restore. The student table showed the uploaded photo and full action labels. ABS-19 checks remain: Vitest 16 files 95/95 at that time, with the monthly backup sentence visible to fictional admin `uji.admin.abs10`.

## History

The first interviews set one school, one arrival record per student per day, five staff roles, a free username plus an allowed Google email, and Hono on Cloudflare Workers. The official repository is `akubapakmu/kehadiran`. Decisions D-14 through D-26 fixed the stack, R2 prefixes, Excel diff import, correction rules, school calendar, homeroom history, three-year retention, and the 13 GitHub secrets.

ABS-13 moved the repo to pnpm, Biome, Vitest, Node.js 26, and GitHub Actions. ABS-05 added auth, sessions, RBAC, school settings, and the admin shell. ABS-06 added students, classes, XLSX import, and QR cards. ABS-07 added the QR scanner and manual NISN entry. The Gerbang pagi redesign shipped the light navy staff UI, catalog illustrations, the share card, and the first changelog. ABS-08 added class attendance correction and the report table. ABS-09 added Excel, PDF, and JPG downloads plus R2 export archives. ABS-10 tested roles, tables, import, print files, and a fake camera. ABS-14 added manual and scheduled backups with a 1,095-day retention. The scheduled job was daily at 22:00 Asia/Jakarta until D-55 changed it to monthly.

Checks recorded in those sessions included `pnpm lint`, `pnpm typecheck`, Vitest, `pnpm build`, Impeccable detect, and browser checks at 1280x800 and 390x844 with fictional staff. Physical cameras and school printers were not available. Automatic restore was not built.
