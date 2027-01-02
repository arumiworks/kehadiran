# API routes, jobs, and secrets

Hono 5 API on Cloudflare Workers (`src/worker/index.ts`), serving the React SPA and `/api/*` from the same origin with Zod validation (`@hono/zod-validator`) and Hono RPC (`hc<AppType>`).

- Mutating staff routes require `prima_session`, same-origin check, and `x-csrf-token` matching `prima_csrf`.
- Exceeding Cloudflare subrequests throws HTTP `503` with code `SUBREQUEST_LIMIT`; `onError` emits structured JSON without query strings.
- `GET /api/health` returns build-time `commit` (`GITHUB_SHA`, fallback `"dev"`), `checks`, and `status: "ok"` only when every check is `true` (otherwise `"degraded"`). `storagePrefixes` and `FONNTE_API_TOKEN` are never exposed.
- `POST /api/auth/username` checks both the in-memory failure limiter and the Cloudflare `LOGIN_RATE_LIMITER` binding (`10` req / `60 s`, namespace `1001`) before querying Firestore.

## Mounted routes (`/api/*`)

- **Health & auth (`/health`, `/auth`, `/me`):** `GET /api/health`; `GET /api/auth/setup-status` (includes safe zero-PII `privacyNoticeText`); `POST /api/auth/setup`; `POST /api/auth/username`; `POST /api/auth/google`; `POST /api/auth/logout`; `GET /api/me`.
- **Dashboard & public (`/dashboard`, `/public`, `/schedules`):** `GET /api/dashboard` (`?classId=`); `GET /api/public/overview`; `GET /api/public/schedules` (`?classId=`); `GET /api/schedules/classes` (`?classId=`).
- **Schedules (`/schedule`):** `GET /api/schedule/effective` (`?date=YYYY-MM-DD`); `GET/PUT/DELETE /api/schedule/today-override` (`admin`, `duty_teacher`, today only).
- **Attendance (`/attendance`):** `GET /api/attendance/today`; `GET /api/attendance/roster`; `POST /api/attendance/sync-heartbeat`; `POST /api/attendance/scans`; `POST /api/attendance/scans/batch` (max 25); `GET /api/attendance/flagged-scans`; `POST /api/attendance/flagged-scans/:scanId/resolve`; `POST /api/attendance/manual`; `POST /api/attendance/:date/:studentId/manual/cancel`; `GET /api/attendance`; `PATCH /api/attendance/:date/:studentId`; `DELETE /api/attendance/:date/:studentId/correction`; `POST /api/attendance/:date/:studentId/absence` and `POST /api/attendance/:date/absences` (`absent` only).
- **Leaves (`/leaves`):** `GET /api/leaves/options`; `GET/POST /api/leaves`; `POST /api/leaves/bulk-dispensasi`; `POST /api/leaves/:id/verify`; `PATCH /api/leaves/:id/decision`; `PATCH /api/leaves/groups/:groupId/decision`; `POST /api/leaves/:id/attachments`; `POST /api/leaves/groups/:groupId/attachments`; `GET/DELETE /api/leaves/attachments/:attachmentId`.
- **Classes, students, assets, reports, exports:** `GET/POST /api/classes`, `PATCH/DELETE /api/classes/:id`; `GET/POST /api/students`, `PATCH/DELETE /api/students/:id`, `POST /api/students/move`, `POST /api/students/photos/match`, `PUT/DELETE /api/students/:id/photo`, `POST /api/students/imports/preview`, `POST /api/students/imports/:id/commit`; `GET /api/assets/school/:filename`, `GET /api/assets/students/:studentId`; `GET /api/reports/attendance`, `GET /api/reports/semester-recap`, `GET /api/reports/student-history/:studentId`; `POST /api/exports`.
- **Admin (`/admin`, admin only):** `GET/PUT /api/admin/settings`; `GET/POST /api/admin/school-years`, `PATCH /api/admin/school-years/:id`; `GET/POST /api/admin/schedules/weekly`; `GET/POST /api/admin/schedules/special`, `PATCH/DELETE /api/admin/schedules/special/:id`; `GET/POST /api/admin/holidays`, `POST /api/admin/holidays/import`, `DELETE /api/admin/holidays/:date` (`?group=true`, `?scopedId=`); `GET/POST /api/admin/staff`, `PATCH /api/admin/staff/:uid`; `PUT /api/admin/assets/school/:filename`; `GET /api/admin/logs/activity`, `GET /api/admin/logs/attachments`; `GET/POST/PATCH/DELETE /api/admin/announcements`; `GET/POST/PATCH/DELETE /api/admin/subjects`; `PUT /api/admin/schedules/classes/:classId`.
- **Backups (`/admin/backups`, admin only):** `GET/POST /api/admin/backups`; `GET /api/admin/backups/:backupId/:filename`; `GET /api/admin/backups/:backupId/restore-preview`; `POST /api/admin/backups/:backupId/restore`.
- **WhatsApp (`/admin/wa`, `/wa`):** `GET/PUT /api/admin/wa/settings`, `GET /api/admin/wa/templates`, `PUT /api/admin/wa/templates/:eventType`, `POST /api/admin/wa/test`, `GET /api/admin/wa/outbox` (`?dateKey=`), `POST /api/admin/wa/outbox/:id/retry`, `POST /api/admin/wa/outbox/:id/cancel`; `GET /api/wa/holds/today`, `POST /api/wa/holds/:date/release`, `POST /api/wa/holds/:date/cancel` (`admin`, `duty_teacher`).

## Cron Triggers (`cloudflare.config.ts`, `src/worker/lib/scheduled.ts`)

All three jobs exit cleanly while `ops/restoreLock` is active. Each independent step runs even if an earlier step fails, and the handler throws at the end if any step failed so Cloudflare logs a failed cron run.

- **`*/5 0-10 * * *` (07:00–17:55 WIB, every 5 min):** Three steps sharing `ArrivalCloseTickContext`: (1) arrival-close finalizer (`auto_alfa` + `isFinal`), (2) absent-notice `BR-WA-05` guard/hold/queue evaluation, (3) WhatsApp outbox dispatch (`4`/`2`/`1` cap per Workers Free, `D-126`).
- **`0 10 * * *` (17:00 WIB daily):** Rebuild today's `attendanceSummaries/{today}` and backfill up to 8 missing/outdated summaries from the last 90 days.
- **`0 15 28-31 * *` (22:00 WIB, last day of month):** Run monthly backup without deleting live Firestore records (`D-118`), and write `backups/last-status.json`.

## Secrets and deployment

- `.github/workflows/deploy.yml` runs on every push to `main` (including docs-only pushes, `D-124`) using `cf deploy --force`. Do **not** edit Worker settings in the Cloudflare dashboard (`docs/deployment.md`).
- **10 required GitHub secrets** wired in `deploy.yml`: `CLOUDFLARE_API_TOKEN`, `R2_ACCOUNT_ID` (maps to `CLOUDFLARE_ACCOUNT_ID`), `R2_BUCKET_NAME`, `FIREBASE_SERVICE_ACCOUNT_JSON`, `FIREBASE_WEB_API_KEY`, `SESSION_SECRET`, and `VITE_FIREBASE_{API_KEY,AUTH_DOMAIN,PROJECT_ID,APP_ID}` (`VITE_FIREBASE_PROJECT_ID` also maps to `FIREBASE_PROJECT_ID`).
- **1 optional secret:** `FONNTE_API_TOKEN` (synced only when non-empty; intentionally unset in production per `D-126`).
- **3 unused GitHub secrets pending owner deletion (`K8`, `D-128`):** `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` are not wired anywhere and stay listed only until the owner confirms deletion (`OWN-05`).
- Local development reads `.dev.vars` (Worker) and `.env.local` (Vite); `scripts/deploy-cf.mjs` and `scripts/sync-cf-secrets.mjs` always remove temporary secret files in `finally` using `process.exitCode`.
