import {
  type BackupCounts,
  type BackupRestorePreview,
  type BackupRestoreResponse,
  type BackupSummary,
  manualBackupId,
  normalizeEmail,
} from "../../shared/domain.ts";
import type { LeaveAttachment, LeaveAttachmentMime } from "../../shared/leaves.ts";
import { clearDashboardSummaryCache } from "./attendance-summary.ts";
import {
  BACKUP_STORAGE_UNAVAILABLE_MESSAGE,
  type BackupActor,
  type BackupStorage,
  collectSchoolBackupSnapshot,
  createManualBackup,
  readBackupManifest,
  readBackupSnapshot,
  type SchoolBackupSnapshot,
} from "./backup-store.ts";
import type { FirestoreClient } from "./firestore.ts";
import type { LeaveAttachmentIndexDoc } from "./leave-attachments.ts";
import { buildR2Key, deleteR2Keys, getCacheControlForPrefix, listR2Keys } from "./r2.ts";
import {
  acquireRestoreLock,
  isRestoreInProgress,
  RESTORE_IN_PROGRESS_MESSAGE,
  releaseRestoreLock,
} from "./restore-lock.ts";
import { hydrateSchoolSettings, loadSchoolSettings } from "./school-data.ts";
import { chunkArray } from "./student-store.ts";

const WRITE_CHUNK_SIZE = 40;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const STUDENT_PHOTO_PREFIX = "students/";
const LEAVE_ATTACHMENT_PREFIX = "leave-attachments/";

const RESTORE_COLLECTIONS = [
  "schoolDays",
  "schoolYears",
  "weeklySchedules",
  "specialSchedules",
  "todayScheduleOverrides",
  "leaveRequests",
  "leaveGroups",
  "leaveAttachmentIndex",
  "attachmentAccessLogs",
  "activityLogs",
  "flaggedScans",
  "announcements",
  "subjects",
  "classSchedules",
  "waTemplates",
  "waOutbox",
  "waHolds",
  "staff",
  "staffUsernames",
  "staffGoogleEmails",
  "classes",
  "classAssignments",
  "students",
  "studentNisns",
] as const;

export type RestoreErrorStatus = 400 | 404 | 409 | 503;

export class RestoreError extends Error {
  status: RestoreErrorStatus;

  constructor(message: string, status: RestoreErrorStatus) {
    super(message);
    this.name = "RestoreError";
    this.status = status;
  }
}

type SnapshotDoc = Record<string, unknown> & { id: string };

type RestoreWrite = {
  path: string;
  data: Record<string, unknown>;
};

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

function asDocArray(value: unknown): SnapshotDoc[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const docs: SnapshotDoc[] = [];
  for (const item of value) {
    const record = asRecord(item);
    const id = typeof record.id === "string" ? record.id.trim() : "";
    if (!id) {
      continue;
    }
    docs.push({ ...record, id });
  }
  return docs;
}

function stripSnapshotMeta(doc: SnapshotDoc): Record<string, unknown> {
  const { id: _id, entries: _entries, changes: _changes, ...rest } = doc;
  return rest;
}

function parseSnapshot(raw: Partial<SchoolBackupSnapshot> | null): SchoolBackupSnapshot {
  if (!raw || typeof raw !== "object") {
    throw new RestoreError(
      "Berkas cadangan tidak dapat dibaca. Pilih cadangan lain, lalu coba lagi.",
      400,
    );
  }

  const settings = asRecord(raw.settings);
  const attendanceDays = asDocArray(raw.attendanceDays).map((day) => {
    const entries = asDocArray(day.entries).map((entry) => ({
      ...entry,
      changes: asDocArray(entry.changes),
    }));
    return { ...day, entries };
  });

  return {
    settings: {
      school: settings.school ? asRecord(settings.school) : null,
      bootstrap: settings.bootstrap ? asRecord(settings.bootstrap) : null,
    },
    schoolDays: asDocArray(raw.schoolDays),
    schoolYears: asDocArray(raw.schoolYears),
    weeklySchedules: asDocArray(raw.weeklySchedules),
    specialSchedules: asDocArray(raw.specialSchedules),
    todayScheduleOverrides: asDocArray(raw.todayScheduleOverrides),
    leaveRequests: asDocArray(raw.leaveRequests),
    leaveGroups: asDocArray(raw.leaveGroups),
    attachmentAccessLogs: asDocArray(raw.attachmentAccessLogs),
    activityLogs: asDocArray(raw.activityLogs),
    flaggedScans: asDocArray(raw.flaggedScans),
    announcements: asDocArray(raw.announcements),
    subjects: asDocArray(raw.subjects),
    classSchedules: asDocArray(raw.classSchedules),
    waTemplates: asDocArray(raw.waTemplates),
    waOutbox: asDocArray(raw.waOutbox),
    waHolds: asDocArray(raw.waHolds),
    staff: asDocArray(raw.staff),
    staffUsernames: asDocArray(raw.staffUsernames),
    classes: asDocArray(raw.classes),
    classAssignments: asDocArray(raw.classAssignments),
    students: asDocArray(raw.students),
    studentNisns: asDocArray(raw.studentNisns),
    staffGoogleEmails: asDocArray(raw.staffGoogleEmails),
    attendanceDays,
  };
}

function countsFromSnapshot(
  snapshot: SchoolBackupSnapshot,
  photos = 0,
  leaveAttachments = 0,
): BackupCounts {
  let attendanceEntries = 0;
  let attendanceChanges = 0;
  for (const day of snapshot.attendanceDays) {
    attendanceEntries += day.entries.length;
    for (const entry of day.entries) {
      attendanceChanges += entry.changes.length;
    }
  }

  return {
    staff: snapshot.staff.length,
    students: snapshot.students.length,
    classes: snapshot.classes.length,
    classAssignments: snapshot.classAssignments.length,
    holidays: snapshot.schoolDays.filter((day) => day.type === "holiday").length,
    schoolYears: snapshot.schoolYears.length,
    weeklySchedules: snapshot.weeklySchedules.length,
    specialSchedules: snapshot.specialSchedules.length,
    todayScheduleOverrides: snapshot.todayScheduleOverrides.length,
    leaveRequests: snapshot.leaveRequests.length,
    leaveGroups: snapshot.leaveGroups.length,
    attachmentAccessLogs: snapshot.attachmentAccessLogs.length,
    leaveAttachments,
    flaggedScans: snapshot.flaggedScans.length,
    announcements: snapshot.announcements.length,
    subjects: snapshot.subjects.length,
    classSchedules: snapshot.classSchedules.length,
    waTemplates: snapshot.waTemplates.length,
    waOutbox: snapshot.waOutbox.length,
    waHolds: snapshot.waHolds.length,
    attendanceEntries,
    attendanceChanges,
    photos,
  };
}

function staffIsActiveAdmin(doc: SnapshotDoc): boolean {
  const roles = Array.isArray(doc.roles) ? doc.roles.map((role) => String(role)) : [];
  return doc.active !== false && roles.includes("admin");
}

function restoredGoogleEmailIndex(staff: readonly SnapshotDoc[], nowIso: string): SnapshotDoc[] {
  const docs: SnapshotDoc[] = [];
  const seen = new Set<string>();
  for (const person of staff) {
    const rawEmail =
      typeof person.allowedGoogleEmail === "string" ? person.allowedGoogleEmail.trim() : "";
    if (!rawEmail) {
      continue;
    }
    const email = normalizeEmail(rawEmail);
    if (!email || seen.has(email)) {
      continue;
    }
    seen.add(email);
    docs.push({
      id: email,
      uid: typeof person.uid === "string" && person.uid ? person.uid : person.id,
      email,
      updatedAt: nowIso,
    });
  }
  return docs;
}

async function loadStoredBackup(options: {
  storage: BackupStorage;
  backupId: string;
}): Promise<{ manifest: BackupSummary; snapshot: SchoolBackupSnapshot }> {
  const manifest = await readBackupManifest(options.storage, options.backupId);
  if (!manifest) {
    throw new RestoreError("Cadangan tidak ditemukan.", 404);
  }

  const snapshot = parseSnapshot(await readBackupSnapshot(options.storage, options.backupId));
  return { manifest, snapshot };
}

async function writeDocsInChunks(
  firestore: FirestoreClient,
  writes: readonly RestoreWrite[],
): Promise<void> {
  for (const batch of chunkArray(writes, WRITE_CHUNK_SIZE)) {
    await Promise.all(batch.map((write) => firestore.setDocument(write.path, write.data)));
  }
}

async function deletePathsInChunks(
  firestore: FirestoreClient,
  paths: readonly string[],
): Promise<void> {
  for (const batch of chunkArray(paths, WRITE_CHUNK_SIZE)) {
    await Promise.all(batch.map((path) => firestore.deleteDocument(path)));
  }
}

async function queryCollection(
  firestore: FirestoreClient,
  collectionId: string,
  parentPath?: string,
): Promise<Array<{ id: string; path: string }>> {
  return firestore.runQuery({ from: [{ collectionId }] }, parentPath);
}

async function queryCollectionGroup(
  firestore: FirestoreClient,
  collectionId: string,
): Promise<Array<{ id: string; path: string }>> {
  return firestore.runQuery({
    from: [{ collectionId, allDescendants: true }],
  });
}

function collectSnapshotWrites(
  snapshot: SchoolBackupSnapshot,
  nowIso: string,
): {
  writes: RestoreWrite[];
  keepPaths: Set<string>;
} {
  const writes: RestoreWrite[] = [];
  const keepPaths = new Set<string>();

  const remember = (path: string, data: Record<string, unknown>) => {
    writes.push({ path, data });
    keepPaths.add(path);
  };

  if (snapshot.settings.school) {
    const hydratedSchool = hydrateSchoolSettings({
      exists: true,
      data: snapshot.settings.school,
    });
    remember("settings/school", {
      ...snapshot.settings.school,
      ...hydratedSchool,
      waEnabled: false,
    });
  }
  if (snapshot.settings.bootstrap) {
    remember("settings/bootstrap", snapshot.settings.bootstrap);
  }

  for (const day of snapshot.schoolDays) {
    remember(`schoolDays/${day.id}`, stripSnapshotMeta(day));
  }
  for (const schoolYear of snapshot.schoolYears) {
    remember(`schoolYears/${schoolYear.id}`, {
      ...stripSnapshotMeta(schoolYear),
      id: schoolYear.id,
    });
  }
  for (const weekly of snapshot.weeklySchedules) {
    remember(`weeklySchedules/${weekly.id}`, {
      ...stripSnapshotMeta(weekly),
      id: weekly.id,
    });
  }
  for (const special of snapshot.specialSchedules) {
    remember(`specialSchedules/${special.id}`, {
      ...stripSnapshotMeta(special),
      id: special.id,
    });
  }
  for (const override of snapshot.todayScheduleOverrides) {
    remember(`todayScheduleOverrides/${override.id}`, stripSnapshotMeta(override));
  }
  for (const leave of snapshot.leaveRequests) {
    remember(`leaveRequests/${leave.id}`, {
      ...stripSnapshotMeta(leave),
      id: leave.id,
    });
    const attachments = Array.isArray(leave.attachments)
      ? (leave.attachments as LeaveAttachment[])
      : [];
    for (const att of attachments) {
      if (!att?.id || !att?.r2Key) {
        continue;
      }
      const indexDoc: LeaveAttachmentIndexDoc = {
        attachmentId: att.id,
        ownerType: "leave",
        ownerId: leave.id,
        leaveId: leave.id,
        groupId: typeof leave.groupId === "string" && leave.groupId ? leave.groupId : null,
        studentId: typeof leave.studentId === "string" ? leave.studentId : null,
        classId: typeof leave.classId === "string" ? leave.classId : null,
        className: typeof leave.className === "string" ? leave.className : null,
        academicYear: typeof leave.academicYear === "string" ? leave.academicYear : "",
        r2Key: att.r2Key,
        originalName: att.originalName,
        mimeType: att.mimeType as LeaveAttachmentMime,
        sizeBytes: att.sizeBytes,
        uploadedBy: att.uploadedBy,
        uploadedByName: att.uploadedByName,
        uploadedAt: att.uploadedAt,
      };
      remember(`leaveAttachmentIndex/${att.id}`, indexDoc as unknown as Record<string, unknown>);
    }
  }
  for (const group of snapshot.leaveGroups) {
    remember(`leaveGroups/${group.id}`, {
      ...stripSnapshotMeta(group),
      id: group.id,
    });
    const sharedAttachments = Array.isArray(group.sharedAttachments)
      ? (group.sharedAttachments as LeaveAttachment[])
      : [];
    for (const att of sharedAttachments) {
      if (!att?.id || !att?.r2Key) {
        continue;
      }
      const indexDoc: LeaveAttachmentIndexDoc = {
        attachmentId: att.id,
        ownerType: "group",
        ownerId: group.id,
        leaveId: null,
        groupId: group.id,
        studentId: null,
        classId: typeof group.classId === "string" && group.classId ? group.classId : null,
        className: typeof group.className === "string" && group.className ? group.className : null,
        academicYear: typeof group.academicYear === "string" ? group.academicYear : "",
        r2Key: att.r2Key,
        originalName: att.originalName,
        mimeType: att.mimeType as LeaveAttachmentMime,
        sizeBytes: att.sizeBytes,
        uploadedBy: att.uploadedBy,
        uploadedByName: att.uploadedByName,
        uploadedAt: att.uploadedAt,
      };
      remember(`leaveAttachmentIndex/${att.id}`, indexDoc as unknown as Record<string, unknown>);
    }
  }
  for (const accessLog of snapshot.attachmentAccessLogs) {
    remember(`attachmentAccessLogs/${accessLog.id}`, {
      ...stripSnapshotMeta(accessLog),
      id: accessLog.id,
    });
  }
  for (const activity of snapshot.activityLogs) {
    remember(`activityLogs/${activity.id}`, {
      ...stripSnapshotMeta(activity),
      id: activity.id,
    });
  }
  for (const flagged of snapshot.flaggedScans) {
    remember(`flaggedScans/${flagged.id}`, {
      ...stripSnapshotMeta(flagged),
      id: flagged.id,
    });
  }
  for (const announcement of snapshot.announcements) {
    remember(`announcements/${announcement.id}`, {
      ...stripSnapshotMeta(announcement),
      id: announcement.id,
    });
  }
  for (const subject of snapshot.subjects) {
    remember(`subjects/${subject.id}`, {
      ...stripSnapshotMeta(subject),
      id: subject.id,
    });
  }
  for (const classSchedule of snapshot.classSchedules) {
    remember(`classSchedules/${classSchedule.id}`, {
      ...stripSnapshotMeta(classSchedule),
      classId:
        typeof classSchedule.classId === "string" && classSchedule.classId
          ? classSchedule.classId
          : classSchedule.id,
    });
  }
  for (const template of snapshot.waTemplates) {
    remember(`waTemplates/${template.id}`, stripSnapshotMeta(template));
  }
  for (const outbox of snapshot.waOutbox) {
    const cleaned = stripSnapshotMeta(outbox);
    const status = cleaned.status;
    if (status === "pending" || status === "sending") {
      remember(`waOutbox/${outbox.id}`, {
        ...cleaned,
        id: outbox.id,
        status: "cancelled",
        nextAttemptAt: null,
        lastError: "Dibatalkan otomatis setelah pemulihan cadangan.",
        updatedAt: nowIso,
      });
    } else {
      remember(`waOutbox/${outbox.id}`, {
        ...cleaned,
        id: outbox.id,
      });
    }
  }
  for (const hold of snapshot.waHolds) {
    remember(`waHolds/${hold.id}`, {
      ...stripSnapshotMeta(hold),
      id: hold.id,
    });
  }
  for (const person of snapshot.staff) {
    remember(`staff/${person.id}`, stripSnapshotMeta(person));
  }
  for (const username of snapshot.staffUsernames) {
    remember(`staffUsernames/${username.id}`, stripSnapshotMeta(username));
  }
  for (const schoolClass of snapshot.classes) {
    remember(`classes/${schoolClass.id}`, stripSnapshotMeta(schoolClass));
  }
  for (const assignment of snapshot.classAssignments) {
    remember(`classAssignments/${assignment.id}`, stripSnapshotMeta(assignment));
  }
  for (const student of snapshot.students) {
    remember(`students/${student.id}`, stripSnapshotMeta(student));
  }
  for (const nisn of snapshot.studentNisns) {
    remember(`studentNisns/${nisn.id}`, stripSnapshotMeta(nisn));
  }

  for (const emailDoc of restoredGoogleEmailIndex(snapshot.staff, nowIso)) {
    remember(`staffGoogleEmails/${emailDoc.id}`, stripSnapshotMeta(emailDoc));
  }

  for (const day of snapshot.attendanceDays) {
    const dateKey =
      typeof day.dateKey === "string" && DATE_KEY_PATTERN.test(day.dateKey) ? day.dateKey : day.id;
    if (!DATE_KEY_PATTERN.test(dateKey)) {
      continue;
    }
    remember(`attendanceDays/${dateKey}`, {
      ...stripSnapshotMeta(day),
      dateKey,
    });
    for (const entry of day.entries) {
      const entryPath = `attendanceDays/${dateKey}/entries/${entry.id}`;
      remember(entryPath, {
        ...stripSnapshotMeta(entry),
        id: entry.id,
      });
      for (const change of entry.changes) {
        remember(`${entryPath}/changes/${change.id}`, stripSnapshotMeta(change));
      }
    }
  }

  return { writes, keepPaths };
}

async function listLiveAttendancePaths(firestore: FirestoreClient): Promise<string[]> {
  const paths = new Set<string>();
  const dayRows = await queryCollection(firestore, "attendanceDays");
  for (const day of dayRows) {
    paths.add(day.path);
    const entryRows = await queryCollection(firestore, "entries", day.path);
    for (const entry of entryRows) {
      paths.add(entry.path);
      const changeRows = await queryCollection(firestore, "changes", entry.path);
      for (const change of changeRows) {
        paths.add(change.path);
      }
    }
  }

  const groupedEntries = await queryCollectionGroup(firestore, "entries");
  for (const entry of groupedEntries) {
    if (!entry.path.startsWith("attendanceDays/")) {
      continue;
    }
    paths.add(entry.path);
    const dateKey = entry.path.split("/")[1];
    if (dateKey && DATE_KEY_PATTERN.test(dateKey)) {
      paths.add(`attendanceDays/${dateKey}`);
    }
    const changeRows = await queryCollection(firestore, "changes", entry.path);
    for (const change of changeRows) {
      paths.add(change.path);
    }
  }

  const groupedChanges = await queryCollectionGroup(firestore, "changes");
  for (const change of groupedChanges) {
    if (change.path.startsWith("attendanceDays/")) {
      paths.add(change.path);
    }
  }

  return Array.from(paths);
}

async function deleteLiveDocsMissingFromSnapshot(
  firestore: FirestoreClient,
  keepPaths: ReadonlySet<string>,
): Promise<void> {
  const stalePaths: string[] = [];

  for (const collectionId of RESTORE_COLLECTIONS) {
    const rows = await queryCollection(firestore, collectionId);
    for (const row of rows) {
      if (!keepPaths.has(row.path)) {
        stalePaths.push(row.path);
      }
    }
  }

  const attendancePaths = await listLiveAttendancePaths(firestore);
  for (const path of attendancePaths) {
    if (!keepPaths.has(path)) {
      stalePaths.push(path);
    }
  }

  const summaryRows = await queryCollection(firestore, "attendanceSummaries");
  for (const row of summaryRows) {
    stalePaths.push(row.path);
  }

  stalePaths.sort((left, right) => right.split("/").length - left.split("/").length);
  await deletePathsInChunks(firestore, stalePaths);
  clearDashboardSummaryCache();
}

function studentIdFromPhotoKey(key: string, prefix: string): string | null {
  if (!key.startsWith(prefix)) {
    return null;
  }
  const studentId = key.slice(prefix.length);
  if (!studentId || studentId.includes("/")) {
    return null;
  }
  return studentId;
}

async function resolveBackupPhotoRefs(options: {
  storage: BackupStorage;
  backupId: string;
  manifest: BackupSummary;
}): Promise<Array<{ studentId: string; key: string }>> {
  if (options.manifest.photoRefs !== undefined) {
    return options.manifest.photoRefs.map((ref) => ({
      studentId: ref.studentId,
      key: ref.key,
    }));
  }

  const backupPrefix = `backups/${options.backupId}/photos/`;
  const backupKeys = await listR2Keys(options.storage, backupPrefix);
  const refs: Array<{ studentId: string; key: string }> = [];
  for (const backupKey of backupKeys) {
    const studentId = studentIdFromPhotoKey(backupKey, backupPrefix);
    if (studentId) {
      refs.push({ studentId, key: backupKey });
    }
  }
  return refs;
}

const RESTORE_PHOTOS_MISSING_MESSAGE =
  "Foto di cadangan tidak lengkap. Pemulihan dibatalkan. Data sekolah tidak diubah.";

function restoreRolledBackMessage(safetyBackupId: string): string {
  return `Pemulihan gagal. Data sekolah dikembalikan dari cadangan pengaman ${safetyBackupId}.`;
}

function restoreIncompleteMessage(safetyBackupId: string): string {
  return (
    "Pemulihan gagal. Data sekolah mungkin belum lengkap. " +
    `Pulihkan cadangan pengaman ${safetyBackupId}.`
  );
}

async function loadReadableBackupPhotoRefs(options: {
  storage: BackupStorage;
  backupId: string;
  manifest: BackupSummary;
}): Promise<Array<{ studentId: string; key: string }>> {
  const photoRefs = await resolveBackupPhotoRefs(options);
  for (const ref of photoRefs) {
    const object = await options.storage.get(ref.key);
    if (!object) {
      throw new RestoreError(RESTORE_PHOTOS_MISSING_MESSAGE, 400);
    }
    try {
      await object.arrayBuffer();
    } catch {
      throw new RestoreError(RESTORE_PHOTOS_MISSING_MESSAGE, 400);
    }
  }
  return photoRefs;
}

const RESTORE_LEAVE_ATTACHMENTS_MISSING_MESSAGE =
  "Lampiran izin di cadangan tidak lengkap. Pemulihan dibatalkan. Data sekolah tidak diubah.";

async function loadReadableBackupLeaveAttachmentRefs(options: {
  storage: BackupStorage;
  manifest: BackupSummary;
}): Promise<
  Array<{ attachmentId: string; r2Key: string; backupKey: string; contentType: string }>
> {
  const refs = options.manifest.leaveAttachmentRefs ?? [];
  for (const ref of refs) {
    const object = await options.storage.get(ref.backupKey);
    if (!object) {
      throw new RestoreError(RESTORE_LEAVE_ATTACHMENTS_MISSING_MESSAGE, 400);
    }
    try {
      await object.arrayBuffer();
    } catch {
      throw new RestoreError(RESTORE_LEAVE_ATTACHMENTS_MISSING_MESSAGE, 400);
    }
  }
  return refs;
}

async function restoreStudentPhotos(
  storage: BackupStorage,
  photoRefs: ReadonlyArray<{ studentId: string; key: string }>,
): Promise<number> {
  const restoredIds = new Set<string>();

  for (const ref of photoRefs) {
    const object = await storage.get(ref.key);
    if (!object) {
      throw new Error(`Berkas foto cadangan hilang saat pemulihan: ${ref.studentId}`);
    }
    const body = await object.arrayBuffer();
    await storage.put(buildR2Key("students", ref.studentId), body, {
      httpMetadata: {
        contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
        cacheControl: getCacheControlForPrefix("students"),
      },
    });
    restoredIds.add(ref.studentId);
  }

  const liveKeys = await listR2Keys(storage, STUDENT_PHOTO_PREFIX);
  const staleKeys = liveKeys.filter((key) => {
    const studentId = studentIdFromPhotoKey(key, STUDENT_PHOTO_PREFIX);
    return Boolean(studentId && !restoredIds.has(studentId));
  });
  await deleteR2Keys(storage, staleKeys);
  return restoredIds.size;
}

async function restoreLeaveAttachments(
  storage: BackupStorage,
  refs: ReadonlyArray<{
    attachmentId: string;
    r2Key: string;
    backupKey: string;
    contentType: string;
  }>,
): Promise<number> {
  const restoredKeys = new Set<string>();

  for (const ref of refs) {
    const object = await storage.get(ref.backupKey);
    if (!object) {
      throw new Error(`Berkas lampiran izin cadangan hilang saat pemulihan: ${ref.attachmentId}`);
    }
    const body = await object.arrayBuffer();
    await storage.put(ref.r2Key, body, {
      httpMetadata: {
        contentType:
          ref.contentType || object.httpMetadata?.contentType || "application/octet-stream",
        cacheControl: "no-store",
      },
    });
    restoredKeys.add(ref.r2Key);
  }

  const liveKeys = await listR2Keys(storage, LEAVE_ATTACHMENT_PREFIX);
  const staleKeys = liveKeys.filter((key) => !restoredKeys.has(key));
  await deleteR2Keys(storage, staleKeys);
  return restoredKeys.size;
}

async function applyRestoredSchoolData(options: {
  firestore: FirestoreClient;
  storage: BackupStorage;
  snapshot: SchoolBackupSnapshot;
  photoRefs: ReadonlyArray<{ studentId: string; key: string }>;
  leaveAttachmentRefs: ReadonlyArray<{
    attachmentId: string;
    r2Key: string;
    backupKey: string;
    contentType: string;
  }>;
  nowIso: string;
}): Promise<{ photoCount: number; leaveAttachmentCount: number }> {
  const { writes, keepPaths } = collectSnapshotWrites(options.snapshot, options.nowIso);
  await writeDocsInChunks(options.firestore, writes);
  await deleteLiveDocsMissingFromSnapshot(options.firestore, keepPaths);
  const [photoCount, leaveAttachmentCount] = await Promise.all([
    restoreStudentPhotos(options.storage, options.photoRefs),
    restoreLeaveAttachments(options.storage, options.leaveAttachmentRefs),
  ]);
  return { photoCount, leaveAttachmentCount };
}

async function rollbackToSafetyBackup(options: {
  firestore: FirestoreClient;
  storage: BackupStorage;
  safetyBackupId: string;
  nowIso: string;
}): Promise<never> {
  try {
    const loaded = await loadStoredBackup({
      storage: options.storage,
      backupId: options.safetyBackupId,
    });
    const [photoRefs, leaveAttachmentRefs] = await Promise.all([
      loadReadableBackupPhotoRefs({
        storage: options.storage,
        backupId: options.safetyBackupId,
        manifest: loaded.manifest,
      }),
      loadReadableBackupLeaveAttachmentRefs({
        storage: options.storage,
        manifest: loaded.manifest,
      }),
    ]);
    await applyRestoredSchoolData({
      firestore: options.firestore,
      storage: options.storage,
      snapshot: loaded.snapshot,
      photoRefs,
      leaveAttachmentRefs,
      nowIso: options.nowIso,
    });
  } catch (error) {
    console.error("Safety backup rollback failed:", error);
    throw new RestoreError(restoreIncompleteMessage(options.safetyBackupId), 503);
  }

  throw new RestoreError(restoreRolledBackMessage(options.safetyBackupId), 503);
}

function nextSafetyBackupNow(now: Date, backupId: string): Date {
  if (manualBackupId(now) !== backupId) {
    return now;
  }
  return new Date(now.getTime() + 1000);
}

export async function previewBackupRestore(options: {
  firestore: FirestoreClient;
  storage: BackupStorage;
  backupId: string;
}): Promise<BackupRestorePreview> {
  const { manifest, snapshot } = await loadStoredBackup(options);
  const settings = await loadSchoolSettings(options.firestore);
  const current = await collectSchoolBackupSnapshot(options.firestore);
  const [backupPhotoRefs, livePhotoKeys, liveLeaveAttachmentKeys] = await Promise.all([
    resolveBackupPhotoRefs({ storage: options.storage, backupId: options.backupId, manifest }),
    listR2Keys(options.storage, STUDENT_PHOTO_PREFIX),
    listR2Keys(options.storage, LEAVE_ATTACHMENT_PREFIX),
  ]);
  const livePhotoCount = livePhotoKeys.filter((key) =>
    Boolean(studentIdFromPhotoKey(key, STUDENT_PHOTO_PREFIX)),
  ).length;
  const backupLeaveAttachmentCount = manifest.leaveAttachmentRefs?.length ?? 0;

  return {
    backup: manifest,
    schoolName: settings.schoolName,
    confirmationLabel: "Ketik nama sekolah saat ini untuk mengonfirmasi pemulihan.",
    currentCounts: {
      ...current.counts,
      photos: livePhotoCount,
      leaveAttachments: liveLeaveAttachmentKeys.length,
    },
    backupCounts: {
      ...manifest.counts,
      ...countsFromSnapshot(snapshot, backupPhotoRefs.length, backupLeaveAttachmentCount),
    },
    warning:
      "Sistem membuat cadangan pengaman lebih dulu. Jika cadangan pengaman gagal, pemulihan dibatalkan.",
  };
}

export async function restoreBackupSnapshot(options: {
  firestore: FirestoreClient;
  storage: BackupStorage | null;
  backupId: string;
  confirmation: string;
  actor: BackupActor;
  now?: Date;
}): Promise<BackupRestoreResponse> {
  if (!options.storage) {
    throw new RestoreError(BACKUP_STORAGE_UNAVAILABLE_MESSAGE, 503);
  }

  const { manifest, snapshot } = await loadStoredBackup({
    storage: options.storage,
    backupId: options.backupId,
  });

  const settings = await loadSchoolSettings(options.firestore);
  if (options.confirmation.trim() !== settings.schoolName.trim()) {
    throw new RestoreError(
      "Nama sekolah tidak cocok. Ketik nama sekolah saat ini dengan tepat, lalu coba lagi.",
      400,
    );
  }

  if (!snapshot.staff.some(staffIsActiveAdmin)) {
    throw new RestoreError(
      "Cadangan ini tidak menyisakan admin aktif. Pemulihan dibatalkan agar sekolah tetap punya admin. Pilih cadangan lain.",
      400,
    );
  }

  if (await isRestoreInProgress(options.firestore)) {
    throw new RestoreError(RESTORE_IN_PROGRESS_MESSAGE, 409);
  }

  const now = options.now ?? new Date();
  try {
    await acquireRestoreLock(options.firestore, {
      active: true,
      backupId: options.backupId,
      actorUid: options.actor.uid,
      startedAt: now.toISOString(),
    });
  } catch {
    throw new RestoreError(RESTORE_IN_PROGRESS_MESSAGE, 409);
  }

  try {
    let safetyBackupId: string;
    try {
      const safety = await createManualBackup({
        firestore: options.firestore,
        storage: options.storage,
        actor: options.actor,
        now: nextSafetyBackupNow(now, options.backupId),
      });
      safetyBackupId = safety.backup.id;
    } catch {
      throw new RestoreError(
        "Cadangan pengaman gagal dibuat. Pemulihan dibatalkan. Data sekolah tidak diubah.",
        503,
      );
    }

    const nowIso = now.toISOString();
    const [photoRefs, leaveAttachmentRefs] = await Promise.all([
      loadReadableBackupPhotoRefs({
        storage: options.storage,
        backupId: options.backupId,
        manifest,
      }),
      loadReadableBackupLeaveAttachmentRefs({
        storage: options.storage,
        manifest,
      }),
    ]);

    let appliedCounts: { photoCount: number; leaveAttachmentCount: number };
    try {
      appliedCounts = await applyRestoredSchoolData({
        firestore: options.firestore,
        storage: options.storage,
        snapshot,
        photoRefs,
        leaveAttachmentRefs,
        nowIso,
      });
    } catch (error) {
      console.error("Restore failed after school data writes started:", error);
      throw await rollbackToSafetyBackup({
        firestore: options.firestore,
        storage: options.storage,
        safetyBackupId,
        nowIso,
      });
    }

    return {
      restoredBackupId: options.backupId,
      safetyBackupId,
      counts: countsFromSnapshot(
        snapshot,
        appliedCounts.photoCount,
        appliedCounts.leaveAttachmentCount,
      ),
    };
  } finally {
    await releaseRestoreLock(options.firestore);
  }
}
