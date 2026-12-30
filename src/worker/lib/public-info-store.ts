import { hydrateSchoolDayEntry } from "../../shared/calendar.ts";
import { normalizeClassGrade } from "../../shared/domain.ts";
import {
  type AnnouncementRecord,
  AnnouncementRecordSchema,
  type ClassScheduleRecord,
  ClassScheduleRecordSchema,
  type ClassScheduleSlot,
  type CreateAnnouncementInput,
  type CreateSubjectInput,
  isAnnouncementActiveForDate,
  type PublicClassAttendanceCount,
  type PublicClassSchedule,
  type PublicOverview,
  PublicOverviewSchema,
  type PublicScheduleClassOption,
  type PublicSchedulesResponse,
  PublicSchedulesResponseSchema,
  type PublicTodayAttendanceSummary,
  type StaffClassSchedulesResponse,
  StaffClassSchedulesResponseSchema,
  type SubjectRecord,
  SubjectRecordSchema,
  sortClassScheduleSlots,
  type UpdateAnnouncementInput,
  type UpdateSubjectInput,
  type UpsertClassScheduleInput,
} from "../../shared/public-info.ts";
import { computeAttendancePercent, formatTodayNotFinalNotice } from "../../shared/reports.ts";
import {
  DEFAULT_PRIVACY_NOTICE_TEXT,
  type SchoolSettings,
  type StaffProfile,
} from "../../shared/schemas.ts";
import type { ClassRecord } from "../../shared/students.ts";
import { writeActivityLog } from "./activity-log.ts";
import {
  loadScheduleSources,
  resolveScheduleForDateFromSources,
  resolveSchoolClock,
} from "./attendance-store.ts";
import { getOrCreateDailySummary } from "./attendance-summary.ts";
import type { FirestoreClient } from "./firestore.ts";
import { loadSchoolSettings } from "./school-data.ts";
import { idCollator, loadClassesForAcademicYear } from "./student-store.ts";

const DEFAULT_PUBLIC_SQUARE_LOGO_URL = "/brand/logo-smp-1-dawe-square.png";
const DEFAULT_PUBLIC_LANDSCAPE_LOGO_URL = "/brand/logo-prima-landscape.png";

export type StoreOutcome<T> =
  { ok: true; data: T } | { ok: false; status: 400 | 404 | 409; message: string };

function resolvePublicLogoUrl(key: string | null | undefined, fallback: string): string {
  if (!key || key.trim().length === 0) {
    return fallback;
  }
  const trimmed = key.trim();
  const filename = trimmed.startsWith("school-assets/")
    ? trimmed.slice("school-assets/".length)
    : trimmed;
  if (!filename) {
    return fallback;
  }
  return `/api/assets/school/${encodeURIComponent(filename)}`;
}

function normalizeOptionalString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function hydrateAnnouncementRecord(
  docId: string,
  raw: Record<string, unknown>,
): AnnouncementRecord | null {
  const candidate = {
    id: typeof raw.id === "string" && raw.id.trim().length > 0 ? raw.id.trim() : docId,
    title: typeof raw.title === "string" ? raw.title : "",
    body: typeof raw.body === "string" ? raw.body : "",
    isPublished: typeof raw.isPublished === "boolean" ? raw.isPublished : false,
    publishStartAt: normalizeOptionalString(raw.publishStartAt),
    publishEndAt: normalizeOptionalString(raw.publishEndAt),
    createdBy:
      typeof raw.createdBy === "string" && raw.createdBy.trim().length > 0
        ? raw.createdBy.trim()
        : "admin",
    ...(typeof raw.createdByName === "string" && raw.createdByName.trim().length > 0
      ? { createdByName: raw.createdByName.trim() }
      : {}),
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : "",
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : "",
  };
  const parsed = AnnouncementRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function hydrateSubjectRecord(
  docId: string,
  raw: Record<string, unknown>,
): SubjectRecord | null {
  const candidate = {
    id: typeof raw.id === "string" && raw.id.trim().length > 0 ? raw.id.trim() : docId,
    code: typeof raw.code === "string" ? raw.code : "",
    name: typeof raw.name === "string" ? raw.name : "",
    active: typeof raw.active === "boolean" ? raw.active : true,
    createdAt: typeof raw.createdAt === "string" && raw.createdAt ? raw.createdAt : "",
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : "",
  };
  const parsed = SubjectRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function hydrateClassScheduleRecord(
  docId: string,
  raw: Record<string, unknown>,
): ClassScheduleRecord | null {
  const classId =
    typeof raw.classId === "string" && raw.classId.trim().length > 0 ? raw.classId.trim() : docId;
  const className =
    typeof raw.className === "string" && raw.className.trim().length > 0
      ? raw.className.trim()
      : classId;
  const rawSlots = Array.isArray(raw.slots) ? raw.slots : [];
  const normalizedSlots: ClassScheduleSlot[] = [];

  for (const item of rawSlots) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      continue;
    }
    const slot = item as Record<string, unknown>;
    normalizedSlots.push({
      dayOfWeek: Number(slot.dayOfWeek) as ClassScheduleSlot["dayOfWeek"],
      period: Number(slot.period),
      startTime: typeof slot.startTime === "string" ? slot.startTime : "",
      endTime: typeof slot.endTime === "string" ? slot.endTime : "",
      subjectId: typeof slot.subjectId === "string" ? slot.subjectId : "",
      ...(typeof slot.subjectCode === "string" && slot.subjectCode.trim().length > 0
        ? { subjectCode: slot.subjectCode.trim() }
        : {}),
      subjectName:
        typeof slot.subjectName === "string" && slot.subjectName.trim().length > 0
          ? slot.subjectName.trim()
          : typeof slot.subjectId === "string"
            ? slot.subjectId
            : "",
      teacherName: normalizeOptionalString(slot.teacherName),
    });
  }

  const candidate = {
    classId,
    className,
    grade: normalizeClassGrade(raw.grade, className),
    schoolYear: typeof raw.schoolYear === "string" ? raw.schoolYear : "",
    slots: sortClassScheduleSlots(normalizedSlots),
    updatedBy:
      typeof raw.updatedBy === "string" && raw.updatedBy.trim().length > 0
        ? raw.updatedBy.trim()
        : "admin",
    ...(typeof raw.updatedByName === "string" && raw.updatedByName.trim().length > 0
      ? { updatedByName: raw.updatedByName.trim() }
      : {}),
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : "",
  };

  const parsed = ClassScheduleRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export async function loadAnnouncements(firestore: FirestoreClient): Promise<AnnouncementRecord[]> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "announcements" }],
  });
  const records: AnnouncementRecord[] = [];
  for (const row of rows) {
    const hydrated = hydrateAnnouncementRecord(row.id, row.data);
    if (hydrated) {
      records.push(hydrated);
    }
  }
  return records.sort((left, right) => {
    const byUpdated = right.updatedAt.localeCompare(left.updatedAt);
    if (byUpdated !== 0) {
      return byUpdated;
    }
    return left.id.localeCompare(right.id);
  });
}

export async function loadSubjects(firestore: FirestoreClient): Promise<SubjectRecord[]> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "subjects" }],
  });
  const records: SubjectRecord[] = [];
  for (const row of rows) {
    const hydrated = hydrateSubjectRecord(row.id, row.data);
    if (hydrated) {
      records.push(hydrated);
    }
  }
  return records.sort((left, right) => {
    const byName = idCollator.compare(left.name, right.name);
    if (byName !== 0) {
      return byName;
    }
    return left.code.localeCompare(right.code);
  });
}

export async function loadClassSchedules(
  firestore: FirestoreClient,
): Promise<ClassScheduleRecord[]> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "classSchedules" }],
  });
  const records: ClassScheduleRecord[] = [];
  for (const row of rows) {
    const hydrated = hydrateClassScheduleRecord(row.id, row.data);
    if (hydrated) {
      records.push(hydrated);
    }
  }
  return records.sort((left, right) => idCollator.compare(left.className, right.className));
}

export async function createAnnouncement(
  firestore: FirestoreClient,
  input: CreateAnnouncementInput,
  actor: Pick<StaffProfile, "uid" | "name">,
): Promise<StoreOutcome<AnnouncementRecord>> {
  const nowIso = new Date().toISOString();
  const id = crypto.randomUUID();
  const record: AnnouncementRecord = {
    id,
    title: input.title,
    body: input.body,
    isPublished: input.isPublished,
    publishStartAt: input.publishStartAt ?? null,
    publishEndAt: input.publishEndAt ?? null,
    createdBy: actor.uid,
    createdByName: actor.name,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await firestore.setDocument(`announcements/${id}`, record as unknown as Record<string, unknown>);
  await writeActivityLog(firestore, {
    action: "announcement_created",
    actorUid: actor.uid,
    targetType: "announcement",
    targetId: id,
    metadata: {
      title: record.title,
      isPublished: record.isPublished,
    },
    createdAt: nowIso,
  });

  return { ok: true, data: record };
}

export async function updateAnnouncement(
  firestore: FirestoreClient,
  id: string,
  input: UpdateAnnouncementInput,
  actor: Pick<StaffProfile, "uid" | "name">,
): Promise<StoreOutcome<AnnouncementRecord>> {
  const snap = await firestore.getDocument<Record<string, unknown>>(`announcements/${id}`);
  if (!snap.exists || !snap.data) {
    return { ok: false, status: 404, message: "Pengumuman tidak ditemukan." };
  }
  const current = hydrateAnnouncementRecord(id, snap.data);
  if (!current) {
    return { ok: false, status: 404, message: "Pengumuman tidak ditemukan." };
  }

  const nextStart =
    input.publishStartAt !== undefined ? input.publishStartAt : current.publishStartAt;
  const nextEnd = input.publishEndAt !== undefined ? input.publishEndAt : current.publishEndAt;
  if (nextStart && nextEnd && nextStart > nextEnd) {
    return {
      ok: false,
      status: 400,
      message: "Tanggal akhir tayang harus sama atau setelah tanggal mulai tayang.",
    };
  }

  const nowIso = new Date().toISOString();
  const updated: AnnouncementRecord = {
    ...current,
    title: input.title ?? current.title,
    body: input.body ?? current.body,
    isPublished: input.isPublished ?? current.isPublished,
    publishStartAt: nextStart,
    publishEndAt: nextEnd,
    updatedAt: nowIso,
  };

  await firestore.setDocument(`announcements/${id}`, updated as unknown as Record<string, unknown>);
  await writeActivityLog(firestore, {
    action: "announcement_updated",
    actorUid: actor.uid,
    targetType: "announcement",
    targetId: id,
    metadata: {
      title: updated.title,
      isPublished: updated.isPublished,
    },
    createdAt: nowIso,
  });

  return { ok: true, data: updated };
}

export async function deleteAnnouncement(
  firestore: FirestoreClient,
  id: string,
  actor: Pick<StaffProfile, "uid" | "name">,
): Promise<StoreOutcome<{ id: string }>> {
  const snap = await firestore.getDocument<Record<string, unknown>>(`announcements/${id}`);
  if (!snap.exists || !snap.data) {
    return { ok: false, status: 404, message: "Pengumuman tidak ditemukan." };
  }

  const title = typeof snap.data.title === "string" ? snap.data.title : id;
  await firestore.deleteDocument(`announcements/${id}`);
  await writeActivityLog(firestore, {
    action: "announcement_deleted",
    actorUid: actor.uid,
    targetType: "announcement",
    targetId: id,
    metadata: { title },
  });

  return { ok: true, data: { id } };
}

export async function createSubject(
  firestore: FirestoreClient,
  input: CreateSubjectInput,
  actor: Pick<StaffProfile, "uid" | "name">,
): Promise<StoreOutcome<SubjectRecord>> {
  const existing = await loadSubjects(firestore);
  const normalizedCode = input.code.trim().toUpperCase();
  if (existing.some((item) => item.code.toUpperCase() === normalizedCode)) {
    return {
      ok: false,
      status: 409,
      message: `Kode mata pelajaran "${normalizedCode}" sudah terdaftar.`,
    };
  }

  const nowIso = new Date().toISOString();
  const id = crypto.randomUUID();
  const record: SubjectRecord = {
    id,
    code: normalizedCode,
    name: input.name,
    active: input.active,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await firestore.setDocument(`subjects/${id}`, record as unknown as Record<string, unknown>);
  await writeActivityLog(firestore, {
    action: "subject_created",
    actorUid: actor.uid,
    targetType: "subject",
    targetId: id,
    metadata: { code: record.code, name: record.name },
    createdAt: nowIso,
  });

  return { ok: true, data: record };
}

export async function updateSubject(
  firestore: FirestoreClient,
  id: string,
  input: UpdateSubjectInput,
  actor: Pick<StaffProfile, "uid" | "name">,
): Promise<StoreOutcome<SubjectRecord>> {
  const snap = await firestore.getDocument<Record<string, unknown>>(`subjects/${id}`);
  if (!snap.exists || !snap.data) {
    return { ok: false, status: 404, message: "Mata pelajaran tidak ditemukan." };
  }
  const current = hydrateSubjectRecord(id, snap.data);
  if (!current) {
    return { ok: false, status: 404, message: "Mata pelajaran tidak ditemukan." };
  }

  const nextCode = input.code ? input.code.trim().toUpperCase() : current.code;
  if (nextCode !== current.code) {
    const existing = await loadSubjects(firestore);
    if (existing.some((item) => item.id !== id && item.code.toUpperCase() === nextCode)) {
      return {
        ok: false,
        status: 409,
        message: `Kode mata pelajaran "${nextCode}" sudah dipakai mata pelajaran lain.`,
      };
    }
  }

  const nowIso = new Date().toISOString();
  const updated: SubjectRecord = {
    ...current,
    code: nextCode,
    name: input.name ?? current.name,
    active: input.active ?? current.active,
    updatedAt: nowIso,
  };

  await firestore.setDocument(`subjects/${id}`, updated as unknown as Record<string, unknown>);
  await writeActivityLog(firestore, {
    action: "subject_updated",
    actorUid: actor.uid,
    targetType: "subject",
    targetId: id,
    metadata: { code: updated.code, name: updated.name, active: updated.active },
    createdAt: nowIso,
  });

  return { ok: true, data: updated };
}

export async function deleteSubject(
  firestore: FirestoreClient,
  id: string,
  actor: Pick<StaffProfile, "uid" | "name">,
): Promise<StoreOutcome<{ id: string }>> {
  const snap = await firestore.getDocument<Record<string, unknown>>(`subjects/${id}`);
  if (!snap.exists || !snap.data) {
    return { ok: false, status: 404, message: "Mata pelajaran tidak ditemukan." };
  }

  const schedules = await loadClassSchedules(firestore);
  const usingClass = schedules.find((schedule) =>
    schedule.slots.some((slot) => slot.subjectId === id),
  );
  if (usingClass) {
    return {
      ok: false,
      status: 409,
      message: `Mata pelajaran ini masih dipakai pada jadwal kelas ${usingClass.className}. Hapus dari jadwal kelas terlebih dahulu.`,
    };
  }

  const code = typeof snap.data.code === "string" ? snap.data.code : id;
  await firestore.deleteDocument(`subjects/${id}`);
  await writeActivityLog(firestore, {
    action: "subject_deleted",
    actorUid: actor.uid,
    targetType: "subject",
    targetId: id,
    metadata: { code },
  });

  return { ok: true, data: { id } };
}

export async function upsertClassSchedule(
  firestore: FirestoreClient,
  classId: string,
  input: UpsertClassScheduleInput,
  actor: Pick<StaffProfile, "uid" | "name">,
): Promise<StoreOutcome<ClassScheduleRecord>> {
  const [classSnap, subjects, currentScheduleSnap] = await Promise.all([
    firestore.getDocument<Partial<ClassRecord>>(`classes/${classId}`),
    loadSubjects(firestore),
    firestore.getDocument<Record<string, unknown>>(`classSchedules/${classId}`),
  ]);

  if (!classSnap.exists || !classSnap.data) {
    return { ok: false, status: 404, message: "Kelas tidak ditemukan." };
  }

  const settings = await loadSchoolSettings(firestore);
  const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
  const currentSchedule =
    currentScheduleSnap.exists && currentScheduleSnap.data
      ? hydrateClassScheduleRecord(classId, currentScheduleSnap.data)
      : null;
  const existingSubjectIds = new Set(currentSchedule?.slots.map((slot) => slot.subjectId) ?? []);

  const enrichedSlots: ClassScheduleSlot[] = [];
  for (const slot of input.slots) {
    const subject = subjectById.get(slot.subjectId);
    if (!subject) {
      return {
        ok: false,
        status: 400,
        message: "Ada mata pelajaran yang tidak ditemukan. Muat ulang daftar lalu coba lagi.",
      };
    }
    if (!subject.active && !existingSubjectIds.has(subject.id)) {
      return {
        ok: false,
        status: 400,
        message: `Mata pelajaran "${subject.name}" sedang nonaktif dan tidak dapat ditambahkan ke jadwal baru.`,
      };
    }
    enrichedSlots.push({
      dayOfWeek: slot.dayOfWeek,
      period: slot.period,
      startTime: slot.startTime,
      endTime: slot.endTime,
      subjectId: subject.id,
      subjectCode: subject.code,
      subjectName: subject.name,
      teacherName: slot.teacherName ?? null,
    });
  }

  const className =
    typeof classSnap.data.name === "string" && classSnap.data.name.trim().length > 0
      ? classSnap.data.name.trim()
      : classId;
  const schoolYear =
    typeof classSnap.data.academicYear === "string" && classSnap.data.academicYear.trim().length > 0
      ? classSnap.data.academicYear.trim()
      : settings.academicYear;
  const nowIso = new Date().toISOString();

  const record: ClassScheduleRecord = {
    classId,
    className,
    grade: normalizeClassGrade(classSnap.data.grade, className),
    schoolYear,
    slots: sortClassScheduleSlots(enrichedSlots),
    updatedBy: actor.uid,
    updatedByName: actor.name,
    updatedAt: nowIso,
  };

  await firestore.setDocument(
    `classSchedules/${classId}`,
    record as unknown as Record<string, unknown>,
  );
  await writeActivityLog(firestore, {
    action: "class_schedule_updated",
    actorUid: actor.uid,
    targetType: "classSchedule",
    targetId: classId,
    classId,
    metadata: {
      className: record.className,
      slotCount: record.slots.length,
    },
    createdAt: nowIso,
  });

  return { ok: true, data: record };
}

function enrichScheduleWithSubjects(
  schedule: ClassScheduleRecord,
  subjectById: ReadonlyMap<string, SubjectRecord>,
): ClassScheduleRecord {
  const slots = sortClassScheduleSlots(
    schedule.slots.map((slot) => {
      const subject = subjectById.get(slot.subjectId);
      return {
        ...slot,
        subjectCode: subject?.code ?? slot.subjectCode ?? "",
        subjectName: subject?.name ?? slot.subjectName,
      };
    }),
  );
  return { ...schedule, slots };
}

function toScheduleClassOptions(classes: readonly ClassRecord[]): PublicScheduleClassOption[] {
  return [...classes]
    .sort((left, right) => idCollator.compare(left.name, right.name))
    .map((cls) => ({
      classId: cls.id,
      className: cls.name,
      grade: normalizeClassGrade(cls.grade, cls.name),
    }));
}

function buildEmptySchedule(cls: ClassRecord, schoolYear: string): ClassScheduleRecord {
  return {
    classId: cls.id,
    className: cls.name,
    grade: normalizeClassGrade(cls.grade, cls.name),
    schoolYear: cls.academicYear || schoolYear,
    slots: [],
    updatedBy: "system",
    updatedAt: "",
  };
}

function toPublicClassSchedule(schedule: ClassScheduleRecord): PublicClassSchedule {
  return {
    classId: schedule.classId,
    className: schedule.className,
    grade: schedule.grade,
    schoolYear: schedule.schoolYear,
    slots: sortClassScheduleSlots(schedule.slots).map((slot) => ({
      dayOfWeek: slot.dayOfWeek,
      period: slot.period,
      startTime: slot.startTime,
      endTime: slot.endTime,
      subjectCode: slot.subjectCode ?? "",
      subjectName: slot.subjectName,
      teacherName: slot.teacherName ?? null,
    })),
    updatedAt: schedule.updatedAt || null,
  };
}

export async function buildStaffClassSchedulesResponse(
  firestore: FirestoreClient,
  requestedClassId?: string,
): Promise<StoreOutcome<StaffClassSchedulesResponse>> {
  const settings = await loadSchoolSettings(firestore);
  const [classes, subjects, rawSchedules] = await Promise.all([
    loadClassesForAcademicYear(firestore, settings.academicYear),
    loadSubjects(firestore),
    loadClassSchedules(firestore),
  ]);

  const classOptions = toScheduleClassOptions(classes);
  const subjectById = new Map(subjects.map((subject) => [subject.id, subject]));
  const scheduleByClassId = new Map(
    rawSchedules
      .filter((schedule) => schedule.schoolYear === settings.academicYear)
      .map((schedule) => [schedule.classId, enrichScheduleWithSubjects(schedule, subjectById)]),
  );

  const schedules: ClassScheduleRecord[] = classes
    .sort((left, right) => idCollator.compare(left.name, right.name))
    .map((cls) => scheduleByClassId.get(cls.id) ?? buildEmptySchedule(cls, settings.academicYear));

  let selectedClassId: string | null = classOptions[0]?.classId ?? null;
  if (requestedClassId) {
    const matched = classes.find((cls) => cls.id === requestedClassId);
    if (!matched) {
      return { ok: false, status: 404, message: "Kelas tidak ditemukan." };
    }
    selectedClassId = matched.id;
  }

  const selectedSchedule = selectedClassId
    ? (schedules.find((item) => item.classId === selectedClassId) ?? null)
    : null;

  const response = StaffClassSchedulesResponseSchema.parse({
    academicYear: settings.academicYear,
    classes: classOptions,
    selectedClassId,
    schedule: selectedSchedule,
    schedules,
  });

  return { ok: true, data: response };
}

export async function buildPublicSchedulesResponse(
  firestore: FirestoreClient,
  requestedClassId?: string,
): Promise<StoreOutcome<PublicSchedulesResponse>> {
  const settings = await loadSchoolSettings(firestore);
  const staffResult = await buildStaffClassSchedulesResponse(firestore, requestedClassId);
  if (!staffResult.ok) {
    return staffResult;
  }

  const publicSchedules = staffResult.data.schedules.map((item) => toPublicClassSchedule(item));
  const selectedSchedule = staffResult.data.selectedClassId
    ? (publicSchedules.find((item) => item.classId === staffResult.data.selectedClassId) ?? null)
    : null;

  const safeResponse = PublicSchedulesResponseSchema.parse({
    schoolName: settings.schoolName,
    academicYear: staffResult.data.academicYear,
    selectedClassId: staffResult.data.selectedClassId,
    classes: staffResult.data.classes,
    schedule: selectedSchedule,
    schedules: publicSchedules,
  });

  return { ok: true, data: safeResponse };
}

function buildPublicTodayAttendance(
  settings: SchoolSettings,
  summary: Awaited<ReturnType<typeof getOrCreateDailySummary>>,
  classes: readonly ClassRecord[],
  todaySchedule: ReturnType<typeof resolveScheduleForDateFromSources>,
  clock: ReturnType<typeof resolveSchoolClock>,
): PublicTodayAttendanceSummary {
  const classGradeById = new Map(
    classes.map((cls) => [cls.id, normalizeClassGrade(cls.grade, cls.name)]),
  );
  const bucketByClassId = new Map(summary.classes.map((bucket) => [bucket.classId, bucket]));
  const scopedClosedClasses = summary.scopedClosedClasses ?? {};

  const classMap = new Map<
    string,
    { classId: string; className: string; grade: ReturnType<typeof normalizeClassGrade> }
  >();
  for (const cls of classes) {
    classMap.set(cls.id, {
      classId: cls.id,
      className: cls.name,
      grade: normalizeClassGrade(cls.grade, cls.name),
    });
  }
  for (const bucket of summary.classes) {
    if (!classMap.has(bucket.classId)) {
      classMap.set(bucket.classId, {
        classId: bucket.classId,
        className: bucket.className,
        grade: classGradeById.get(bucket.classId) ?? normalizeClassGrade(null, bucket.className),
      });
    }
  }

  let totalActiveStudents = 0;
  let totalHadir = 0;
  let totalTerlambat = 0;
  let totalIzin = 0;
  let totalSakit = 0;
  let totalDispensasi = 0;
  let totalAlfa = 0;
  let totalBelumHadir = 0;
  let totalEffectiveSchoolStudents = 0;

  const classCounts: PublicClassAttendanceCount[] = [...classMap.values()]
    .sort((left, right) => idCollator.compare(left.className, right.className))
    .map((cls) => {
      const bucket = bucketByClassId.get(cls.classId);
      const scopedReason = scopedClosedClasses[cls.classId] ?? null;
      const isClosed = !todaySchedule.isSchoolDay || Boolean(scopedReason);
      const closedReason = !todaySchedule.isSchoolDay
        ? (todaySchedule.holidayName ?? todaySchedule.closedReasonMessage ?? "Bukan hari sekolah.")
        : scopedReason;

      const hadir = isClosed ? 0 : (bucket?.present ?? 0);
      const terlambat = isClosed ? 0 : (bucket?.late ?? 0);
      const izin = isClosed ? 0 : (bucket?.excused ?? 0);
      const sakit = isClosed ? 0 : (bucket?.sick ?? 0);
      const dispensasi = isClosed ? 0 : (bucket?.dispensasi ?? 0);
      const alfa = isClosed ? 0 : (bucket?.absent ?? 0);
      const belumHadir = isClosed ? 0 : (bucket?.belumHadir ?? bucket?.unrecorded ?? 0);
      const activeStudents = isClosed ? 0 : (bucket?.activeStudents ?? 0);
      const effectiveSchoolStudents = isClosed
        ? 0
        : (bucket?.effectiveSchoolStudents ?? hadir + terlambat + izin + sakit + dispensasi + alfa);

      totalActiveStudents += activeStudents;
      totalHadir += hadir;
      totalTerlambat += terlambat;
      totalIzin += izin;
      totalSakit += sakit;
      totalDispensasi += dispensasi;
      totalAlfa += alfa;
      totalBelumHadir += belumHadir;
      totalEffectiveSchoolStudents += effectiveSchoolStudents;

      return {
        classId: cls.classId,
        className: cls.className,
        grade: cls.grade,
        activeStudents,
        hadir,
        terlambat,
        izin,
        sakit,
        dispensasi,
        alfa,
        belumHadir,
        effectiveSchoolStudents,
        attendancePercent: isClosed
          ? null
          : computeAttendancePercent(
              { present: hadir, late: terlambat, dispensasi },
              effectiveSchoolStudents,
            ),
        isClosed,
        closedReason,
      };
    });

  const isFinal = !todaySchedule.isSchoolDay || Boolean(summary.isFinal);
  const todayNotFinalNotice =
    todaySchedule.isSchoolDay && !isFinal
      ? formatTodayNotFinalNotice(clock.timeHHmm, settings.timezone)
      : null;

  return {
    dateKey: clock.dateKey,
    weekday: clock.weekday,
    isSchoolDay: todaySchedule.isSchoolDay,
    closedReasonType: todaySchedule.closedReasonType,
    closedReasonMessage: todaySchedule.closedReasonMessage,
    holidayName: todaySchedule.holidayName,
    isFinal,
    todayNotFinalNotice,
    openScanTime: todaySchedule.openScanTime,
    arrivalStartTime: todaySchedule.arrivalStartTime,
    lateCutoff: todaySchedule.lateCutoff,
    closeScanTime: todaySchedule.closeScanTime,
    totals: {
      activeStudents: totalActiveStudents,
      hadir: totalHadir,
      terlambat: totalTerlambat,
      izin: totalIzin,
      sakit: totalSakit,
      dispensasi: totalDispensasi,
      alfa: totalAlfa,
      belumHadir: totalBelumHadir,
      effectiveSchoolStudents: totalEffectiveSchoolStudents,
      attendancePercent: computeAttendancePercent(
        { present: totalHadir, late: totalTerlambat, dispensasi: totalDispensasi },
        totalEffectiveSchoolStudents,
      ),
    },
    classes: classCounts,
    generatedAt: summary.generatedAt,
  };
}

export async function buildPublicOverviewResponse(
  firestore: FirestoreClient,
  now = new Date(),
): Promise<PublicOverview> {
  const settings = await loadSchoolSettings(firestore);
  const clock = resolveSchoolClock(now, settings.timezone);
  const todayDateKey = clock.dateKey;
  const publicRecapEnabled = settings.publicRecapEnabled !== false;

  const [allAnnouncements, classes, schoolDaySnap, scheduleSources] = await Promise.all([
    loadAnnouncements(firestore),
    publicRecapEnabled
      ? loadClassesForAcademicYear(firestore, settings.academicYear)
      : Promise.resolve([] as ClassRecord[]),
    publicRecapEnabled
      ? firestore.getDocument<Record<string, unknown>>(`schoolDays/${todayDateKey}`)
      : Promise.resolve(null),
    publicRecapEnabled
      ? loadScheduleSources(firestore, { todayOverrideDateKey: todayDateKey })
      : Promise.resolve(null),
  ]);

  const activeAnnouncements = allAnnouncements
    .filter((item) => isAnnouncementActiveForDate(item, todayDateKey, clock.nowIso))
    .map((item) => ({
      id: item.id,
      title: item.title,
      body: item.body,
      publishStartAt: item.publishStartAt,
      publishEndAt: item.publishEndAt,
      updatedAt: item.updatedAt,
    }));

  let todayAttendance: PublicTodayAttendanceSummary | null = null;
  if (publicRecapEnabled && scheduleSources) {
    const schoolDay =
      schoolDaySnap?.exists && schoolDaySnap.data
        ? hydrateSchoolDayEntry(todayDateKey, schoolDaySnap.data)
        : null;
    const todaySchedule = resolveScheduleForDateFromSources({
      dateKey: todayDateKey,
      todayDateKey,
      weekday: clock.weekday,
      settings,
      schoolDay,
      sources: scheduleSources,
    });
    const summary = await getOrCreateDailySummary({
      firestore,
      settings,
      dateKey: todayDateKey,
      todayDateKey,
      nowTimeHHmm: clock.timeHHmm,
      useLiveCache: true,
      preloaded: {
        classes,
        schoolDay,
        scheduleSources,
      },
    });
    todayAttendance = buildPublicTodayAttendance(settings, summary, classes, todaySchedule, clock);
  }

  return PublicOverviewSchema.parse({
    school: {
      schoolName: settings.schoolName,
      schoolAddress: settings.schoolAddress ?? null,
      schoolCity: settings.schoolCity ?? null,
      academicYear: settings.academicYear,
      timezone: settings.timezone,
      logoSquareUrl: resolvePublicLogoUrl(settings.logoSquareKey, DEFAULT_PUBLIC_SQUARE_LOGO_URL),
      logoLandscapeUrl: resolvePublicLogoUrl(
        settings.logoLandscapeKey,
        DEFAULT_PUBLIC_LANDSCAPE_LOGO_URL,
      ),
      privacyNoticeText: settings.privacyNoticeText?.trim() || DEFAULT_PRIVACY_NOTICE_TEXT,
    },
    publicRecapEnabled,
    announcements: activeAnnouncements,
    todayAttendance,
  });
}
