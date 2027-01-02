# Public page and class schedules

Unauthenticated visitors may open `/publik` (`D-116`, `D-117`) to read school identity, announcements, optional today's aggregate attendance counts, and read-only class schedules. Signed-in staff across all 7 roles read class schedules on `/schedules`.

## Public and schedule rules (`INF`)

- **`BR-INF-01` (Public page scope and zero-PII rule):** `/publik`, `GET /api/public/overview`, and `GET /api/public/schedules` expose strictly: (1) school identity (official name, address/city, official logo URL); (2) active public announcements; (3) today's aggregate counts (school total and per-class counts for `present`, `late`, `excused`, `sick`, `dispensasi`, `absent`, and temporary `belum_hadir` before close, toggleable via `publicRecapEnabled`); and (4) read-only class schedules. Zero student names, NISN, NIS, photos, parent contacts, staff emails, or leave notes may ever appear. Strict Zod allowlist DTOs (`PublicOverviewSchema`, `PublicSchedulesResponseSchema`) and `FORBIDDEN_PUBLIC_PII_KEYS` enforce this in tests.
- **`BR-INF-02` (Public announcements):** `admin` creates, edits, publishes/unpublishes, and deletes `announcements/{id}` via `/api/admin/announcements` (audited in `activityLogs`). Shipped code fields (`src/shared/public-info.ts`): `title` (`<= 160`), `body` (`<= 4000`, plain text), `isPublished`, optional `publishStartAt` / `publishEndAt` (`YYYY-MM-DD`). Rendered strictly as escaped plain-text paragraphs via `splitAnnouncementParagraphs` (zero `dangerouslySetInnerHTML`). There is no student-only audience (`D-102`).
- **`BR-INF-03` (Subjects and class schedules):** `admin` manages `subjects/{id}` (unique uppercase `code <= 24`, `name <= 100`, `isActive`; deleting an in-use subject returns `409`) and per-class timetables `classSchedules/{classId}` (`dayOfWeek` `1..6` Monday–Saturday, `period <= 16`, `startTime`/`endTime`, `subjectId`, optional `teacherName`/`room`, max `96` non-overlapping slots). Timetables are informational only and never alter attendance hours or daily statuses.

## Caching, privacy notice, and rate limiting

- Public API responses (`200` only) cache at Cloudflare's edge (`caches.default`) for `60 s` under canonical URL keys (ignoring unknown query parameters while separating validated `?classId=` on `/schedules`). Responses set `Cache-Control: public, max-age=60, stale-while-revalidate=300` (`PUBLIC_CACHE_CONTROL`) and `X-Content-Type-Options: nosniff`.
- Per-IP rate limiting in `src/worker/lib/rate-limit.ts` allows `300` requests per `60 s` window (`PUBLIC_RATE_LIMIT_MAX_REQUESTS`), returning HTTP `429` with `Retry-After` and `Cache-Control: no-store`.
- When today is before `closeScanTime`, `/publik` displays `"Data hari ini belum final"` plus closed-day and scoped-holiday notices matching staff views (`BR-REK-03`).
- `privacyNoticeText` is editable by Admin in Settings and shown on both `/login` (via safe zero-PII `GET /api/auth/setup-status`) and the `/publik` footer.
