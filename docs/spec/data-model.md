# Data model and storage

Cloud Firestore Standard (`asia-southeast2` / `asia-southeast1`) accessed **exclusively** through the Worker REST client (`src/worker/lib/firestore.ts`) with a service account (`D-15`, `D-25`). `firestore.rules` closes direct browser reads/writes. Multi-document reads use `FirestoreClient.getDocuments` (`documents:batchGet`, chunks of `MAX_BATCH_GET_DOCUMENTS = 500`, concurrency `4`).

## Firestore collections

### School, calendar, and schedule

- `settings/school`: school name, address/city, `timezone` (default `Asia/Jakarta`), legacy `lateThresholdTime`, `academicYear`, `privacyNoticeText`, `publicRecapEnabled`, `retentionPolicyStatus: "hold_until_policy"` (`D-118`), and WhatsApp flags (`waEnabled`, `waDelayMinutes`, `waArrivalFloorPercent`).
- `schoolYears/{id}`: `name` (`"2026/2027"`), `startDate`, `endDate`, `oddSemesterStart`, `oddSemesterEnd`, `evenSemesterStart`, `evenSemesterEnd`, `isActive`.
- `schoolDays/{dateKey}`: school-wide closed/holiday/open-override records and `scopedHolidays` (`school`, `grade`, `class`) with `adminModified` protection for `arumiworks/kalender` imports.
- `weeklySchedules/{versionId}`: `effectiveFrom`, weekday definitions (`openScanTime`, `arrivalStartTime`, `lateToleranceMinutes`, `closeScanTime`, `isSchoolDay`), `note`, `createdBy`, `createdAt`.
- `specialSchedules/{id}`: `name`, `startDate`, `endDate`, 4-field arrival window, `opensNonSchoolDays`.
- `todayScheduleOverrides/{dateKey}`: same-day 4-field arrival window, mandatory `reason` (`5–255`), `actorUid`, `actorName`, `actorRole`, `updatedAt`.

### People and classes

- `staff/{uid}`: `uid`, `name`, `username`, optional `nip`, `allowedGoogleEmail`, `hasPassword`, `roles` (7 roles), `active`, `createdAt`, `updatedAt`.
- `staffUsernames/{username}` and `staffGoogleEmails/{email}`: private login lookup indexes mapping to `uid` (and `authEmail` for username sign-in).
- `classes/{id}`: classes for the active academic year with normalized numeric `grade` (`7`, `8`, `9`, or `null`).
- `classAssignments/{id}`: `staffUid`, `classId`, `className`, `academicYear`, `startDate`, `endDate`, `active`.
- `students/{id}` and `studentNisns/{nisn}`: `nisn`, `nis`, `fullName`, `classId`, `className`, `sex`, `birthDate`, `active`, optional `photoUpdatedAt`, `lastAttendanceDate`, optional `parentWhatsapp` (`628...`), `parentName`, `address`, and `activePeriods` (legacy docs without `activePeriods` hydrate from `active`).

### Attendance, leaves, and telemetry

- `attendanceDays/{dateKey}/entries/{studentId}`: one doc per student per day storing `status` (`present`, `late`, `excused`, `sick`, `dispensasi`, `absent`), `source` (`qr_scan`, `manual`, `correction`, `leave`, `auto_alfa`), arrival time, actor, class at recording time (`D-33`), optional `reason`/`reasonCode`/`reasonNote`, `scanEvent`, `manualEvent`, `correction`, `approvedLeaveId`, `approvedLeaveType`, `hasLeaveScanConflict`, `autoAlfaAt`, `serverReceivedAt`, `timeSource` (`"server"` | `"device"`).
- `attendanceDays/{dateKey}/entries/{studentId}/changes/{id}`: append-only audit trail for corrections, unrecorded absence writes, manual cancels, correction deletes, flagged-scan rejections, and arrival-hour overrides (written even when reverting to `belum_hadir`).
- `attendanceSummaries/{dateKey}`: derived per-class counts (incl. `dispensasi`, `belumHadir`, `effectiveSchoolStudents`, `isFinal`), `scopedClosedClasses`, and 10-minute arrival buckets shared by `/` and `/reports`. **Excluded from backups and deleted on restore.**
- `flaggedScans/{scanId}`: pending/resolved clock-drift QR scans (`|deviceClockOffsetMs| > 120_000`) reviewed by correction-authorized staff.
- `syncSessions/{uid}_{deviceId}`: ephemeral scanner heartbeat (`uid`, `staffName`, `deviceId`, `dateKey`, `lastSyncAt`, `pendingCount`, `clockOffsetMs`, optional `state: "open" | "closed"`). **Excluded from backups and restore.**
- `leaveRequests/{id}`: `studentId`, `nisn`, `studentName`, `classId`, `className`, `type` (`izin` | `sakit` | `dispensasi`), `startDate`, `endDate`, `description`, `status` (`pending` | `approved` | `rejected` | `cancelled`), optional `groupId`, `attachments`, verifier metadata, `decisionNote`, `history`.
- `leaveGroups/{groupId}`: bulk `dispensasi` metadata (`scope`: `students` | `class` | `grade`, range, `description`, `studentCount`, `skippedStudentIds`, `skippedDetails`, `sharedAttachments`).
- `leaveAttachmentIndex/{attachmentId}`: lookup index mapping `attachmentId` to leave/group, `classId`, `r2Key`, sanitized filename, and `mimeType` (rebuilt on restore).
- `attachmentAccessLogs/{id}`: append-only log of leave attachment views/downloads (10-min inline dedup per staff member; downloads always logged).
- `activityLogs/{id}`: append-only best-effort audit trail for schedule/override/calendar/announcement/subject/class-schedule/leave/WhatsApp mutations and student-named report exports (`export_report`, secrets redacted).

### Public info, WhatsApp, and operations

- `announcements/{id}`: `title`, plain-text `body`, `isPublished`, optional `publishStartAt`/`publishEndAt`, author/timestamps.
- `subjects/{id}`: unique uppercase `code`, `name`, `isActive`, timestamps.
- `classSchedules/{classId}`: `slots` (`dayOfWeek` `1..6`, `period`, `startTime`, `endTime`, `subjectId`, optional `teacherName`/`room`), `updatedAt`, `updatedBy`.
- `waTemplates/{eventType}`: 4 event templates (`scan_masuk` default on; `terlambat`, `tidak_hadir`, `izin` default off).
- `waOutbox/{id}`: idempotent outbound queue (`dateKey`, `studentId`, `eventType`, `recipientPhone`, `messageBody`, `status`: `pending` | `sending` | `sent` | `failed` | `uncertain` | `cancelled`, `attempts`, `claimedAt`, `nextAttemptAt`, `sentAt`, `providerMessageId`, `lastError`).
- `waHolds/{dateKey}_tidak_hadir`: `status` (`held` | `released` | `cancelled`), `reason` (`below_floor` | `unsynced_scanner` | `offline_scanner`), `recordedPercent`, `unsyncedSessions`, `offlineScanners`, `decidedBy`, `decidedAt`.
- `ops/restoreLock`: active lock document checked by API writes and all three Cron Triggers.

## Private R2 bucket (`STORAGE`)

One private R2 bucket per environment, served exclusively through the Worker:

- `school-assets/` — school logos (publicly cached, admin `PUT <= 2 MB`).
- `students/` — uploaded student photos (any signed-in staff reads; TU/admin writes).
- `leave-attachments/` — private leave/sick/Dispensasi files (`Cache-Control: no-store`, strict CSP, access-logged).
- `imports/` — staged TU student XLSX preview JSON (`imports/{importId}.json`).
- `exports/` — optional archives of downloaded XLSX, PDF, and JPG flyer files.
- `backups/` — backup manifests, JSON/CSV snapshots, and `backups/last-status.json`.
- `backups/photo-store/` — deduplicated student photo blobs (`{studentId}__{version}`).
- `backups/leave-attachment-store/` — deduplicated leave attachment blobs (`{attachmentId}`).

QR cards are generated in the browser and never stored in R2.

## Retention (`D-118`, replaces `D-25` deletion)

- `settings/school.retentionPolicyStatus` stays `"hold_until_policy"`.
- No scheduled job auto-deletes live Firestore school, attendance, leave, or audit records until a written school retention policy is adopted.
- Only R2 `backups/` archives (and unreferenced backup store blobs) older than **1,095 days** (`BACKUP_RETENTION_DAYS`) are pruned. Retention of `waOutbox` message text and parent phone numbers awaits an owner decision (`OWN-04`).
