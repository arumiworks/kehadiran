import {
  ATTENDANCE_SOURCE_LABELS,
  ATTENDANCE_STATUS_LABELS,
  type AttendanceChangeRecord,
  type AttendanceEntryRecord,
} from "../../shared/attendance.ts";
import {
  type AttendanceSource,
  type AttendanceStatus,
  BACKUP_FILE_CONTENT_TYPES,
  BACKUP_FILE_NAMES,
  BACKUP_RETENTION_DAYS,
  type BackupCounts,
  type BackupFileInfo,
  type BackupFileName,
  BackupIdSchema,
  type BackupLastRunStatus,
  BackupLastRunStatusSchema,
  type BackupLeaveAttachmentRef,
  type BackupManifest,
  BackupManifestSchema,
  type BackupPhotoRef,
  type BackupSummary,
  type BackupTrigger,
  manualBackupId,
  STAFF_ROLE_LABELS,
  type StaffRole,
  scheduledBackupId,
} from "../../shared/domain.ts";
import type { LeaveAttachment } from "../../shared/leaves.ts";
import type { SchoolSettings } from "../../shared/schemas.ts";
import type { ClassRecord, StudentNisnIndexDoc, StudentRecord } from "../../shared/students.ts";
import { hydrateAttendanceEntry } from "./attendance-store.ts";
import type { StoredClassAssignmentDoc, StoredStaffDoc } from "./auth.ts";
import type { WorkerEnvInput } from "./env.ts";
import type { FirestoreClient } from "./firestore.ts";
import {
  BACKUP_LEAVE_ATTACHMENT_STORE_PREFIX,
  backupLeaveAttachmentStoreKey,
} from "./leave-attachments.ts";
import { buildR2Key, deleteR2Keys, getCacheControlForPrefix, listR2Keys } from "./r2.ts";
import { formatSchoolDateKey, loadSchoolSettings } from "./school-data.ts";
import {
  BACKUP_PHOTO_STORE_PREFIX,
  backupPhotoStoreKey,
  sanitizePhotoVersion,
} from "./student-photo.ts";
import { hydrateClassRecord } from "./student-store.ts";
import { hydrateStudentRecord } from "./students.ts";

export const BACKUP_STORAGE_UNAVAILABLE_MESSAGE =
  "Penyimpanan berkas sekolah belum siap. Hubungi admin sekolah, lalu coba lagi.";

const BACKUP_PREFIX = "backups/";
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const SECRET_FIELD_PATTERN =
  /password|passwd|secret|token|credential|private[_-]?key|session|service[_-]?account/i;
const KEPT_SNAPSHOT_FIELDS = new Set(["hasPassword", "unsyncedSessions"]);
const STUDENT_PHOTO_PREFIX = "students/";

export type BackupStorage = {
  get: R2Bucket["get"];
  put: R2Bucket["put"];
  delete?: R2Bucket["delete"];
  list?: R2Bucket["list"];
};

export type BackupActor = {
  uid: string;
  name: string;
};

type SnapshotDoc = Record<string, unknown> & { id: string };

export type SchoolBackupSnapshot = {
  settings: {
    school: Record<string, unknown> | null;
    bootstrap: Record<string, unknown> | null;
  };
  schoolDays: SnapshotDoc[];
  schoolYears: SnapshotDoc[];
  weeklySchedules: SnapshotDoc[];
  specialSchedules: SnapshotDoc[];
  todayScheduleOverrides: SnapshotDoc[];
  leaveRequests: SnapshotDoc[];
  leaveGroups: SnapshotDoc[];
  attachmentAccessLogs: SnapshotDoc[];
  activityLogs: SnapshotDoc[];
  flaggedScans: SnapshotDoc[];
  announcements: SnapshotDoc[];
  subjects: SnapshotDoc[];
  classSchedules: SnapshotDoc[];
  waTemplates: SnapshotDoc[];
  waOutbox: SnapshotDoc[];
  waHolds: SnapshotDoc[];
  staff: SnapshotDoc[];
  staffUsernames: SnapshotDoc[];
  classes: SnapshotDoc[];
  classAssignments: SnapshotDoc[];
  students: SnapshotDoc[];
  studentNisns: SnapshotDoc[];
  staffGoogleEmails: SnapshotDoc[];
  attendanceDays: Array<
    SnapshotDoc & {
      entries: Array<SnapshotDoc & { changes: SnapshotDoc[] }>;
    }
  >;
};

export type CreateBackupResult = {
  backup: BackupSummary;
  reusedExisting: boolean;
};

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return { ...(value as Record<string, unknown>) };
  }
  return {};
}

function omitSecretFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => omitSecretFields(item));
  }
  if (!value || typeof value !== "object") {
    return value;
  }

  const cleaned: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (!KEPT_SNAPSHOT_FIELDS.has(key) && SECRET_FIELD_PATTERN.test(key)) {
      continue;
    }
    cleaned[key] = omitSecretFields(nested);
  }
  return cleaned;
}

function toSnapshotDoc(id: string, data: unknown): SnapshotDoc {
  const cleaned = omitSecretFields(asRecord(data)) as Record<string, unknown>;
  return { ...cleaned, id };
}

function csvEscape(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

function csvRow(values: readonly string[]): string {
  return values.map((value) => csvEscape(value)).join(",");
}

function csvDocument(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  return `${[csvRow(headers), ...rows.map((row) => csvRow(row))].join("\n")}\n`;
}

function textValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "boolean") {
    return value ? "Ya" : "Tidak";
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => textValue(item))
      .filter(Boolean)
      .join("; ");
  }
  return String(value);
}

function nisnText(value: unknown): string {
  const digits = String(value ?? "").trim();
  if (/^\d{1,10}$/.test(digits)) {
    return digits.padStart(10, "0");
  }
  return digits;
}

function genderLabel(value: unknown): string {
  if (value === "P") {
    return "Perempuan";
  }
  if (value === "L") {
    return "Laki-laki";
  }
  return textValue(value);
}

function activeLabel(value: unknown): string {
  return value === false ? "Nonaktif" : "Aktif";
}

function roleLabels(value: unknown): string {
  if (!Array.isArray(value)) {
    return textValue(value);
  }
  return value
    .map((role) => {
      const key = String(role) as StaffRole;
      return STAFF_ROLE_LABELS[key] ?? String(role);
    })
    .join("; ");
}

function statusLabel(value: unknown): string {
  const key = String(value ?? "") as AttendanceStatus;
  return ATTENDANCE_STATUS_LABELS[key] ?? textValue(value);
}

function sourceLabel(value: unknown): string {
  const key = String(value ?? "") as AttendanceSource;
  return ATTENDANCE_SOURCE_LABELS[key] ?? textValue(value);
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function subtractCalendarDays(dateKey: string, days: number): string {
  const [yearRaw, monthRaw, dayRaw] = dateKey.split("-");
  const year = Number(yearRaw);
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  const utc = Date.UTC(year, month - 1, day) - days * 86_400_000;
  return new Date(utc).toISOString().slice(0, 10);
}

function backupObjectKey(backupId: string, filename: BackupFileName): string {
  return buildR2Key("backups", backupId, filename);
}

function backupPrefix(backupId: string): string {
  return `${BACKUP_PREFIX}${backupId}/`;
}

async function queryCollection<T>(
  firestore: FirestoreClient,
  collectionId: string,
  parentPath?: string,
): Promise<Array<{ id: string; path: string; data: T }>> {
  return firestore.runQuery<T>({ from: [{ collectionId }] }, parentPath);
}

async function queryCollectionGroup<T>(
  firestore: FirestoreClient,
  collectionId: string,
): Promise<Array<{ id: string; path: string; data: T }>> {
  return firestore.runQuery<T>({
    from: [{ collectionId, allDescendants: true }],
  });
}

function parseAttendanceEntryPath(path: string): { dateKey: string; studentId: string } | null {
  const match = /^attendanceDays\/([^/]+)\/entries\/([^/]+)$/.exec(path);
  if (!match?.[1] || !match[2] || !DATE_KEY_PATTERN.test(match[1])) {
    return null;
  }
  return { dateKey: match[1], studentId: match[2] };
}

export async function collectSchoolBackupSnapshot(
  firestore: FirestoreClient,
): Promise<{ snapshot: SchoolBackupSnapshot; counts: BackupCounts; settings: SchoolSettings }> {
  const settings = await loadSchoolSettings(firestore);
  const [schoolSnap, bootstrapSnap] = await Promise.all([
    firestore.getDocument<Record<string, unknown>>("settings/school"),
    firestore.getDocument<Record<string, unknown>>("settings/bootstrap"),
  ]);

  const [
    schoolDayRows,
    schoolYearRows,
    weeklyScheduleRows,
    specialScheduleRows,
    todayOverrideRows,
    leaveRequestRows,
    leaveGroupRows,
    attachmentAccessLogRows,
    activityLogRows,
    flaggedScanRows,
    announcementRows,
    subjectRows,
    classScheduleRows,
    waTemplateRows,
    waOutboxRows,
    waHoldRows,
    staffRows,
    usernameRows,
    classRows,
    assignmentRows,
    studentRows,
    nisnRows,
    attendanceDayRows,
    googleEmailRows,
  ] = await Promise.all([
    queryCollection<Record<string, unknown>>(firestore, "schoolDays"),
    queryCollection<Record<string, unknown>>(firestore, "schoolYears"),
    queryCollection<Record<string, unknown>>(firestore, "weeklySchedules"),
    queryCollection<Record<string, unknown>>(firestore, "specialSchedules"),
    queryCollection<Record<string, unknown>>(firestore, "todayScheduleOverrides"),
    queryCollection<Record<string, unknown>>(firestore, "leaveRequests"),
    queryCollection<Record<string, unknown>>(firestore, "leaveGroups"),
    queryCollection<Record<string, unknown>>(firestore, "attachmentAccessLogs"),
    queryCollection<Record<string, unknown>>(firestore, "activityLogs"),
    queryCollection<Record<string, unknown>>(firestore, "flaggedScans"),
    queryCollection<Record<string, unknown>>(firestore, "announcements"),
    queryCollection<Record<string, unknown>>(firestore, "subjects"),
    queryCollection<Record<string, unknown>>(firestore, "classSchedules"),
    queryCollection<Record<string, unknown>>(firestore, "waTemplates"),
    queryCollection<Record<string, unknown>>(firestore, "waOutbox"),
    queryCollection<Record<string, unknown>>(firestore, "waHolds"),
    queryCollection<StoredStaffDoc>(firestore, "staff"),
    queryCollection<Record<string, unknown>>(firestore, "staffUsernames"),
    queryCollection<Partial<ClassRecord>>(firestore, "classes"),
    queryCollection<StoredClassAssignmentDoc>(firestore, "classAssignments"),
    queryCollection<Partial<StudentRecord>>(firestore, "students"),
    queryCollection<Partial<StudentNisnIndexDoc>>(firestore, "studentNisns"),
    queryCollection<Record<string, unknown>>(firestore, "attendanceDays"),
    queryCollection<Record<string, unknown>>(firestore, "staffGoogleEmails"),
  ]);

  let groupedEntries: Array<{ id: string; path: string; data: Partial<AttendanceEntryRecord> }> =
    [];
  let collectionGroupError: unknown = null;
  try {
    groupedEntries = await queryCollectionGroup<Partial<AttendanceEntryRecord>>(
      firestore,
      "entries",
    );
  } catch (error) {
    collectionGroupError = error;
  }

  const dateKeys = new Set<string>();
  for (const row of attendanceDayRows) {
    if (DATE_KEY_PATTERN.test(row.id)) {
      dateKeys.add(row.id);
    }
  }
  for (const row of groupedEntries) {
    const parsed = parseAttendanceEntryPath(row.path);
    if (parsed) {
      dateKeys.add(parsed.dateKey);
    }
  }

  if (collectionGroupError && dateKeys.size === 0) {
    throw collectionGroupError;
  }

  const groupedEntriesByDate = new Map<
    string,
    Array<{ id: string; path: string; data: Partial<AttendanceEntryRecord> }>
  >();
  for (const row of groupedEntries) {
    const parsed = parseAttendanceEntryPath(row.path);
    if (!parsed) {
      continue;
    }
    const bucket = groupedEntriesByDate.get(parsed.dateKey) ?? [];
    bucket.push(row);
    groupedEntriesByDate.set(parsed.dateKey, bucket);
  }

  const attendanceDays: SchoolBackupSnapshot["attendanceDays"] = [];
  let attendanceEntries = 0;
  let attendanceChanges = 0;

  for (const dateKey of Array.from(dateKeys).sort()) {
    const dayRow = attendanceDayRows.find((row) => row.id === dateKey);
    const daySnap = dayRow
      ? { exists: true, data: dayRow.data }
      : await firestore.getDocument<Record<string, unknown>>(`attendanceDays/${dateKey}`);
    let entryRows = await queryCollection<Partial<AttendanceEntryRecord>>(
      firestore,
      "entries",
      `attendanceDays/${dateKey}`,
    );
    if (entryRows.length === 0) {
      entryRows = groupedEntriesByDate.get(dateKey) ?? [];
    }

    const entries: Array<SnapshotDoc & { changes: SnapshotDoc[] }> = [];
    for (const entryRow of entryRows) {
      const hydrated = hydrateAttendanceEntry(entryRow.id, entryRow.data);
      const changeRows = await queryCollection<Partial<AttendanceChangeRecord>>(
        firestore,
        "changes",
        entryRow.path,
      );
      const changes = changeRows.map((changeRow) =>
        toSnapshotDoc(changeRow.id, {
          ...changeRow.data,
          id: changeRow.data.id ?? changeRow.id,
        }),
      );
      attendanceChanges += changes.length;
      attendanceEntries += 1;
      entries.push({
        ...toSnapshotDoc(entryRow.id, hydrated),
        changes,
      });
    }

    attendanceDays.push({
      ...toSnapshotDoc(dateKey, daySnap.exists ? daySnap.data : { dateKey }),
      dateKey,
      entries,
    });
  }

  const schoolDays = schoolDayRows.map((row) => toSnapshotDoc(row.id, row.data));
  const schoolYears = schoolYearRows.map((row) => toSnapshotDoc(row.id, row.data));
  const weeklySchedules = weeklyScheduleRows.map((row) => toSnapshotDoc(row.id, row.data));
  const specialSchedules = specialScheduleRows.map((row) => toSnapshotDoc(row.id, row.data));
  const todayScheduleOverrides = todayOverrideRows.map((row) => toSnapshotDoc(row.id, row.data));
  const leaveRequests = leaveRequestRows.map((row) => toSnapshotDoc(row.id, row.data));
  const leaveGroups = leaveGroupRows.map((row) => toSnapshotDoc(row.id, row.data));
  const attachmentAccessLogs = attachmentAccessLogRows.map((row) =>
    toSnapshotDoc(row.id, row.data),
  );
  const activityLogs = activityLogRows.map((row) => toSnapshotDoc(row.id, row.data));
  const flaggedScans = flaggedScanRows.map((row) => toSnapshotDoc(row.id, row.data));
  const announcements = announcementRows.map((row) => toSnapshotDoc(row.id, row.data));
  const subjects = subjectRows.map((row) => toSnapshotDoc(row.id, row.data));
  const classSchedules = classScheduleRows.map((row) => toSnapshotDoc(row.id, row.data));
  const waTemplates = waTemplateRows.map((row) => toSnapshotDoc(row.id, row.data));
  const waOutbox = waOutboxRows.map((row) => toSnapshotDoc(row.id, row.data));
  const waHolds = waHoldRows.map((row) => toSnapshotDoc(row.id, row.data));
  const staff = staffRows.map((row) =>
    toSnapshotDoc(row.id, {
      uid: row.data.uid ?? row.id,
      name: row.data.name,
      username: row.data.username,
      nip:
        typeof row.data.nip === "string" && row.data.nip.trim().length > 0
          ? row.data.nip.trim()
          : null,
      allowedGoogleEmail: row.data.allowedGoogleEmail ?? null,
      hasPassword: Boolean(row.data.hasPassword),
      roles: row.data.roles ?? [],
      active: Boolean(row.data.active),
      createdAt: row.data.createdAt,
      updatedAt: row.data.updatedAt,
    }),
  );
  const students = studentRows.map((row) => {
    const hydrated = hydrateStudentRecord(row.id, row.data);
    const parentWhatsapp =
      hydrated.parentWhatsapp !== undefined
        ? hydrated.parentWhatsapp
        : typeof row.data.parentWhatsapp === "string" && row.data.parentWhatsapp.trim().length > 0
          ? row.data.parentWhatsapp.trim()
          : null;
    const parentName =
      hydrated.parentName !== undefined
        ? hydrated.parentName
        : typeof row.data.parentName === "string" && row.data.parentName.trim().length > 0
          ? row.data.parentName.trim()
          : null;
    const address =
      hydrated.address !== undefined
        ? hydrated.address
        : typeof row.data.address === "string" && row.data.address.trim().length > 0
          ? row.data.address.trim()
          : null;
    const activePeriods =
      hydrated.activePeriods !== undefined
        ? hydrated.activePeriods
        : Array.isArray(row.data.activePeriods)
          ? row.data.activePeriods
          : undefined;
    return toSnapshotDoc(row.id, {
      ...hydrated,
      parentWhatsapp,
      parentName,
      address,
      ...(activePeriods !== undefined ? { activePeriods } : {}),
    });
  });
  const classes = classRows.map((row) =>
    toSnapshotDoc(row.id, hydrateClassRecord(row.id, row.data)),
  );

  const snapshot: SchoolBackupSnapshot = {
    settings: {
      school: schoolSnap.exists
        ? (omitSecretFields(schoolSnap.data) as Record<string, unknown>)
        : null,
      bootstrap: bootstrapSnap.exists
        ? (omitSecretFields(bootstrapSnap.data) as Record<string, unknown>)
        : null,
    },
    schoolDays,
    schoolYears,
    weeklySchedules,
    specialSchedules,
    todayScheduleOverrides,
    leaveRequests,
    leaveGroups,
    attachmentAccessLogs,
    activityLogs,
    flaggedScans,
    announcements,
    subjects,
    classSchedules,
    waTemplates,
    waOutbox,
    waHolds,
    staff,
    staffUsernames: usernameRows.map((row) => toSnapshotDoc(row.id, row.data)),
    classes,
    classAssignments: assignmentRows.map((row) =>
      toSnapshotDoc(row.id, {
        id: row.data.id ?? row.id,
        staffUid: row.data.staffUid,
        classId: row.data.classId,
        className: row.data.className,
        academicYear: row.data.academicYear,
        startDate: row.data.startDate,
        endDate: row.data.endDate ?? null,
        active: Boolean(row.data.active),
      }),
    ),
    students,
    studentNisns: nisnRows.map((row) => toSnapshotDoc(row.id, row.data)),
    staffGoogleEmails: googleEmailRows.map((row) => toSnapshotDoc(row.id, row.data)),
    attendanceDays,
  };

  const holidays = schoolDays.filter((day) => day.type === "holiday").length;
  const counts: BackupCounts = {
    staff: staff.length,
    students: students.length,
    classes: classes.length,
    classAssignments: snapshot.classAssignments.length,
    holidays,
    schoolYears: schoolYears.length,
    weeklySchedules: weeklySchedules.length,
    specialSchedules: specialSchedules.length,
    todayScheduleOverrides: todayScheduleOverrides.length,
    leaveRequests: leaveRequests.length,
    leaveGroups: leaveGroups.length,
    attachmentAccessLogs: attachmentAccessLogs.length,
    flaggedScans: flaggedScans.length,
    announcements: announcements.length,
    subjects: subjects.length,
    classSchedules: classSchedules.length,
    waTemplates: waTemplates.length,
    waOutbox: waOutbox.length,
    waHolds: waHolds.length,
    attendanceEntries,
    attendanceChanges,
  };

  return { snapshot, counts, settings };
}

export function buildStudentsCsv(students: readonly SnapshotDoc[]): string {
  const headers = [
    "NISN",
    "NIS",
    "Nama Lengkap",
    "Kelas",
    "Jenis Kelamin",
    "Tanggal Lahir",
    "Status Aktif",
    "Tahun Ajaran",
    "Alamat",
    "Nama Orang Tua/Wali",
    "Nomor WA Orang Tua/Wali",
  ];
  const rows = students.map((student) => [
    nisnText(student.nisn),
    textValue(student.nis),
    textValue(student.name),
    textValue(student.className),
    genderLabel(student.gender),
    textValue(student.birthDate),
    activeLabel(student.active),
    textValue(student.academicYear),
    textValue(student.address),
    textValue(student.parentName),
    textValue(student.parentWhatsapp),
  ]);
  return csvDocument(headers, rows);
}

export function buildStaffCsv(staff: readonly SnapshotDoc[]): string {
  const headers = [
    "Nama",
    "Username",
    "Email Google",
    "Peran",
    "Status Aktif",
    "Punya Kata Sandi",
    "NIP",
  ];
  const rows = staff.map((person) => [
    textValue(person.name),
    textValue(person.username),
    textValue(person.allowedGoogleEmail),
    roleLabels(person.roles),
    activeLabel(person.active),
    person.hasPassword ? "Ya" : "Tidak",
    textValue(person.nip),
  ]);
  return csvDocument(headers, rows);
}

export function buildAttendanceCsv(snapshot: SchoolBackupSnapshot): string {
  const headers = [
    "Tanggal",
    "NISN",
    "Nama Siswa",
    "Kelas",
    "Status",
    "Jam Datang",
    "Sumber",
    "Alasan",
    "Dicatat Oleh",
    "Waktu Dicatat",
    "Jumlah Koreksi",
  ];
  const rows: string[][] = [];
  for (const day of snapshot.attendanceDays) {
    for (const entry of day.entries) {
      rows.push([
        textValue(entry.dateKey ?? day.dateKey ?? day.id),
        nisnText(entry.nisn),
        textValue(entry.studentName),
        textValue(entry.className),
        statusLabel(entry.status),
        textValue(entry.arrivalTime),
        sourceLabel(entry.source),
        textValue(entry.reason),
        textValue(entry.recordedByName),
        textValue(entry.recordedAt),
        String(entry.changes.length),
      ]);
    }
  }
  return csvDocument(headers, rows);
}

async function listObjectKeys(storage: BackupStorage, prefix: string): Promise<string[]> {
  return listR2Keys(storage, prefix);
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

async function hashPhotoVersion(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest).subarray(0, 8);
  let hex = "";
  for (const byte of view) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return `sha${hex}`;
}

async function copyStudentPhotosToBackup(
  storage: BackupStorage,
  students: readonly SnapshotDoc[],
): Promise<BackupPhotoRef[]> {
  const [liveKeys, existingStoreKeysList] = await Promise.all([
    listObjectKeys(storage, STUDENT_PHOTO_PREFIX),
    listObjectKeys(storage, BACKUP_PHOTO_STORE_PREFIX),
  ]);
  const existingStoreKeys = new Set(existingStoreKeysList);
  const photoUpdatedAtByStudentId = new Map<string, string>();
  for (const student of students) {
    if (typeof student.photoUpdatedAt === "string" && student.photoUpdatedAt.trim().length > 0) {
      photoUpdatedAtByStudentId.set(student.id, student.photoUpdatedAt.trim());
    }
  }

  const photoRefs: BackupPhotoRef[] = [];

  for (const liveKey of liveKeys) {
    const studentId = studentIdFromPhotoKey(liveKey, STUDENT_PHOTO_PREFIX);
    if (!studentId) {
      continue;
    }

    const photoUpdatedAt = photoUpdatedAtByStudentId.get(studentId) ?? null;
    if (photoUpdatedAt) {
      const storeKey = backupPhotoStoreKey(studentId, sanitizePhotoVersion(photoUpdatedAt));
      if (!existingStoreKeys.has(storeKey)) {
        const object = await storage.get(liveKey);
        if (!object) {
          continue;
        }
        const body = await object.arrayBuffer();
        await storage.put(storeKey, body, {
          httpMetadata: {
            contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
            cacheControl: getCacheControlForPrefix("backups"),
          },
        });
        existingStoreKeys.add(storeKey);
      }
      photoRefs.push({ studentId, key: storeKey, version: photoUpdatedAt });
      continue;
    }

    // Legacy fallback when an R2 photo exists without photoUpdatedAt in Firestore.
    const object = await storage.get(liveKey);
    if (!object) {
      continue;
    }
    const body = await object.arrayBuffer();
    const versionToken = await hashPhotoVersion(body);
    const storeKey = backupPhotoStoreKey(studentId, versionToken);
    if (!existingStoreKeys.has(storeKey)) {
      await storage.put(storeKey, body, {
        httpMetadata: {
          contentType: object.httpMetadata?.contentType ?? "application/octet-stream",
          cacheControl: getCacheControlForPrefix("backups"),
        },
      });
      existingStoreKeys.add(storeKey);
    }
    photoRefs.push({ studentId, key: storeKey, version: versionToken });
  }

  photoRefs.sort((a, b) => a.studentId.localeCompare(b.studentId));
  return photoRefs;
}

/**
 * A Firestore `photoUpdatedAt` without a copied object would make restore look
 * like the student still has a photo. Clear it on the snapshot copy only.
 */
function clearSnapshotPhotoTimestampsWithoutCopies(
  students: readonly SnapshotDoc[],
  photoRefs: readonly BackupPhotoRef[],
): void {
  const copiedStudentIds = new Set(photoRefs.map((ref) => ref.studentId));
  for (const student of students) {
    if (typeof student.photoUpdatedAt !== "string" || student.photoUpdatedAt.trim().length === 0) {
      continue;
    }
    if (!copiedStudentIds.has(student.id)) {
      student.photoUpdatedAt = null;
    }
  }
}

async function copyLeaveAttachmentsToBackup(
  storage: BackupStorage,
  leaveRequests: readonly SnapshotDoc[],
  leaveGroups: readonly SnapshotDoc[],
): Promise<BackupLeaveAttachmentRef[]> {
  const existingStoreKeys = new Set(
    await listObjectKeys(storage, BACKUP_LEAVE_ATTACHMENT_STORE_PREFIX),
  );
  const seenAttachmentIds = new Set<string>();
  const refs: BackupLeaveAttachmentRef[] = [];

  const collectFromList = async (attachments: unknown) => {
    if (!Array.isArray(attachments)) {
      return;
    }
    for (const raw of attachments as LeaveAttachment[]) {
      if (!raw?.id || !raw?.r2Key || seenAttachmentIds.has(raw.id)) {
        continue;
      }
      seenAttachmentIds.add(raw.id);
      const backupKey = backupLeaveAttachmentStoreKey(raw.id);
      if (!existingStoreKeys.has(backupKey)) {
        const object = await storage.get(raw.r2Key);
        if (!object) {
          continue;
        }
        const body = await object.arrayBuffer();
        await storage.put(backupKey, body, {
          httpMetadata: {
            contentType:
              raw.mimeType || object.httpMetadata?.contentType || "application/octet-stream",
            cacheControl: getCacheControlForPrefix("backups"),
          },
        });
        existingStoreKeys.add(backupKey);
      }
      refs.push({
        attachmentId: raw.id,
        r2Key: raw.r2Key,
        backupKey,
        contentType: raw.mimeType || "application/octet-stream",
      });
    }
  };

  for (const leave of leaveRequests) {
    await collectFromList(leave.attachments);
  }
  for (const group of leaveGroups) {
    await collectFromList(group.sharedAttachments);
  }

  refs.sort((a, b) => a.attachmentId.localeCompare(b.attachmentId));
  return refs;
}

function backupIdsFromKeys(keys: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const key of keys) {
    if (!key.startsWith(BACKUP_PREFIX)) {
      continue;
    }
    const rest = key.slice(BACKUP_PREFIX.length);
    const backupId = rest.split("/")[0] ?? "";
    if (BackupIdSchema.safeParse(backupId).success) {
      ids.add(backupId);
    }
  }
  return Array.from(ids);
}

export async function readBackupManifest(
  storage: BackupStorage,
  backupId: string,
): Promise<BackupManifest | null> {
  const parsedId = BackupIdSchema.safeParse(backupId);
  if (!parsedId.success) {
    return null;
  }

  const object = await storage.get(backupObjectKey(parsedId.data, "manifest.json"));
  if (!object) {
    return null;
  }

  try {
    const payload = JSON.parse(await object.text()) as unknown;
    const parsed = BackupManifestSchema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function backupExists(storage: BackupStorage, backupId: string): Promise<boolean> {
  const manifest = await readBackupManifest(storage, backupId);
  return manifest !== null;
}

export async function listBackupManifests(storage: BackupStorage): Promise<BackupSummary[]> {
  const listedKeys = await listObjectKeys(storage, BACKUP_PREFIX);
  const backupIds = backupIdsFromKeys(listedKeys);
  const manifests: BackupSummary[] = [];

  for (const backupId of backupIds) {
    const manifest = await readBackupManifest(storage, backupId);
    if (manifest) {
      manifests.push(manifest);
    }
  }

  manifests.sort((left, right) => {
    const byCreated = right.createdAt.localeCompare(left.createdAt);
    if (byCreated !== 0) {
      return byCreated;
    }
    return right.id.localeCompare(left.id);
  });

  return manifests;
}

export async function getBackupFile(
  storage: BackupStorage,
  backupId: string,
  filename: BackupFileName,
): Promise<R2ObjectBody | null> {
  return storage.get(backupObjectKey(backupId, filename));
}

export async function readBackupSnapshot(
  storage: BackupStorage,
  backupId: string,
): Promise<SchoolBackupSnapshot | null> {
  const object = await getBackupFile(storage, backupId, "snapshot.json");
  if (!object) {
    return null;
  }

  try {
    const payload = JSON.parse(await object.text()) as unknown;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      return null;
    }
    return payload as SchoolBackupSnapshot;
  } catch {
    return null;
  }
}

async function putBackupObject(
  storage: BackupStorage,
  backupId: string,
  filename: BackupFileName,
  body: string,
): Promise<BackupFileInfo> {
  const contentType = BACKUP_FILE_CONTENT_TYPES[filename];
  await storage.put(backupObjectKey(backupId, filename), body, {
    httpMetadata: {
      contentType,
      cacheControl: getCacheControlForPrefix("backups"),
    },
  });
  return {
    name: filename,
    contentType,
    bytes: utf8Bytes(body),
  };
}

export async function deleteBackupObjects(storage: BackupStorage, backupId: string): Promise<void> {
  const listedKeys = await listObjectKeys(storage, backupPrefix(backupId));
  const keys = (
    listedKeys.length > 0
      ? listedKeys
      : BACKUP_FILE_NAMES.map((filename) => backupObjectKey(backupId, filename))
  ).filter((key) => key.startsWith(BACKUP_PREFIX));

  await deleteR2Keys(storage, keys);
}

/**
 * D-118 (retentionPolicyStatus = "hold_until_policy"):
 * Pemangkasan berkala hanya menghapus objek arsip cadangan R2 di bawah `backups/`
 * yang melampaui masa simpan `BACKUP_RETENTION_DAYS` (3 tahun, D-25).
 * Fungsi ini tidak menerima klien Firestore dan tidak pernah menghapus data
 * sekolah maupun catatan kehadiran aktif di Firestore.
 */
export async function pruneExpiredBackups(options: {
  storage: BackupStorage;
  todaySchoolDate: string;
  protectedPhotoKeys?: ReadonlySet<string>;
  protectedLeaveAttachmentKeys?: ReadonlySet<string>;
}): Promise<number> {
  const cutoff = subtractCalendarDays(options.todaySchoolDate, BACKUP_RETENTION_DAYS);
  const manifests = await listBackupManifests(options.storage);
  const keptManifests: BackupManifest[] = [];
  let deleted = 0;

  for (const manifest of manifests) {
    if (manifest.schoolDate < cutoff) {
      await deleteBackupObjects(options.storage, manifest.id);
      deleted += 1;
    } else {
      keptManifests.push(manifest);
    }
  }

  if (deleted > 0) {
    const referencedPhotoKeys = new Set<string>(options.protectedPhotoKeys ?? []);
    const referencedLeaveKeys = new Set<string>(options.protectedLeaveAttachmentKeys ?? []);
    for (const manifest of keptManifests) {
      for (const ref of manifest.photoRefs ?? []) {
        referencedPhotoKeys.add(ref.key);
      }
      for (const ref of manifest.leaveAttachmentRefs ?? []) {
        referencedLeaveKeys.add(ref.backupKey);
      }
    }
    const [photoStoreKeys, leaveStoreKeys] = await Promise.all([
      listObjectKeys(options.storage, BACKUP_PHOTO_STORE_PREFIX),
      listObjectKeys(options.storage, BACKUP_LEAVE_ATTACHMENT_STORE_PREFIX),
    ]);
    const orphanPhotoKeys = photoStoreKeys.filter(
      (key) => key.startsWith(BACKUP_PHOTO_STORE_PREFIX) && !referencedPhotoKeys.has(key),
    );
    const orphanLeaveKeys = leaveStoreKeys.filter(
      (key) =>
        key.startsWith(BACKUP_LEAVE_ATTACHMENT_STORE_PREFIX) && !referencedLeaveKeys.has(key),
    );
    await Promise.all([
      deleteR2Keys(options.storage, orphanPhotoKeys),
      deleteR2Keys(options.storage, orphanLeaveKeys),
    ]);
  }

  return deleted;
}

async function writeBackup(options: {
  firestore: FirestoreClient;
  storage: BackupStorage;
  backupId: string;
  trigger: BackupTrigger;
  actor: BackupActor | null;
  now: Date;
}): Promise<BackupSummary> {
  const collected = await collectSchoolBackupSnapshot(options.firestore);
  const [photoRefs, leaveAttachmentRefs] = await Promise.all([
    copyStudentPhotosToBackup(options.storage, collected.snapshot.students),
    copyLeaveAttachmentsToBackup(
      options.storage,
      collected.snapshot.leaveRequests,
      collected.snapshot.leaveGroups,
    ),
  ]);
  clearSnapshotPhotoTimestampsWithoutCopies(collected.snapshot.students, photoRefs);
  collected.counts.photos = photoRefs.length;
  collected.counts.leaveAttachments = leaveAttachmentRefs.length;
  const schoolDate = formatSchoolDateKey(options.now, collected.settings.timezone);
  const snapshotJson = `${JSON.stringify(collected.snapshot, null, 2)}\n`;
  const studentsCsv = buildStudentsCsv(collected.snapshot.students);
  const staffCsv = buildStaffCsv(collected.snapshot.staff);
  const attendanceCsv = buildAttendanceCsv(collected.snapshot);

  const files: BackupFileInfo[] = [];
  files.push(
    await putBackupObject(options.storage, options.backupId, "snapshot.json", snapshotJson),
  );
  files.push(await putBackupObject(options.storage, options.backupId, "students.csv", studentsCsv));
  files.push(await putBackupObject(options.storage, options.backupId, "staff.csv", staffCsv));
  files.push(
    await putBackupObject(options.storage, options.backupId, "attendance.csv", attendanceCsv),
  );

  const manifestWithoutSelf: Omit<BackupManifest, "files"> & { files: BackupFileInfo[] } = {
    id: options.backupId,
    createdAt: options.now.toISOString(),
    schoolDate,
    trigger: options.trigger,
    actorUid: options.actor?.uid ?? null,
    actorName: options.actor?.name ?? null,
    academicYear: collected.settings.academicYear,
    schoolName: collected.settings.schoolName,
    counts: collected.counts,
    files: [],
    photoRefs,
    leaveAttachmentRefs,
  };

  const manifestDraft: BackupManifest = {
    ...manifestWithoutSelf,
    files: [
      {
        name: "manifest.json",
        contentType: BACKUP_FILE_CONTENT_TYPES["manifest.json"],
        bytes: 0,
      },
      ...files,
    ],
  };

  let manifestJson = `${JSON.stringify(manifestDraft, null, 2)}\n`;
  manifestDraft.files[0] = {
    name: "manifest.json",
    contentType: BACKUP_FILE_CONTENT_TYPES["manifest.json"],
    bytes: utf8Bytes(manifestJson),
  };
  manifestJson = `${JSON.stringify(manifestDraft, null, 2)}\n`;
  manifestDraft.files[0] = {
    name: "manifest.json",
    contentType: BACKUP_FILE_CONTENT_TYPES["manifest.json"],
    bytes: utf8Bytes(manifestJson),
  };
  manifestJson = `${JSON.stringify(manifestDraft, null, 2)}\n`;

  const parsedManifest = BackupManifestSchema.parse(manifestDraft);
  await putBackupObject(options.storage, options.backupId, "manifest.json", manifestJson);
  await pruneExpiredBackups({
    storage: options.storage,
    todaySchoolDate: schoolDate,
    protectedPhotoKeys: new Set(photoRefs.map((ref) => ref.key)),
    protectedLeaveAttachmentKeys: new Set(leaveAttachmentRefs.map((ref) => ref.backupKey)),
  });
  return parsedManifest;
}

export const BACKUP_LAST_STATUS_KEY = "backups/last-status.json";

export async function readBackupLastRunStatus(
  storage: BackupStorage,
): Promise<BackupLastRunStatus | null> {
  const object = await storage.get(BACKUP_LAST_STATUS_KEY);
  if (!object) {
    return null;
  }
  try {
    const payload = JSON.parse(await object.text()) as unknown;
    const parsed = BackupLastRunStatusSchema.safeParse(payload);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export async function writeBackupLastRunStatus(
  storage: BackupStorage,
  status: BackupLastRunStatus,
): Promise<void> {
  try {
    const parsed = BackupLastRunStatusSchema.parse(status);
    await storage.put(BACKUP_LAST_STATUS_KEY, `${JSON.stringify(parsed, null, 2)}\n`, {
      httpMetadata: {
        contentType: "application/json; charset=utf-8",
        cacheControl: getCacheControlForPrefix("backups"),
      },
    });
  } catch (error) {
    console.error(
      "Gagal menyimpan status cadangan terakhir.",
      error instanceof Error ? error.message : "unknown",
    );
  }
}

export async function createManualBackup(options: {
  firestore: FirestoreClient;
  storage: BackupStorage;
  actor: BackupActor;
  now?: Date;
}): Promise<CreateBackupResult> {
  const now = options.now ?? new Date();
  try {
    const backup = await writeBackup({
      firestore: options.firestore,
      storage: options.storage,
      backupId: manualBackupId(now),
      trigger: "manual",
      actor: options.actor,
      now,
    });
    await writeBackupLastRunStatus(options.storage, {
      ranAt: now.toISOString(),
      trigger: "manual",
      status: "ok",
      backupId: backup.id,
      reusedExisting: false,
      error: null,
    });
    return { backup, reusedExisting: false };
  } catch (error) {
    await writeBackupLastRunStatus(options.storage, {
      ranAt: now.toISOString(),
      trigger: "manual",
      status: "failed",
      backupId: null,
      reusedExisting: false,
      error: (error instanceof Error ? error.message : "unknown").slice(0, 240),
    });
    throw error;
  }
}

export async function createScheduledBackup(options: {
  firestore: FirestoreClient;
  storage: BackupStorage;
  now?: Date;
}): Promise<CreateBackupResult> {
  const now = options.now ?? new Date();
  const settings = await loadSchoolSettings(options.firestore);
  const schoolDate = formatSchoolDateKey(now, settings.timezone);
  const backupId = scheduledBackupId(schoolDate);
  const existing = await readBackupManifest(options.storage, backupId);
  if (existing) {
    await pruneExpiredBackups({
      storage: options.storage,
      todaySchoolDate: schoolDate,
    });
    await writeBackupLastRunStatus(options.storage, {
      ranAt: now.toISOString(),
      trigger: "scheduled",
      status: "ok",
      backupId: existing.id,
      reusedExisting: true,
      error: null,
    });
    return { backup: existing, reusedExisting: true };
  }

  const backup = await writeBackup({
    firestore: options.firestore,
    storage: options.storage,
    backupId,
    trigger: "scheduled",
    actor: null,
    now,
  });
  await writeBackupLastRunStatus(options.storage, {
    ranAt: now.toISOString(),
    trigger: "scheduled",
    status: "ok",
    backupId: backup.id,
    reusedExisting: false,
    error: null,
  });
  return { backup, reusedExisting: false };
}

export function resolveBackupStorage(env: WorkerEnvInput): BackupStorage | null {
  return env.STORAGE ?? null;
}
