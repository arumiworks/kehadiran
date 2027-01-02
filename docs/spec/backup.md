# Backup and restore

Admin creates manual backups and restores from `/admin?tab=backups` (`src/worker/lib/backup-store.ts`, `src/worker/lib/restore-store.ts`). Automatic backup runs on the last day of each month at 22:00 WIB (`0 15 28-31 * *`, `D-55`).

**Live-data safety (`D-65`, `D-72`):** The owner restores live school data themselves. Agents must never run restore against live school data or use production Firebase, production R2, or a live snapshot in development/tests.

## Backup snapshots and status

- Each backup creates a manifest and JSON/CSV files under `backups/{backupId}/`. **CSV files are download-only and never a restore source.**
- Last backup time and result persist in R2 `backups/last-status.json` (`BACKUP_LAST_STATUS_KEY`) and display on the Admin **Cadangan data** tab.
- **Included Firestore data:** `settings/school` (incl. `privacyNoticeText`, `publicRecapEnabled`, `retentionPolicyStatus`, and WA flags), `schoolYears`, `weeklySchedules`, `specialSchedules`, `todayScheduleOverrides`, scoped `schoolDays`, `staff` (incl. `nip`), `staffUsernames`, `staffGoogleEmails`, `classes` (incl. normalized `grade`), `classAssignments`, `students` (incl. `parentWhatsapp`, `parentName`, `address`, `activePeriods`), `studentNisns`, `attendanceDays` entries + `changes`, `leaveRequests`, `leaveGroups`, `attachmentAccessLogs`, `activityLogs`, `flaggedScans`, `announcements`, `subjects`, `classSchedules`, `waTemplates`, `waOutbox`, and `waHolds` (preserving `unsyncedSessions` and `offlineScanners`).
- **Excluded derived/ephemeral data:** `attendanceSummaries` and `syncSessions` are excluded from backups.
- **Deduplicated R2 stores (`D-76`, `D-119`):**
  - Student photos copy into `backups/photo-store/{studentId}__{version}` referenced by `manifest.photoRefs`. If a student record has `photoUpdatedAt` whose photo object is missing from R2, the **snapshot** clears `photoUpdatedAt` without modifying the live Firestore record.
  - Leave attachments copy into `backups/leave-attachment-store/{attachmentId}` referenced by `manifest.leaveAttachmentRefs`.
- **Archive pruning (`D-53`, `D-118`):** Only R2 `backups/` archives older than **1,095 days** (`BACKUP_RETENTION_DAYS`) and unreferenced objects in `photo-store/` / `leave-attachment-store/` are pruned. Live Firestore records are never auto-deleted.

## Restore safety protocol (`D-59`, `D-126`)

1. **Preview & lock:** `GET /api/admin/backups/:backupId/restore-preview` summarizes document/file counts. Restore acquires `ops/restoreLock`, pausing write APIs (`409`) and causing all three Cron Triggers to exit cleanly.
2. **Pre-flight R2 check:** Restore verifies every referenced photo (`manifest.photoRefs` and legacy `backups/{id}/photos/`) and leave attachment (`manifest.leaveAttachmentRefs`) is readable **before** changing any live Firestore or R2 data. Missing files abort the restore cleanly.
3. **Safety backup & school-name gate:** Admin must type the current school name to unlock restore. The Worker creates a safety backup before writing.
4. **Full legacy parity:** Pre-P1 through pre-P7 backups restore safely with hydration defaults (missing `schoolYears`, schedules, `nip`, contact fields, `activePeriods`, `leave*`, `flaggedScans`, `announcements`, `subjects`, `classSchedules`, or `wa*` collections).
5. **Post-restore state:** Rebuilds `leaveAttachmentIndex`, deletes derived `attendanceSummaries`, forces `settings/school.waEnabled = false` so notices stay off after restore, and rewrites any restored `pending` or `sending` `waOutbox` item to `cancelled` (leaving `sent` intact).
6. **Honest error handling:** If a failure happens after writes start, restore attempts to roll back school data from the safety backup and reports honestly whether rollback succeeded or whether data may be incomplete (naming that safety backup).
