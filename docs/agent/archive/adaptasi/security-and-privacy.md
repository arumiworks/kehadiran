# Adaptation security, privacy, and retention (ADP-04)

This is part 2 of batch 4 of the [Spensada adaptation](README.md). It specifies the security controls, personal-data safeguards (UU No. 27 Tahun 2022), and retention rules for the adaptation features on Cloudflare Workers, Firestore, and private R2 (`D-96` through `D-122`).

**Status (D-123, D-126):** The controls in this document shipped in production with `ADP-P1` through `ADP-P7` (PRs #58 to #64). WhatsApp parent notices are built but switched off in production (`waEnabled: false`, no `FONNTE_API_TOKEN`) until the owner enables them. Retention stays manual: nothing is deleted automatically until a written school policy exists (D-118).

## 1. Threat surface added by adaptation

| New surface                                                                  | Primary risks                                                                                                              | Required controls                                                                                                                                                                                  |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two new roles (`counselor`, `vice_headmaster`) + duty teacher today-override | Privilege escalation, TU/leadership accidentally gaining write rights, duty teacher altering past dates                    | Server-side Worker RBAC checks on every route; strict date == today check for duty teacher override (`D-112`, `D-113`); unit tests per role × route                                                |
| Leave & sick attachments (health data under UU 27/2022)                      | Unauthorized viewing, browser cache leakage on shared school PCs, GPS/EXIF metadata leakage, malicious PDF/polyglot upload | Private R2 `leave-attachments/`, Worker RBAC proxy, magic-byte validation, image re-encoding (strip EXIF/GPS), `Cache-Control: no-store`, strict CSP, append-only `attachmentAccessLogs` (`D-119`) |
| Parent WhatsApp numbers & Fonnte gateway                                     | Token leakage, sending mass false-absent alerts during offline mornings, PII exposure to third party                       | `FONNTE_API_TOKEN` exclusively in Worker Secrets (`D-106`), delay + sync + 50% arrival floor guards (`BR-WA-05`), minimal message templates, masked phone logs                                     |
| Public pages & public API (no login)                                         | Accidental PII leakage (student names, NISN, photos, leave notes), scraping/DoS, stored XSS in announcements               | Strict DTO projection allowlist with automated negative-PII tests, edge cache headers, IP rate limiting, plain-text/sanitized announcement rendering (`D-116`, `D-117`)                            |
| Retention policy update (`D-118`)                                            | Accidental deletion of historical student/attendance data before school policy exists                                      | Remove/disable automatic deletion of live school/attendance records; keep operational backup rotation and technical log cleanup clearly separated                                                  |

## 2. Authentication, session, CSRF, and Firestore rules

- **Authentication stays unchanged (D-04, D-15):** Username + password via Firebase Auth (with Worker rate limiting) and allowed Google email sign-in, backed by encrypted `prima_session` (`HttpOnly`, `Secure` on HTTPS, `SameSite=Lax`) and `prima_csrf` cookies.
- **No student accounts and no station accounts (D-102, D-104):** Zero student password slips, zero kiosk PINs, zero shared anonymous kiosk tokens.
- **Worker-only Firestore access:** `firestore.rules` remains deny-all for client SDK reads and writes across every existing and new collection. All authorization runs in Hono middleware and route handlers using the active `staff/{uid}` profile.
- **CSRF protection:** Every `POST`, `PUT`, `PATCH`, and `DELETE` staff route (including leave verification, attachment upload/delete, today's schedule override, and WhatsApp hold release) validates `prima_csrf`. Public routes are strictly read-only (`GET` only).

## 3. Leave attachment security (`D-119`)

Sick notes and medical letters are **specific personal data (health data)** under Indonesian Law No. 27/2022 (UU PDP).

### 3.1 Upload validation and sanitization

| Check            | Rule                                                                                                                                                                                                                              | Rejection response                                            |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| File count       | Maximum **3 files** per single leave record or per bulk Dispensasi group                                                                                                                                                          | `400` `"Lampiran paling banyak 3 file."`                      |
| File size        | Maximum **10 MB** per file (checked before buffering/storing)                                                                                                                                                                     | `413` `"Ukuran file melebihi batas 10 MB."`                   |
| Allowed types    | `image/jpeg`, `image/png`, `image/webp`, `application/pdf` only (HEIC, SVG, Office docs, archives rejected)                                                                                                                       | `400` `"File harus berupa gambar JPG, PNG, WebP, atau PDF."`  |
| Content sniffing | Inspect file magic bytes on the server (`FF D8 FF`, `89 50 4E 47`, `52 49 46 46...57 45 42 50`, `%PDF-`); filename extension must match detected type                                                                             | `400` `"Isi file tidak sesuai dengan format yang diizinkan."` |
| Image stripping  | Client/Worker pipeline rotates images upright by EXIF orientation, caps longest side at `2000 px`, flattens transparency onto white, and re-encodes as JPEG (quality `85`), stripping all EXIF/GPS metadata and trailing payloads | `400` if image cannot be decoded or exceeds 24 MP             |
| Filename hygiene | Strip directory paths, replace control characters, quotes, and slashes with `_`, cap at 120 chars; store in R2 under random UUID key `leave-attachments/{leaveOrGroupId}/{attachmentId}.{ext}`                                    | —                                                             |

### 3.2 Serving headers and audit logging

`GET /api/leaves/attachments/:attachmentId` verifies staff role and class scope (`admin`, `counselor`, in-scope `homeroom_teacher`, `headmaster`, `vice_headmaster`), then streams from R2 with:

| Header                    | Value                                                                                                                                                                            |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Type`            | Stored verified MIME type (never inferred from user filename)                                                                                                                    |
| `Cache-Control`           | `no-store` (prevents health documents remaining in shared school browser caches)                                                                                                 |
| `X-Content-Type-Options`  | `nosniff`                                                                                                                                                                        |
| `Content-Disposition`     | `inline; filename*=UTF-8''...` by default, or `attachment; filename*=UTF-8''...` when `?download=1`                                                                              |
| `Content-Security-Policy` | `sandbox; default-src 'none'; frame-ancestors 'self'` (for PDF iframe compatibility, fallback to `default-src 'none'; frame-ancestors 'self'` if browser PDF viewer requires it) |

Every authorized access writes an append-only document to `attachmentAccessLogs`:

- **Inline view:** logged with actor UID, name, IP, `attachmentId`, `leaveId`/`groupId`, `studentId`, `isDownload: false`, `createdAt`. Repeated inline views of the exact same `attachmentId` by the same `actorUid` within **10 minutes** are deduplicated (because browser PDF viewers issue multiple range/reload requests).
- **Download (`?download=1`):** **always logged** (`isDownload: true`), never deduplicated.

## 4. Public pages and zero-PII enforcement (`D-116`, `D-117`)

- **Strict allowlist serialization:** `GET /api/public/overview` and `GET /api/public/schedules` build responses via explicit Zod output schemas (`PublicOverviewSchema`, `PublicScheduleSchema`) that accept only school identity, published announcements, per-class numeric counts, and lesson schedule slots.
- **Zero-PII automated test gate:** Vitest tests for public routes must assert that student names, NISN, NIS, student photo keys, parent names, parent WhatsApp numbers, staff emails, and leave descriptions never appear anywhere in serialized JSON responses.
- **Caching & rate limits:** Public API responses return `Cache-Control: public, max-age=60, stale-while-revalidate=300` so high parent traffic during morning rush does not hammer Firestore. Apply IP-based rate limiting (`60 req/min/IP` on `/api/public/*`, returning `429` with `Retry-After`).
- **Announcement rendering:** Render announcement bodies as plain text with safe paragraph/line-break formatting (no `dangerouslySetInnerHTML`, no raw HTML injection).

## 5. Fonnte WhatsApp security (`D-106`)

- **Secret storage:** `FONNTE_API_TOKEN` lives only in Cloudflare Workers Secrets (production) and `.dev.vars` (local dev, gitignored). Document it in `.dev.vars.example` and `scripts/sync-cf-secrets.mjs`. Never store it in Firestore `settings/school` or expose it to React.
- **Minimal personal data sent externally:** Only the normalized `parentWhatsapp` number and the rendered short attendance notice are sent to `https://api.fonnte.com/send`. Never send NISN, student photos, addresses, or medical/sick-note details in WhatsApp messages (for `izin` event type, state only the general status `"Izin"`, `"Sakit"`, or `"Dispensasi"` and date range — never include the staff description or attachment link).
- **Failure isolation:** Outbox sends run asynchronously in the scheduled cron handler (or background `ctx.waitUntil` only for explicit admin test sends), with an 8-second `AbortSignal.timeout`. Fonnte downtime never fails QR scans or attendance writes.

## 6. Activity logging and privacy notices

Append-only `activityLogs` records security and administrative events (never containing passwords, session tokens, `FONNTE_API_TOKEN`, or file bytes):

- Authentication failures and lockouts (existing rate limiter extended to log events)
- Role changes, staff activation/deactivation, homeroom assignment changes
- Weekly schedule version creation, special schedule edits, today's arrival-hours override (`BR-JAM-06`), and scoped holiday changes
- Leave creation, verification, decision updates, and bulk Dispensasi group updates
- Exports containing student names (XLSX/PDF exports — logs report type, format, scope, date range, row count, and actor; never logs file contents)
- WhatsApp settings changes, template edits, and absent-notice hold release/cancel actions

`settings/school.privacyNoticeText` supplies an editable plain-Indonesian privacy notice displayed on `/login` and the public footer, informing staff and parents what student data is processed and who to contact at school.

## 7. Data retention policy (`D-118`)

Per **D-118** (replacing D-25's automatic 3-year record deletion when implemented):

| Data category                                                                                                                                                                                              | Retention rule                                                                                                    | Notes                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Live school data (students incl. inactive/graduated, classes, attendance entries, scan/manual/correction history, leave records, leave attachments, activity & attachment access logs)                     | **No automatic deletion** until the school adopts a written data-retention policy                                 | Deleting live historical records requires a future owner-approved policy and migration plan covering backups and audit integrity. |
| Derived daily summaries (`attendanceSummaries/{date}`)                                                                                                                                                     | Rebuildable cache; excluded from backups and cleared on restore                                                   | Not a system of record.                                                                                                           |
| Technical operational artifacts (`imports/` staging files, expired rate-limit counters, completed `syncSessions` older than 7 days, orphaned unreferenced R2 uploads older than 24 h, Worker console logs) | Cleaned automatically on short operational windows (24 h – 30 days)                                               | Contains no permanent school record.                                                                                              |
| R2 backup archives (`backups/`)                                                                                                                                                                            | Monthly backup archive rotation stays controlled separately by Admin policy; never deletes live Firestore records | Restore remains Admin-only with mandatory safety backup and school-name confirmation (D-59).                                      |
