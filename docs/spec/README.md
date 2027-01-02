# Live product specification

This folder is the single home for the behavior currently deployed in PRIMA Absensi (maximum 12,000 bytes per file). Every `BR-*` identifier referenced by code and tests lives here. Historical planning drafts remain archived under [`docs/agent/archive/`](../agent/archive/absensi/rancangan.md) and [`docs/agent/archive/adaptasi/`](../agent/archive/adaptasi/README.md).

Binding decisions live in [`docs/agent/DECISIONS.md`](../agent/DECISIONS.md). Open work lives in [`docs/agent/TASKS.md`](../agent/TASKS.md). New planned changes use [`docs/plans/README.md`](../plans/README.md).

## Topics

- [Roles and access](roles.md) — 7 staff roles, capabilities, homeroom scope, sign-in, and RBAC.
- [Attendance, scanning, and corrections](attendance.md) — `BR-SCN-01`–`05`, `BR-STS-01`–`07`, `BR-KOR-01`–`07`, offline queue, auto-Alfa, and D-120 reasons.
- [Calendar and arrival hours](calendar.md) — `BR-KAL-01`–`07`, `BR-JAM-01`–`07`, school years, scoped holidays, overrides, and active periods.
- [Leaves and Dispensasi](leaves.md) — `BR-IZN-01`–`08`, bulk Dispensasi, verification, and private R2 attachments.
- [Reports, exports, and student data](reports.md) — `BR-REK-01`–`04`, `LP-01`–`07`, Excel/PDF/flyer/QR outputs, photos, and XLSX import.
- [Public page and class schedules](public.md) — `BR-INF-01`–`03`, zero-PII `/publik`, announcements, subjects, and timetables.
- [WhatsApp notifications](notifications.md) — `BR-WA-01`–`07`, safety guards, outbox claiming, and Workers Free limits (built, switched off per `D-126`).
- [Data model and storage](data-model.md) — Firestore collections, private R2 prefixes, and `D-118` retention guard.
- [API routes, jobs, and secrets](api.md) — Worker Hono routes, Cron Triggers, health check, and secret configuration.
- [Backup and restore](backup.md) — Monthly/manual backups, deduplicated stores, safety backup, and legacy restore parity.
