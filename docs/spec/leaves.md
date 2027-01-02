# Leaves and Dispensasi

Students have no accounts (`D-102`). All leave requests arrive outside the app (paper letter, parent message, or direct report) and are entered and verified by authorized staff on `/leaves` (`src/shared/leaves.ts`, `src/worker/lib/leave-store.ts`, `src/worker/lib/leave-attachments.ts`).

Roles allowed to open `/leaves` (`viewLeaves`): `admin`, `counselor`, `homeroom_teacher` (assigned class only), `headmaster` (read-only), and `vice_headmaster` (read-only). `tu` and `duty_teacher` are denied.

## Leave rules (`IZN`)

- **`BR-IZN-01` (Three leave types):** `izin` (`Izin`), `sakit` (`Sakit`), and `dispensasi` (`Dispensasi` — official school duty, competition, or institutional activity). Stored daily entry statuses map to `excused`, `sick`, and `dispensasi` (`D-109`).
- **`BR-IZN-02` (Date range):** Each leave covers `[startDate, endDate]` (`startDate <= endDate`) inside the active school year (past, today, or future). Only effective school days for that student (`BR-KAL-05`) receive the status; holidays inside a range remain holidays.
- **`BR-IZN-03` (Direct approval and pending verification):** Authorized writers (`admin`, `counselor` school-wide, active `homeroom_teacher` for assigned class) enter a required description (`5–500` chars) and choose **Approve directly** (`approved` immediately, creator recorded as verifier) or **Save as pending** (`pending`, e.g., awaiting a doctor's note). Only `approved` records affect daily attendance (`BR-STS-02`).
- **`BR-IZN-04` (Bulk Dispensasi):** Authorized writers may create bulk `dispensasi` for up to 200 selected students, a whole class, or (for `admin`/`counselor` only) a whole grade. One `leaveRequests/{id}` document is created per student under a shared `leaveGroups/{groupId}` with optional shared attachments. Students with an overlapping `pending` or `approved` leave (`BR-IZN-05`) are skipped and reported in `skippedStudentIds` / `skippedDetails`.
- **`BR-IZN-05` (No overlapping active leave):** A student cannot have two `pending` or `approved` leave records covering any shared date. Overlapping single-student submissions are rejected with details of the existing record.
- **`BR-IZN-06` (Verification and decision changes):** Authorized writers in scope may approve a `pending` record, reject a `pending` record (mandatory note `5–500` chars), cancel an `approved` record, shorten an `approved` date range, or overturn `rejected` to `approved` (mandatory reason `5–500` chars). Concurrent verification uses a Firestore transaction (first commit wins). Bulk Dispensasi groups support group-wide cancel or shorten with one reason, writing per-student audit history and recomputing daily statuses (including promoting preserved `scanEvent` arrivals per `BR-STS-03`). To extend dates or change leave type, cancel the existing record and create a new one.
- **`BR-IZN-07` (Private R2 attachments):** Up to **3 optional files** per leave record (or shared across a bulk Dispensasi group). Allowed types: `JPG`, `PNG`, `WebP`, and `PDF`, maximum **10 MB** per file (`<= 24 MP` for images). Uploads check magic bytes (not filename extension) and strip EXIF/GPS metadata on images (client upright resize + metadata strip). Files live under private R2 prefix `leave-attachments/` and are served only through the Worker proxy (`GET /api/leaves/attachments/:attachmentId`) to `viewLeaves` roles within scope.
- **`BR-IZN-08` (Attachment access audit):** Every inline view and download logs actor UID, timestamp, IP address, `attachmentId`, leave/group ID, `studentId`, and `isDownload` to append-only `attachmentAccessLogs/{id}`. Repeated inline views of the same attachment by the same staff member within 10 minutes are deduplicated; downloads (`?download=1`) are always logged.

## Serving headers and security (`D-119`)

- Leave attachment responses set `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and strict CSP headers so health/leave files are never cached on shared school PCs.
- `leaveAttachmentIndex/{attachmentId}` maps each attachment ID to its owning leave or group, `classId`, `r2Key`, sanitized filename, and `mimeType`. Backup restore rebuilds this index automatically.
- Deleting an attachment (`DELETE /api/leaves/attachments/:attachmentId`) removes metadata, index entry, and R2 object and writes `activityLogs`.
