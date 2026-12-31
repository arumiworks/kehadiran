import type { AttendanceEntryRecord } from "../../shared/attendance.ts";
import {
  evaluateDailyAttendanceStatus,
  extractEntryFacts,
  isStudentActiveOnDate,
} from "../../shared/attendance-status.ts";
import { resolveStudentHolidayForDate } from "../../shared/calendar.ts";
import { normalizeClassGrade, type SchoolGrade } from "../../shared/domain.ts";
import { LEAVE_TYPE_LABELS, type LeaveRequestRecord } from "../../shared/leaves.ts";
import { SYNC_SESSION_STALE_MS } from "../../shared/scan-offline.ts";
import {
  DEFAULT_SCHOOL_SETTINGS,
  type SchoolSettings,
  type StaffProfile,
} from "../../shared/schemas.ts";
import { isValidParentWhatsapp, type StudentRecord } from "../../shared/students.ts";
import {
  computeWaNextRetryIso,
  DEFAULT_WA_TEMPLATES,
  evaluateAbsentNoticeGuards,
  formatWaDateIndonesian,
  formatWaDateRangeIndonesian,
  formatWaTimeIndonesian,
  makeWaHoldDocId,
  makeWaIdempotencyKey,
  makeWaOutboxDocId,
  maskWhatsappPhone,
  type OfflineScannerSession,
  renderWaTemplate,
  type UpdateWaSettingsInput,
  type UpdateWaTemplateInput,
  WA_ARRIVAL_FLOOR_PERCENT_DEFAULT,
  WA_ARRIVAL_FLOOR_PERCENT_MAX,
  WA_ARRIVAL_FLOOR_PERCENT_MIN,
  WA_DELAY_MINUTES_DEFAULT,
  WA_DELAY_MINUTES_MAX,
  WA_DELAY_MINUTES_MIN,
  WA_EVENT_TYPES,
  WA_OUTBOX_MAX_PER_TICK,
  type WaEventType,
  type WaHoldRecord,
  WaHoldRecordSchema,
  type WaHoldReleaseResponse,
  type WaHoldTodayResponse,
  type WaOutboxListQuery,
  type WaOutboxListResponse,
  type WaOutboxRecord,
  WaOutboxRecordSchema,
  type WaOutboxSourceType,
  type WaSettings,
  type WaTemplateRecord,
  type WaTestSendInput,
} from "../../shared/whatsapp.ts";
import { writeActivityLog } from "./activity-log.ts";
import {
  type ArrivalCloseTickContext,
  loadApprovedLeavesCoveringDate,
} from "./attendance-engine.ts";
import {
  hydrateAttendanceEntry,
  loadScheduleSources,
  resolveScheduleForDateFromSources,
  resolveSchoolClock,
} from "./attendance-store.ts";
import { inspectWorkerEnv, type WorkerEnvInput } from "./env.ts";
import {
  type FirestoreBatchOperation,
  type FirestoreClient,
  FirestoreConflictError,
} from "./firestore.ts";
import { sendFonnteMessage } from "./fonnte.ts";
import { formatSchoolDateKey, hydrateSchoolSettings, loadSchoolYears } from "./school-data.ts";
import {
  loadClassesForAcademicYear,
  loadStudentsForAcademicYear,
  resolvePagedListLimit,
} from "./student-store.ts";

const DEFAULT_OUTBOX_LIMIT = 25;
const MAX_OUTBOX_LIMIT = 100;
const EXPIRED_PRIOR_DAY_MESSAGE = "Melewati batas hari kejadian.";
const STUDENT_NO_LONGER_ABSENT_MESSAGE =
  "Dibatalkan otomatis karena siswa tidak lagi berstatus Alfa.";
const MISSING_TOKEN_ENABLE_MESSAGE =
  "Kunci layanan WhatsApp belum dipasang di server. Hubungi pengelola server sebelum mengaktifkan notifikasi.";
const MISSING_TOKEN_TEST_MESSAGE =
  "Kunci layanan WhatsApp belum dipasang di server. Hubungi pengelola server sebelum mengirim pesan uji.";

interface OutboxCursor {
  createdAt: string;
  id: string;
}

function encodeOutboxCursor(cursor: OutboxCursor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeOutboxCursor(raw: string): OutboxCursor | null {
  try {
    const normalized = raw.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Partial<OutboxCursor>;
    if (
      typeof parsed.createdAt !== "string" ||
      typeof parsed.id !== "string" ||
      !parsed.createdAt ||
      !parsed.id
    ) {
      return null;
    }
    return { createdAt: parsed.createdAt, id: parsed.id };
  } catch {
    return null;
  }
}

function compareNewestFirst(
  left: { createdAt: string; id: string },
  right: { createdAt: string; id: string },
): number {
  const byTime = right.createdAt.localeCompare(left.createdAt);
  if (byTime !== 0) {
    return byTime;
  }
  return right.id.localeCompare(left.id);
}

function compareOldestFirst(
  left: { createdAt: string; id: string },
  right: { createdAt: string; id: string },
): number {
  const byTime = left.createdAt.localeCompare(right.createdAt);
  if (byTime !== 0) {
    return byTime;
  }
  return left.id.localeCompare(right.id);
}

function normalizeBoundedInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value === "number" && Number.isInteger(value) && value >= min && value <= max) {
    return value;
  }
  return fallback;
}

function extractWaSettingsFields(raw: Partial<SchoolSettings> | null | undefined): {
  waEnabled: boolean;
  waDelayMinutes: number;
  waArrivalFloorPercent: number;
} {
  return {
    waEnabled: typeof raw?.waEnabled === "boolean" ? raw.waEnabled : false,
    waDelayMinutes: normalizeBoundedInt(
      raw?.waDelayMinutes,
      WA_DELAY_MINUTES_MIN,
      WA_DELAY_MINUTES_MAX,
      WA_DELAY_MINUTES_DEFAULT,
    ),
    waArrivalFloorPercent: normalizeBoundedInt(
      raw?.waArrivalFloorPercent,
      WA_ARRIVAL_FLOOR_PERCENT_MIN,
      WA_ARRIVAL_FLOOR_PERCENT_MAX,
      WA_ARRIVAL_FLOOR_PERCENT_DEFAULT,
    ),
  };
}

async function loadSchoolSettingsWithWa(
  firestore: FirestoreClient,
): Promise<{ exists: boolean; settings: SchoolSettings }> {
  const snap = await firestore.getDocument<Partial<SchoolSettings>>("settings/school");
  const hydrated = hydrateSchoolSettings(snap);
  const waFields = extractWaSettingsFields(snap.data);
  return {
    exists: snap.exists,
    settings: {
      ...hydrated,
      ...waFields,
    },
  };
}

function hydrateWaTemplate(
  eventType: WaEventType,
  raw: Partial<WaTemplateRecord> | null | undefined,
): WaTemplateRecord {
  const fallback = DEFAULT_WA_TEMPLATES[eventType];
  const rawBody = typeof raw?.body === "string" ? raw.body.trim() : "";
  const body = rawBody.length >= 10 && rawBody.length <= 1000 ? rawBody : fallback.body;
  const enabled = typeof raw?.enabled === "boolean" ? raw.enabled : fallback.enabled;

  return {
    eventType,
    enabled,
    body,
    updatedBy: typeof raw?.updatedBy === "string" && raw.updatedBy.trim() ? raw.updatedBy : null,
    updatedByName:
      typeof raw?.updatedByName === "string" && raw.updatedByName.trim() ? raw.updatedByName : null,
    updatedAt: typeof raw?.updatedAt === "string" && raw.updatedAt.trim() ? raw.updatedAt : null,
  };
}

function hydrateWaOutboxRecord(
  docId: string,
  raw: Partial<WaOutboxRecord> | null | undefined,
): WaOutboxRecord | null {
  if (!raw) {
    return null;
  }
  const candidate = {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id : docId,
    idempotencyKey: raw.idempotencyKey,
    studentId: typeof raw.studentId === "string" && raw.studentId.trim() ? raw.studentId : null,
    studentName:
      typeof raw.studentName === "string" && raw.studentName.trim() ? raw.studentName : null,
    className: typeof raw.className === "string" && raw.className.trim() ? raw.className : null,
    dateKey: raw.dateKey,
    eventType: raw.eventType,
    sourceType: raw.sourceType,
    sourceId: raw.sourceId,
    recipientPhone: raw.recipientPhone,
    messageBody: raw.messageBody,
    status: raw.status,
    attempts: typeof raw.attempts === "number" ? raw.attempts : 0,
    nextAttemptAt: typeof raw.nextAttemptAt === "string" ? raw.nextAttemptAt : null,
    sentAt: typeof raw.sentAt === "string" ? raw.sentAt : null,
    ...(typeof raw.claimedAt === "string" && raw.claimedAt.trim()
      ? { claimedAt: raw.claimedAt }
      : {}),
    providerMessageId:
      typeof raw.providerMessageId === "string" && raw.providerMessageId.trim()
        ? raw.providerMessageId
        : null,
    lastError: typeof raw.lastError === "string" && raw.lastError.trim() ? raw.lastError : null,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
  const parsed = WaOutboxRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function hydrateWaHoldRecord(
  docId: string,
  raw: Partial<WaHoldRecord> | null | undefined,
): WaHoldRecord | null {
  if (!raw) {
    return null;
  }
  const candidate = {
    id: typeof raw.id === "string" && raw.id.trim() ? raw.id : docId,
    dateKey: raw.dateKey,
    eventType: raw.eventType ?? "tidak_hadir",
    reason: raw.reason,
    recordedPercent: raw.recordedPercent,
    recordedArrivals: raw.recordedArrivals,
    requiredStudents: raw.requiredStudents,
    unsyncedSessions: raw.unsyncedSessions,
    ...(Array.isArray(raw.offlineScanners) ? { offlineScanners: raw.offlineScanners } : {}),
    floorPercent: raw.floorPercent,
    status: raw.status,
    decidedBy: typeof raw.decidedBy === "string" && raw.decidedBy.trim() ? raw.decidedBy : null,
    decidedByName:
      typeof raw.decidedByName === "string" && raw.decidedByName.trim() ? raw.decidedByName : null,
    decidedAt: typeof raw.decidedAt === "string" && raw.decidedAt.trim() ? raw.decidedAt : null,
    ...(raw.queuedCount !== undefined ? { queuedCount: raw.queuedCount } : {}),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
  const parsed = WaHoldRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function toStaffFacingProviderError(rawError: string): string {
  if (/invalid\s*token|unauthorized|forbidden|http\s*401|http\s*403/i.test(rawError)) {
    return "Layanan WhatsApp menolak kunci akses yang dipasang di server. Hubungi pengelola server.";
  }
  return rawError
    .replace(
      /\b(csrf|origin|cursor|token|firestore|cloudflare|worker|database|terkonfigurasi)\b/gi,
      "sistem",
    )
    .trim();
}

async function isDateInsideActiveSchoolYear(
  firestore: FirestoreClient,
  settings: SchoolSettings,
  dateKey: string,
): Promise<boolean> {
  const schoolYears = await loadSchoolYears(firestore);
  const matched =
    (settings.activeSchoolYearId
      ? schoolYears.find((year) => year.id === settings.activeSchoolYearId)
      : undefined) ??
    schoolYears.find((year) => year.isActive) ??
    schoolYears.find((year) => year.name === settings.academicYear);
  if (!matched) {
    return true;
  }
  return matched.startDate <= dateKey && dateKey <= matched.endDate;
}

function truncateMessageBody(body: string): string {
  const trimmed = body.trim();
  if (trimmed.length <= 1200) {
    return trimmed;
  }
  return trimmed.slice(0, 1200);
}

async function createOutboxDocIfAbsent(
  firestore: FirestoreClient,
  record: WaOutboxRecord,
): Promise<boolean> {
  try {
    await firestore.setDocument(
      `waOutbox/${record.id}`,
      record as unknown as Record<string, unknown>,
      { currentDocumentExists: false },
    );
    return true;
  } catch (error) {
    if (error instanceof FirestoreConflictError) {
      return false;
    }
    throw error;
  }
}

export async function getWaSettings(
  firestore: FirestoreClient,
  env: WorkerEnvInput,
): Promise<WaSettings> {
  const { settings } = await loadSchoolSettingsWithWa(firestore);
  const resolvedEnv = inspectWorkerEnv(env);
  return {
    waEnabled: settings.waEnabled ?? false,
    waDelayMinutes: settings.waDelayMinutes ?? WA_DELAY_MINUTES_DEFAULT,
    waArrivalFloorPercent: settings.waArrivalFloorPercent ?? WA_ARRIVAL_FLOOR_PERCENT_DEFAULT,
    hasFonnteToken: resolvedEnv.hasFonnteToken,
  };
}

export async function updateWaSettings(options: {
  firestore: FirestoreClient;
  env: WorkerEnvInput;
  actor: Pick<StaffProfile, "uid" | "name">;
  input: UpdateWaSettingsInput;
  now?: Date;
}): Promise<{ ok: true; settings: WaSettings } | { ok: false; status: 422; message: string }> {
  const resolvedEnv = inspectWorkerEnv(options.env);
  if (options.input.waEnabled && !resolvedEnv.hasFonnteToken) {
    return {
      ok: false,
      status: 422,
      message: MISSING_TOKEN_ENABLE_MESSAGE,
    };
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  const { exists } = await loadSchoolSettingsWithWa(options.firestore);
  const waPatch = {
    waEnabled: options.input.waEnabled,
    waDelayMinutes: options.input.waDelayMinutes,
    waArrivalFloorPercent: options.input.waArrivalFloorPercent,
  };

  if (exists) {
    await options.firestore.patchDocument("settings/school", waPatch);
  } else {
    await options.firestore.setDocument("settings/school", {
      ...DEFAULT_SCHOOL_SETTINGS,
      ...waPatch,
    });
  }

  await writeActivityLog(options.firestore, {
    action: "wa_settings_updated",
    actorUid: options.actor.uid,
    targetType: "settings",
    targetId: "school",
    metadata: {
      waEnabled: waPatch.waEnabled,
      waDelayMinutes: waPatch.waDelayMinutes,
      waArrivalFloorPercent: waPatch.waArrivalFloorPercent,
      actorName: options.actor.name,
    },
    createdAt: nowIso,
  });

  return {
    ok: true,
    settings: {
      ...waPatch,
      hasFonnteToken: resolvedEnv.hasFonnteToken,
    },
  };
}

export async function listWaTemplates(firestore: FirestoreClient): Promise<WaTemplateRecord[]> {
  const snaps = await Promise.all(
    WA_EVENT_TYPES.map((eventType) =>
      firestore.getDocument<Partial<WaTemplateRecord>>(`waTemplates/${eventType}`),
    ),
  );
  return WA_EVENT_TYPES.map((eventType, index) => hydrateWaTemplate(eventType, snaps[index]?.data));
}

export async function updateWaTemplate(options: {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid" | "name">;
  eventType: WaEventType;
  input: UpdateWaTemplateInput;
  now?: Date;
}): Promise<WaTemplateRecord> {
  const nowIso = (options.now ?? new Date()).toISOString();
  const record: WaTemplateRecord = {
    eventType: options.eventType,
    enabled: options.input.enabled,
    body: options.input.body.trim(),
    updatedBy: options.actor.uid,
    updatedByName: options.actor.name,
    updatedAt: nowIso,
  };

  await options.firestore.setDocument(
    `waTemplates/${options.eventType}`,
    record as unknown as Record<string, unknown>,
  );

  await writeActivityLog(options.firestore, {
    action: "wa_template_updated",
    actorUid: options.actor.uid,
    targetType: "wa_template",
    targetId: options.eventType,
    metadata: {
      eventType: options.eventType,
      enabled: record.enabled,
      bodyLength: record.body.length,
      actorName: options.actor.name,
    },
    createdAt: nowIso,
  });

  return record;
}

export async function sendWaTestMessage(options: {
  firestore: FirestoreClient;
  env: WorkerEnvInput;
  actor: Pick<StaffProfile, "uid" | "name">;
  input: WaTestSendInput;
  now?: Date;
  fetchFn?: typeof fetch;
}): Promise<
  | { ok: true; maskedPhone: string; providerMessageId: string | null }
  | { ok: false; status: 422 | 502; message: string }
> {
  const resolvedEnv = inspectWorkerEnv(options.env);
  if (!resolvedEnv.fonnteApiToken) {
    return {
      ok: false,
      status: 422,
      message: MISSING_TOKEN_TEST_MESSAGE,
    };
  }

  const now = options.now ?? new Date();
  const { settings } = await loadSchoolSettingsWithWa(options.firestore);
  const clock = resolveSchoolClock(now, settings.timezone);
  const eventType: WaEventType = options.input.eventType ?? "scan_masuk";

  let messageBody = options.input.message?.trim() ?? "";
  if (!messageBody) {
    const templateSnap = await options.firestore.getDocument<Partial<WaTemplateRecord>>(
      `waTemplates/${eventType}`,
    );
    const template = hydrateWaTemplate(eventType, templateSnap.data);
    const statusLabel =
      eventType === "terlambat"
        ? "Terlambat"
        : eventType === "tidak_hadir"
          ? "Alfa"
          : eventType === "izin"
            ? "Izin"
            : "Hadir";
    messageBody = renderWaTemplate(template.body, {
      nama: "Aisyah Putri Ramadhani",
      kelas: "7A",
      tanggal: formatWaDateIndonesian(clock.dateKey),
      jam: formatWaTimeIndonesian(clock.timeHHmm),
      status: statusLabel,
      sekolah: settings.schoolName,
    });
  }

  const maskedPhone = maskWhatsappPhone(options.input.phone);
  const result = await sendFonnteMessage({
    apiToken: resolvedEnv.fonnteApiToken,
    recipientPhone: options.input.phone,
    messageBody: truncateMessageBody(messageBody),
    fetchFn: options.fetchFn,
  });

  await writeActivityLog(options.firestore, {
    action: "wa_test_sent",
    actorUid: options.actor.uid,
    targetType: "wa_test",
    targetId: eventType,
    metadata: {
      maskedPhone,
      eventType,
      ok: result.ok,
      providerMessageId: result.ok ? result.providerMessageId : null,
      actorName: options.actor.name,
    },
    createdAt: clock.nowIso,
  });

  if (!result.ok) {
    return {
      ok: false,
      status: 502,
      message: toStaffFacingProviderError(result.error),
    };
  }

  return {
    ok: true,
    maskedPhone,
    providerMessageId: result.providerMessageId,
  };
}

interface AbsentEvalContext {
  settings: SchoolSettings;
  clock: ReturnType<typeof resolveSchoolClock>;
  isSchoolDay: boolean;
  closeScanTime: string;
  lateCutoff: string;
  scopedHolidays: ReturnType<typeof resolveScheduleForDateFromSources>["scopedHolidays"];
  classGradeById: Map<string, SchoolGrade | null>;
  approvedLeaves: Awaited<ReturnType<typeof loadApprovedLeavesCoveringDate>>;
}

async function loadAbsentEvalContext(options: {
  firestore: FirestoreClient;
  settings: SchoolSettings;
  clock: ReturnType<typeof resolveSchoolClock>;
  preloaded?: Pick<ArrivalCloseTickContext, "effectiveSchedule" | "classes">;
}): Promise<AbsentEvalContext> {
  const { firestore, settings, clock, preloaded } = options;
  const [effectiveSchedule, classes, approvedLeaves] = await Promise.all([
    preloaded?.effectiveSchedule
      ? Promise.resolve(preloaded.effectiveSchedule)
      : Promise.all([
          firestore.getDocument<Record<string, unknown>>(`schoolDays/${clock.dateKey}`),
          loadScheduleSources(firestore, { todayOverrideDateKey: clock.dateKey }),
        ]).then(([schoolDaySnap, scheduleSources]) =>
          resolveScheduleForDateFromSources({
            dateKey: clock.dateKey,
            todayDateKey: clock.dateKey,
            weekday: clock.weekday,
            settings,
            schoolDaySnap,
            sources: scheduleSources,
          }),
        ),
    preloaded?.classes
      ? Promise.resolve(preloaded.classes)
      : loadClassesForAcademicYear(firestore, settings.academicYear),
    loadApprovedLeavesCoveringDate(firestore, clock.dateKey),
  ]);

  return {
    settings,
    clock,
    isSchoolDay: effectiveSchedule.isSchoolDay,
    closeScanTime: effectiveSchedule.closeScanTime,
    lateCutoff: effectiveSchedule.lateCutoff,
    scopedHolidays: effectiveSchedule.scopedHolidays,
    classGradeById: new Map<string, SchoolGrade | null>(
      classes.map((cls) => [cls.id, cls.grade ?? null]),
    ),
    approvedLeaves,
  };
}

function isStudentStillAbsentInContext(
  ctx: AbsentEvalContext,
  student: Partial<StudentRecord> | null | undefined,
  entry: Partial<AttendanceEntryRecord> | null | undefined,
  studentId: string,
): boolean {
  if (!ctx.isSchoolDay || !student) {
    return false;
  }
  const activePeriods = Array.isArray(student.activePeriods) ? student.activePeriods : [];
  if (!student.active && activePeriods.length === 0) {
    return false;
  }
  const studentForDate: Pick<StudentRecord, "active" | "activePeriods" | "createdAt"> = {
    active: student.active !== false,
    activePeriods,
    createdAt: typeof student.createdAt === "string" ? student.createdAt : "",
  };
  if (
    !isStudentActiveOnDate(
      studentForDate as StudentRecord,
      ctx.clock.dateKey,
      ctx.settings.timezone,
    )
  ) {
    return false;
  }
  const classId = typeof student.classId === "string" ? student.classId : "";
  const className = typeof student.className === "string" ? student.className : "";
  const grade = normalizeClassGrade(ctx.classGradeById.get(classId), className);
  const holiday = resolveStudentHolidayForDate(ctx.scopedHolidays, {
    classId,
    className,
    grade,
  });
  if (holiday) {
    return false;
  }
  if (ctx.approvedLeaves.has(studentId)) {
    return false;
  }
  const hydratedEntry = entry ? hydrateAttendanceEntry(studentId, entry) : null;
  const facts = extractEntryFacts(hydratedEntry);
  const evaluated = evaluateDailyAttendanceStatus({
    dateKey: ctx.clock.dateKey,
    todayDateKey: ctx.clock.dateKey,
    nowTimeHHmm: ctx.clock.timeHHmm,
    closeScanTime: ctx.closeScanTime,
    lateCutoff: ctx.lateCutoff,
    isEffectiveSchoolDay: true,
    isStudentActive: true,
    approvedLeave: null,
    scanEvent: facts.scanEvent,
    manualEvent: facts.manualEvent,
    correction: facts.correction,
    legacyAbsenceStatus: facts.legacyAbsenceStatus,
  });
  return (
    evaluated.kind === "belum_hadir" ||
    (evaluated.kind === "recorded" && evaluated.status === "absent")
  );
}

/**
 * Cancels a pending tidak_hadir outbox notice for a student on the given date.
 * Common case (no pending notice) uses a single getDocument call; if present and pending,
 * cancels inside a transaction so it never clobbers a concurrently claimed sending/sent item.
 */
export async function cancelPendingAbsentWaNotice(options: {
  firestore: FirestoreClient;
  studentId: string;
  dateKey: string;
  reason?: string;
  now?: Date;
}): Promise<{ cancelled: boolean }> {
  try {
    const docId = makeWaOutboxDocId(
      makeWaIdempotencyKey({
        eventType: "tidak_hadir",
        studentId: options.studentId,
        dateKey: options.dateKey,
      }),
    );
    const path = `waOutbox/${docId}`;
    const snap = await options.firestore.getDocument<Partial<WaOutboxRecord>>(path);
    if (!snap.exists || !snap.data || snap.data.status !== "pending") {
      return { cancelled: false };
    }
    const reason = options.reason ?? "Dibatalkan otomatis karena status kehadiran siswa berubah.";
    const nowIso = (options.now ?? new Date()).toISOString();
    const cancelled = await options.firestore.runTransaction<boolean>(async (tx) => {
      const latest = await tx.get<Partial<WaOutboxRecord>>(path);
      if (!latest.exists || !latest.data || latest.data.status !== "pending") {
        return false;
      }
      tx.update(path, {
        status: "cancelled",
        nextAttemptAt: null,
        lastError: reason,
        updatedAt: nowIso,
      });
      return true;
    });
    return { cancelled };
  } catch (error) {
    console.warn(
      "[wa-cancel-absent] Failed to cancel pending absent notice:",
      options.studentId,
      options.dateKey,
      error instanceof Error ? error.name : "error",
    );
    return { cancelled: false };
  }
}

export async function listWaOutbox(options: {
  firestore: FirestoreClient;
  query: WaOutboxListQuery;
  now?: Date;
}): Promise<WaOutboxListResponse> {
  let effectiveDateKey = options.query.dateKey;
  if (!effectiveDateKey) {
    const { settings } = await loadSchoolSettingsWithWa(options.firestore);
    effectiveDateKey = resolveSchoolClock(options.now ?? new Date(), settings.timezone).dateKey;
  }

  const rows = await options.firestore.runQuery<Partial<WaOutboxRecord>>({
    from: [{ collectionId: "waOutbox" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "dateKey" },
        op: "EQUAL",
        value: { stringValue: effectiveDateKey },
      },
    },
  });

  const dateItems: WaOutboxRecord[] = [];
  for (const row of rows) {
    const hydrated = hydrateWaOutboxRecord(row.id, row.data);
    if (hydrated && hydrated.dateKey === effectiveDateKey) {
      dateItems.push(hydrated);
    }
  }

  const scopedItems = dateItems.filter((item) => {
    if (options.query.eventType && item.eventType !== options.query.eventType) {
      return false;
    }
    return true;
  });

  const counts = {
    pending: 0,
    sending: 0,
    sent: 0,
    failed: 0,
    uncertain: 0,
    cancelled: 0,
  };
  for (const item of scopedItems) {
    counts[item.status] += 1;
  }

  const filtered = scopedItems
    .filter((item) => {
      if (!options.query.status) {
        return true;
      }
      if (options.query.status === "uncertain") {
        return item.status === "uncertain" || item.status === "sending";
      }
      return item.status === options.query.status;
    })
    .sort(compareNewestFirst);

  const resolvedLimit = resolvePagedListLimit(
    options.query.limit,
    DEFAULT_OUTBOX_LIMIT,
    MAX_OUTBOX_LIMIT,
  );
  const limit = resolvedLimit.mode === "all" ? MAX_OUTBOX_LIMIT : resolvedLimit.limit;

  const decodedCursor = options.query.cursor?.trim()
    ? decodeOutboxCursor(options.query.cursor.trim())
    : null;

  let startIndex = 0;
  if (decodedCursor) {
    const exactIndex = filtered.findIndex(
      (item) => item.id === decodedCursor.id && item.createdAt === decodedCursor.createdAt,
    );
    if (exactIndex >= 0) {
      startIndex = exactIndex + 1;
    } else {
      const fallbackIndex = filtered.findIndex(
        (item) => compareNewestFirst(item, decodedCursor) > 0,
      );
      startIndex = fallbackIndex >= 0 ? fallbackIndex : filtered.length;
    }
  }

  const page = filtered.slice(startIndex, startIndex + limit);
  const lastItem = page[page.length - 1];
  const nextCursor =
    startIndex + limit < filtered.length && lastItem
      ? encodeOutboxCursor({ createdAt: lastItem.createdAt, id: lastItem.id })
      : null;

  return {
    items: page,
    nextCursor,
    totalCount: filtered.length,
    dateKey: effectiveDateKey,
    counts,
  };
}

export async function retryWaOutboxItem(options: {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid" | "name">;
  id: string;
  now?: Date;
}): Promise<
  { ok: true; item: WaOutboxRecord } | { ok: false; status: 404 | 422; message: string }
> {
  const { settings } = await loadSchoolSettingsWithWa(options.firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  const path = `waOutbox/${options.id}`;

  const preSnap = await options.firestore.getDocument<Partial<WaOutboxRecord>>(path);
  let cancelReason: string | null = null;
  if (preSnap.exists && preSnap.data) {
    const candidate = hydrateWaOutboxRecord(options.id, preSnap.data);
    if (
      candidate &&
      candidate.status === "failed" &&
      candidate.dateKey === clock.dateKey &&
      candidate.eventType === "tidak_hadir" &&
      candidate.studentId
    ) {
      const [ctx, studentSnap, entrySnap] = await Promise.all([
        loadAbsentEvalContext({ firestore: options.firestore, settings, clock }),
        options.firestore.getDocument<Partial<StudentRecord>>(`students/${candidate.studentId}`),
        options.firestore.getDocument<Partial<AttendanceEntryRecord>>(
          `attendanceDays/${clock.dateKey}/entries/${candidate.studentId}`,
        ),
      ]);
      const stillAbsent = isStudentStillAbsentInContext(
        ctx,
        studentSnap.exists ? studentSnap.data : null,
        entrySnap.exists ? entrySnap.data : null,
        candidate.studentId,
      );
      if (!stillAbsent) {
        cancelReason = STUDENT_NO_LONGER_ABSENT_MESSAGE;
      }
    }
  }

  const result = await options.firestore.runTransaction<
    { ok: true; item: WaOutboxRecord } | { ok: false; status: 404 | 422; message: string }
  >(async (tx) => {
    const snap = await tx.get<Partial<WaOutboxRecord>>(path);
    if (!snap.exists || !snap.data) {
      return {
        ok: false,
        status: 404,
        message: "Pesan antrean tidak ditemukan.",
      };
    }

    const current = hydrateWaOutboxRecord(options.id, snap.data);
    if (!current) {
      return {
        ok: false,
        status: 404,
        message: "Pesan antrean tidak ditemukan.",
      };
    }

    if (current.status !== "failed") {
      return {
        ok: false,
        status: 422,
        message: "Hanya pesan berstatus gagal yang bisa dikirim ulang.",
      };
    }

    if (current.dateKey !== clock.dateKey) {
      return {
        ok: false,
        status: 422,
        message: "Pesan dari hari sebelumnya tidak bisa dikirim ulang.",
      };
    }

    if (cancelReason) {
      const cancelled: WaOutboxRecord = {
        ...current,
        status: "cancelled",
        nextAttemptAt: null,
        lastError: cancelReason,
        updatedAt: clock.nowIso,
      };
      tx.update(path, {
        status: cancelled.status,
        nextAttemptAt: null,
        lastError: cancelled.lastError,
        updatedAt: cancelled.updatedAt,
      });
      return { ok: true, item: cancelled };
    }

    const updated: WaOutboxRecord = {
      ...current,
      status: "pending",
      attempts: 0,
      claimedAt: null,
      nextAttemptAt: clock.nowIso,
      lastError: null,
      updatedAt: clock.nowIso,
    };

    tx.update(path, {
      status: updated.status,
      attempts: updated.attempts,
      claimedAt: null,
      nextAttemptAt: updated.nextAttemptAt,
      lastError: updated.lastError,
      updatedAt: updated.updatedAt,
    });

    return { ok: true, item: updated };
  });

  if (result.ok) {
    await writeActivityLog(options.firestore, {
      action: result.item.status === "cancelled" ? "wa_outbox_cancelled" : "wa_outbox_retried",
      actorUid: options.actor.uid,
      targetType: "wa_outbox",
      targetId: result.item.id,
      metadata: {
        eventType: result.item.eventType,
        dateKey: result.item.dateKey,
        maskedPhone: maskWhatsappPhone(result.item.recipientPhone),
        actorName: options.actor.name,
        ...(result.item.status === "cancelled" ? { reason: result.item.lastError } : {}),
      },
      createdAt: clock.nowIso,
    });
  }

  return result;
}

export async function cancelWaOutboxItem(options: {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid" | "name">;
  id: string;
  now?: Date;
}): Promise<
  { ok: true; item: WaOutboxRecord } | { ok: false; status: 404 | 422; message: string }
> {
  const nowIso = (options.now ?? new Date()).toISOString();
  const path = `waOutbox/${options.id}`;

  const result = await options.firestore.runTransaction<
    { ok: true; item: WaOutboxRecord } | { ok: false; status: 404 | 422; message: string }
  >(async (tx) => {
    const snap = await tx.get<Partial<WaOutboxRecord>>(path);
    if (!snap.exists || !snap.data) {
      return {
        ok: false,
        status: 404,
        message: "Pesan antrean tidak ditemukan.",
      };
    }

    const current = hydrateWaOutboxRecord(options.id, snap.data);
    if (!current) {
      return {
        ok: false,
        status: 404,
        message: "Pesan antrean tidak ditemukan.",
      };
    }

    if (current.status !== "pending") {
      return {
        ok: false,
        status: 422,
        message: "Hanya pesan yang masih menunggu yang bisa dibatalkan.",
      };
    }

    const updated: WaOutboxRecord = {
      ...current,
      status: "cancelled",
      nextAttemptAt: null,
      updatedAt: nowIso,
    };

    tx.update(path, {
      status: updated.status,
      nextAttemptAt: updated.nextAttemptAt,
      updatedAt: updated.updatedAt,
    });

    return { ok: true, item: updated };
  });

  if (result.ok) {
    await writeActivityLog(options.firestore, {
      action: "wa_outbox_cancelled",
      actorUid: options.actor.uid,
      targetType: "wa_outbox",
      targetId: result.item.id,
      metadata: {
        eventType: result.item.eventType,
        dateKey: result.item.dateKey,
        maskedPhone: maskWhatsappPhone(result.item.recipientPhone),
        actorName: options.actor.name,
      },
      createdAt: nowIso,
    });
  }

  return result;
}

/**
 * Queues at most one arrival WhatsApp notice (scan_masuk or terlambat) for today.
 * Returns immediately with zero Firestore I/O when WA is disabled, phone is absent/invalid,
 * or entry status is neither present nor late. Never throws into caller flows.
 */
export async function enqueueArrivalWaNotice(options: {
  firestore: FirestoreClient;
  settings: SchoolSettings;
  student: StudentRecord;
  entry: AttendanceEntryRecord;
  now?: Date;
}): Promise<{ queued: boolean; eventType?: "scan_masuk" | "terlambat" }> {
  const rawPhone = options.student.parentWhatsapp ?? "";
  if (
    options.settings.waEnabled !== true ||
    !rawPhone ||
    !isValidParentWhatsapp(rawPhone) ||
    (options.entry.status !== "present" && options.entry.status !== "late")
  ) {
    return { queued: false };
  }

  try {
    const clock = resolveSchoolClock(options.now ?? new Date(), options.settings.timezone);
    if (options.entry.dateKey !== clock.dateKey) {
      return { queued: false };
    }

    const [scanSnap, lateSnap] =
      options.entry.status === "late"
        ? await Promise.all([
            options.firestore.getDocument<Partial<WaTemplateRecord>>("waTemplates/scan_masuk"),
            options.firestore.getDocument<Partial<WaTemplateRecord>>("waTemplates/terlambat"),
          ])
        : [
            await options.firestore.getDocument<Partial<WaTemplateRecord>>(
              "waTemplates/scan_masuk",
            ),
            null,
          ];

    const scanTemplate = hydrateWaTemplate("scan_masuk", scanSnap.data);
    const lateTemplate = lateSnap ? hydrateWaTemplate("terlambat", lateSnap.data) : null;

    let selectedEvent: "scan_masuk" | "terlambat";
    let selectedTemplate: WaTemplateRecord;

    if (options.entry.status === "late" && lateTemplate?.enabled) {
      selectedEvent = "terlambat";
      selectedTemplate = lateTemplate;
    } else if (scanTemplate.enabled) {
      selectedEvent = "scan_masuk";
      selectedTemplate = scanTemplate;
    } else {
      return { queued: false };
    }

    const alternateEvent: "scan_masuk" | "terlambat" =
      selectedEvent === "terlambat" ? "scan_masuk" : "terlambat";
    const alternateDocId = makeWaOutboxDocId(
      makeWaIdempotencyKey({
        eventType: alternateEvent,
        studentId: options.student.id,
        dateKey: options.entry.dateKey,
      }),
    );
    const alternateSnap = await options.firestore.getDocument<Partial<WaOutboxRecord>>(
      `waOutbox/${alternateDocId}`,
    );
    if (alternateSnap.exists) {
      return { queued: false };
    }

    const idempotencyKey = makeWaIdempotencyKey({
      eventType: selectedEvent,
      studentId: options.student.id,
      dateKey: options.entry.dateKey,
    });
    const docId = makeWaOutboxDocId(idempotencyKey);
    const statusLabel = options.entry.status === "late" ? "Terlambat" : "Hadir";
    const messageBody = truncateMessageBody(
      renderWaTemplate(selectedTemplate.body, {
        nama: options.student.name,
        kelas: options.entry.className || options.student.className,
        tanggal: formatWaDateIndonesian(options.entry.dateKey),
        jam: formatWaTimeIndonesian(options.entry.arrivalTime || clock.timeHHmm),
        status: statusLabel,
        sekolah: options.settings.schoolName,
      }),
    );
    const sourceType: WaOutboxSourceType = options.entry.source === "manual" ? "manual" : "qr_scan";

    const record: WaOutboxRecord = {
      id: docId,
      idempotencyKey,
      studentId: options.student.id,
      studentName: options.student.name,
      className: options.entry.className || options.student.className,
      dateKey: options.entry.dateKey,
      eventType: selectedEvent,
      sourceType,
      sourceId: `${options.entry.dateKey}:${options.entry.studentId}`,
      recipientPhone: rawPhone,
      messageBody,
      status: "pending",
      attempts: 0,
      nextAttemptAt: clock.nowIso,
      sentAt: null,
      providerMessageId: null,
      lastError: null,
      createdAt: clock.nowIso,
      updatedAt: clock.nowIso,
    };

    const created = await createOutboxDocIfAbsent(options.firestore, record);
    return created ? { queued: true, eventType: selectedEvent } : { queued: false };
  } catch (error) {
    console.warn(
      "[wa-enqueue-arrival] Failed to queue arrival notice:",
      options.student.id,
      options.entry.dateKey,
      error instanceof Error ? error.name : "error",
    );
    return { queued: false };
  }
}

/**
 * Queues a minimal-PII WhatsApp notice when an approved leave covers today.
 * Never includes leave.description or attachment links. Never throws into caller flows.
 */
export async function enqueueLeaveApprovedWaNotice(options: {
  firestore: FirestoreClient;
  settings: SchoolSettings;
  student: StudentRecord;
  leave: LeaveRequestRecord;
  now?: Date;
}): Promise<{ queued: boolean }> {
  const rawPhone = options.student.parentWhatsapp ?? "";
  if (
    options.settings.waEnabled !== true ||
    !rawPhone ||
    !isValidParentWhatsapp(rawPhone) ||
    options.leave.status !== "approved"
  ) {
    return { queued: false };
  }

  try {
    const clock = resolveSchoolClock(options.now ?? new Date(), options.settings.timezone);
    if (options.leave.startDate > clock.dateKey || clock.dateKey > options.leave.endDate) {
      return { queued: false };
    }

    const templateSnap =
      await options.firestore.getDocument<Partial<WaTemplateRecord>>("waTemplates/izin");
    const template = hydrateWaTemplate("izin", templateSnap.data);
    if (!template.enabled) {
      return { queued: false };
    }

    const idempotencyKey = makeWaIdempotencyKey({
      eventType: "izin",
      leaveId: options.leave.id,
    });
    const docId = makeWaOutboxDocId(idempotencyKey);
    const messageBody = truncateMessageBody(
      renderWaTemplate(template.body, {
        nama: options.student.name,
        kelas: options.leave.className || options.student.className,
        tanggal: formatWaDateRangeIndonesian(options.leave.startDate, options.leave.endDate),
        jam: formatWaTimeIndonesian(clock.timeHHmm),
        status: LEAVE_TYPE_LABELS[options.leave.type],
        sekolah: options.settings.schoolName,
      }),
    );

    const record: WaOutboxRecord = {
      id: docId,
      idempotencyKey,
      studentId: options.student.id,
      studentName: options.student.name,
      className: options.leave.className || options.student.className,
      dateKey: clock.dateKey,
      eventType: "izin",
      sourceType: "leave",
      sourceId: options.leave.id,
      recipientPhone: rawPhone,
      messageBody,
      status: "pending",
      attempts: 0,
      nextAttemptAt: clock.nowIso,
      sentAt: null,
      providerMessageId: null,
      lastError: null,
      createdAt: clock.nowIso,
      updatedAt: clock.nowIso,
    };

    const created = await createOutboxDocIfAbsent(options.firestore, record);
    return { queued: created };
  } catch (error) {
    console.warn(
      "[wa-enqueue-leave] Failed to queue approved leave notice:",
      options.leave.id,
      error instanceof Error ? error.name : "error",
    );
    return { queued: false };
  }
}

interface AbsentNoticeSnapshot {
  isSchoolDay: boolean;
  closeScanTime: string;
  unsyncedSessions: number;
  offlineScanners: OfflineScannerSession[];
  requiredStudents: number;
  recordedArrivals: number;
  absentStudents: StudentRecord[];
}

interface SyncSessionDoc {
  uid?: string;
  staffName?: string;
  pendingCount?: number;
  lastSyncAt?: string;
  state?: "open" | "closed";
}

async function computeTodayAbsentNoticeSnapshot(options: {
  firestore: FirestoreClient;
  settings: SchoolSettings;
  clock: ReturnType<typeof resolveSchoolClock>;
  preloaded?: Partial<ArrivalCloseTickContext>;
}): Promise<AbsentNoticeSnapshot> {
  const { firestore, settings, clock, preloaded } = options;
  const effectiveSchedule = preloaded?.effectiveSchedule
    ? preloaded.effectiveSchedule
    : await (async () => {
        const [schoolDaySnap, scheduleSources] = await Promise.all([
          firestore.getDocument<Record<string, unknown>>(`schoolDays/${clock.dateKey}`),
          loadScheduleSources(firestore, { todayOverrideDateKey: clock.dateKey }),
        ]);
        return resolveScheduleForDateFromSources({
          dateKey: clock.dateKey,
          todayDateKey: clock.dateKey,
          weekday: clock.weekday,
          settings,
          schoolDaySnap,
          sources: scheduleSources,
        });
      })();

  if (!effectiveSchedule.isSchoolDay) {
    return {
      isSchoolDay: false,
      closeScanTime: effectiveSchedule.closeScanTime,
      unsyncedSessions: 0,
      offlineScanners: [],
      requiredStudents: 0,
      recordedArrivals: 0,
      absentStudents: [],
    };
  }

  const [classes, students, loadedEntriesByStudent, approvedLeaves, syncRows] = await Promise.all([
    preloaded?.classes
      ? Promise.resolve(preloaded.classes)
      : loadClassesForAcademicYear(firestore, settings.academicYear),
    preloaded?.students
      ? Promise.resolve(preloaded.students)
      : loadStudentsForAcademicYear(firestore, settings.academicYear),
    preloaded?.entriesByStudent
      ? Promise.resolve(preloaded.entriesByStudent)
      : firestore
          .runQuery<Partial<AttendanceEntryRecord>>(
            { from: [{ collectionId: "entries" }] },
            `attendanceDays/${clock.dateKey}`,
          )
          .then((entryRows) => {
            const map = new Map<string, AttendanceEntryRecord>();
            for (const row of entryRows) {
              const hydrated = hydrateAttendanceEntry(row.id, row.data);
              map.set(hydrated.studentId, hydrated);
            }
            return map;
          }),
    preloaded?.approvedLeaves
      ? Promise.resolve(preloaded.approvedLeaves)
      : loadApprovedLeavesCoveringDate(firestore, clock.dateKey),
    firestore.runQuery<SyncSessionDoc>({
      from: [{ collectionId: "syncSessions" }],
      where: {
        fieldFilter: {
          field: { fieldPath: "dateKey" },
          op: "EQUAL",
          value: { stringValue: clock.dateKey },
        },
      },
    }),
  ]);

  const nowMs = Date.parse(clock.nowIso);
  let unsyncedSessions = 0;
  const rawOffline: Array<{ uid: string; staffName: string; lastSyncAt: string }> = [];
  const missingNameUids = new Set<string>();

  for (const row of syncRows) {
    if (typeof row.data.pendingCount === "number" && row.data.pendingCount > 0) {
      unsyncedSessions += 1;
    }
    if (row.data.state === "open") {
      const lastSyncAt = typeof row.data.lastSyncAt === "string" ? row.data.lastSyncAt.trim() : "";
      const lastSyncMs = lastSyncAt ? Date.parse(lastSyncAt) : Number.NaN;
      if (Number.isNaN(lastSyncMs) || nowMs - lastSyncMs > SYNC_SESSION_STALE_MS) {
        const uid = typeof row.data.uid === "string" && row.data.uid.trim() ? row.data.uid : row.id;
        const staffName = typeof row.data.staffName === "string" ? row.data.staffName.trim() : "";
        if (!staffName && uid) {
          missingNameUids.add(uid);
        }
        rawOffline.push({
          uid,
          staffName,
          lastSyncAt: lastSyncAt || clock.nowIso,
        });
      }
    }
  }

  const resolvedStaffNames = new Map<string, string>();
  if (missingNameUids.size > 0) {
    const staffPaths = [...missingNameUids].map((uid) => `staff/${uid}`);
    const staffDocs = await firestore.getDocuments<{ name?: string }>(staffPaths);
    for (const uid of missingNameUids) {
      const name = staffDocs.get(`staff/${uid}`)?.data?.name?.trim();
      if (name) {
        resolvedStaffNames.set(uid, name);
      }
    }
  }

  const offlineScanners: OfflineScannerSession[] = rawOffline.map((item) => ({
    uid: item.uid,
    staffName: item.staffName || resolvedStaffNames.get(item.uid) || "Staf pemindai",
    lastSyncAt: item.lastSyncAt,
  }));

  const classGradeById = new Map<string, SchoolGrade | null>(
    classes.map((cls) => [cls.id, cls.grade ?? null]),
  );
  const entriesByStudent = loadedEntriesByStudent;

  let requiredStudents = 0;
  let recordedArrivals = 0;
  const absentStudents: StudentRecord[] = [];

  for (const student of students) {
    if (!student.active && !student.activePeriods?.length) {
      continue;
    }
    if (!isStudentActiveOnDate(student, clock.dateKey, settings.timezone)) {
      continue;
    }

    const grade = normalizeClassGrade(classGradeById.get(student.classId), student.className);
    const holiday = resolveStudentHolidayForDate(effectiveSchedule.scopedHolidays, {
      classId: student.classId,
      className: student.className,
      grade,
    });
    if (holiday) {
      continue;
    }

    if (approvedLeaves.has(student.id)) {
      continue;
    }

    requiredStudents += 1;

    const existing = entriesByStudent.get(student.id) ?? null;
    const facts = extractEntryFacts(existing);
    const evaluated = evaluateDailyAttendanceStatus({
      dateKey: clock.dateKey,
      todayDateKey: clock.dateKey,
      nowTimeHHmm: clock.timeHHmm,
      closeScanTime: effectiveSchedule.closeScanTime,
      lateCutoff: effectiveSchedule.lateCutoff,
      isEffectiveSchoolDay: true,
      isStudentActive: true,
      approvedLeave: null,
      scanEvent: facts.scanEvent,
      manualEvent: facts.manualEvent,
      correction: facts.correction,
      legacyAbsenceStatus: facts.legacyAbsenceStatus,
    });

    if (
      evaluated.kind === "recorded" &&
      (evaluated.status === "present" || evaluated.status === "late")
    ) {
      recordedArrivals += 1;
      continue;
    }

    if (
      evaluated.kind === "belum_hadir" ||
      (evaluated.kind === "recorded" && evaluated.status === "absent")
    ) {
      absentStudents.push(student);
    }
  }

  return {
    isSchoolDay: true,
    closeScanTime: effectiveSchedule.closeScanTime,
    unsyncedSessions,
    offlineScanners,
    requiredStudents,
    recordedArrivals,
    absentStudents,
  };
}

async function queueAbsentNoticesForStudents(options: {
  firestore: FirestoreClient;
  settings: SchoolSettings;
  template: WaTemplateRecord;
  clock: ReturnType<typeof resolveSchoolClock>;
  students: readonly StudentRecord[];
  sourceType: "auto_alfa" | "hold_release";
  sourceId: string;
}): Promise<{ queuedCount: number; skippedNoPhoneCount: number }> {
  let skippedNoPhoneCount = 0;
  const formattedDate = formatWaDateIndonesian(options.clock.dateKey);
  const formattedTime = formatWaTimeIndonesian(options.clock.timeHHmm);
  const candidates: WaOutboxRecord[] = [];

  for (const student of options.students) {
    const rawPhone = student.parentWhatsapp ?? "";
    if (!rawPhone || !isValidParentWhatsapp(rawPhone)) {
      skippedNoPhoneCount += 1;
      continue;
    }

    const idempotencyKey = makeWaIdempotencyKey({
      eventType: "tidak_hadir",
      studentId: student.id,
      dateKey: options.clock.dateKey,
    });
    const docId = makeWaOutboxDocId(idempotencyKey);
    const messageBody = truncateMessageBody(
      renderWaTemplate(options.template.body, {
        nama: student.name,
        kelas: student.className,
        tanggal: formattedDate,
        jam: formattedTime,
        status: "Alfa",
        sekolah: options.settings.schoolName,
      }),
    );

    candidates.push({
      id: docId,
      idempotencyKey,
      studentId: student.id,
      studentName: student.name,
      className: student.className,
      dateKey: options.clock.dateKey,
      eventType: "tidak_hadir",
      sourceType: options.sourceType,
      sourceId: options.sourceId,
      recipientPhone: rawPhone,
      messageBody,
      status: "pending",
      attempts: 0,
      nextAttemptAt: options.clock.nowIso,
      sentAt: null,
      providerMessageId: null,
      lastError: null,
      createdAt: options.clock.nowIso,
      updatedAt: options.clock.nowIso,
    });
  }

  if (candidates.length === 0) {
    return { queuedCount: 0, skippedNoPhoneCount };
  }

  const existingMap = await options.firestore.getDocuments<Partial<WaOutboxRecord>>(
    candidates.map((record) => `waOutbox/${record.id}`),
  );
  const toCreate = candidates.filter((record) => !existingMap.get(`waOutbox/${record.id}`)?.exists);
  if (toCreate.length === 0) {
    return { queuedCount: 0, skippedNoPhoneCount };
  }

  try {
    const operations: FirestoreBatchOperation[] = toCreate.map((record) => ({
      type: "set",
      path: `waOutbox/${record.id}`,
      data: record as unknown as Record<string, unknown>,
      currentDocumentExists: false,
    }));
    await options.firestore.commitWrites(operations);
    return { queuedCount: toCreate.length, skippedNoPhoneCount };
  } catch (error) {
    if (!(error instanceof FirestoreConflictError)) {
      throw error;
    }
    let queuedCount = 0;
    for (const record of toCreate) {
      if (await createOutboxDocIfAbsent(options.firestore, record)) {
        queuedCount += 1;
      }
    }
    return { queuedCount, skippedNoPhoneCount };
  }
}

export async function getTodayWaHold(options: {
  firestore: FirestoreClient;
  now?: Date;
}): Promise<WaHoldTodayResponse> {
  const { settings } = await loadSchoolSettingsWithWa(options.firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  const docId = makeWaHoldDocId(clock.dateKey);
  const snap = await options.firestore.getDocument<Partial<WaHoldRecord>>(`waHolds/${docId}`);
  const hold = snap.exists ? hydrateWaHoldRecord(docId, snap.data) : null;

  return {
    dateKey: clock.dateKey,
    hold,
    waArrivalFloorPercent: settings.waArrivalFloorPercent ?? WA_ARRIVAL_FLOOR_PERCENT_DEFAULT,
  };
}

export async function evaluateAndQueueAbsentNotices(options: {
  firestore: FirestoreClient;
  now?: Date;
  preloaded?: ArrivalCloseTickContext;
}): Promise<{ outcome: string; holdCreated: boolean; queuedCount: number }> {
  const settings = options.preloaded
    ? options.preloaded.settings
    : (await loadSchoolSettingsWithWa(options.firestore)).settings;
  if (settings.waEnabled !== true) {
    return { outcome: "disabled", holdCreated: false, queuedCount: 0 };
  }

  const templateSnap =
    await options.firestore.getDocument<Partial<WaTemplateRecord>>("waTemplates/tidak_hadir");
  const template = hydrateWaTemplate("tidak_hadir", templateSnap.data);
  if (!template.enabled) {
    return { outcome: "template_disabled", holdCreated: false, queuedCount: 0 };
  }

  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  const insideYear = options.preloaded
    ? options.preloaded.insideYear
    : await isDateInsideActiveSchoolYear(options.firestore, settings, clock.dateKey);
  if (!insideYear) {
    return { outcome: "outside_school_year", holdCreated: false, queuedCount: 0 };
  }

  const holdDocId = makeWaHoldDocId(clock.dateKey);
  const existingHoldSnap = await options.firestore.getDocument<Partial<WaHoldRecord>>(
    `waHolds/${holdDocId}`,
  );
  if (existingHoldSnap.exists) {
    return { outcome: "hold_exists", holdCreated: false, queuedCount: 0 };
  }

  const effectiveSchedule = options.preloaded
    ? options.preloaded.effectiveSchedule
    : await Promise.all([
        options.firestore.getDocument<Record<string, unknown>>(`schoolDays/${clock.dateKey}`),
        loadScheduleSources(options.firestore, { todayOverrideDateKey: clock.dateKey }),
      ]).then(([schoolDaySnap, scheduleSources]) =>
        resolveScheduleForDateFromSources({
          dateKey: clock.dateKey,
          todayDateKey: clock.dateKey,
          weekday: clock.weekday,
          settings,
          schoolDaySnap,
          sources: scheduleSources,
        }),
      );
  if (!effectiveSchedule.isSchoolDay) {
    return { outcome: "not_school_day", holdCreated: false, queuedCount: 0 };
  }

  const waDelayMinutes = settings.waDelayMinutes ?? WA_DELAY_MINUTES_DEFAULT;
  const waArrivalFloorPercent = settings.waArrivalFloorPercent ?? WA_ARRIVAL_FLOOR_PERCENT_DEFAULT;
  const timeOnlyCheck = evaluateAbsentNoticeGuards({
    nowTimeHHmm: clock.timeHHmm,
    closeScanTime: effectiveSchedule.closeScanTime,
    waDelayMinutes,
    waArrivalFloorPercent,
    unsyncedSessions: 0,
    recordedArrivals: 1,
    requiredStudents: 1,
  });
  if (timeOnlyCheck.outcome === "past_cutoff" || timeOnlyCheck.outcome === "before_delay") {
    return { outcome: timeOnlyCheck.outcome, holdCreated: false, queuedCount: 0 };
  }

  const snapshot = await computeTodayAbsentNoticeSnapshot({
    firestore: options.firestore,
    settings,
    clock,
    preloaded: options.preloaded ? options.preloaded : { effectiveSchedule },
  });
  if (!snapshot.isSchoolDay) {
    return { outcome: "not_school_day", holdCreated: false, queuedCount: 0 };
  }

  const guard = evaluateAbsentNoticeGuards({
    nowTimeHHmm: clock.timeHHmm,
    closeScanTime: snapshot.closeScanTime,
    waDelayMinutes,
    waArrivalFloorPercent,
    unsyncedSessions: snapshot.unsyncedSessions,
    offlineScannersCount: snapshot.offlineScanners.length,
    recordedArrivals: snapshot.recordedArrivals,
    requiredStudents: snapshot.requiredStudents,
  });

  if (guard.outcome === "hold") {
    const holdDoc: WaHoldRecord = {
      id: holdDocId,
      dateKey: clock.dateKey,
      eventType: "tidak_hadir",
      reason: guard.reason,
      recordedPercent: guard.recordedPercent,
      recordedArrivals: snapshot.recordedArrivals,
      requiredStudents: snapshot.requiredStudents,
      unsyncedSessions: snapshot.unsyncedSessions,
      ...(guard.reason === "offline_scanner" ? { offlineScanners: snapshot.offlineScanners } : {}),
      floorPercent: waArrivalFloorPercent,
      status: "held",
      decidedBy: null,
      decidedByName: null,
      decidedAt: null,
      queuedCount: null,
      createdAt: clock.nowIso,
      updatedAt: clock.nowIso,
    };

    try {
      await options.firestore.setDocument(
        `waHolds/${holdDocId}`,
        holdDoc as unknown as Record<string, unknown>,
        { currentDocumentExists: false },
      );
      return { outcome: `held:${guard.reason}`, holdCreated: true, queuedCount: 0 };
    } catch (error) {
      if (error instanceof FirestoreConflictError) {
        return { outcome: "hold_exists", holdCreated: false, queuedCount: 0 };
      }
      throw error;
    }
  }

  if (guard.outcome !== "allow") {
    return { outcome: guard.outcome, holdCreated: false, queuedCount: 0 };
  }

  const { queuedCount } = await queueAbsentNoticesForStudents({
    firestore: options.firestore,
    settings,
    template,
    clock,
    students: snapshot.absentStudents,
    sourceType: "auto_alfa",
    sourceId: clock.dateKey,
  });

  return { outcome: "allow", holdCreated: false, queuedCount };
}

export async function releaseTodayWaHold(options: {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid" | "name">;
  dateKey: string;
  now?: Date;
}): Promise<
  | { ok: true; data: WaHoldReleaseResponse }
  | { ok: false; status: 404 | 409 | 422; message: string }
> {
  const { settings } = await loadSchoolSettingsWithWa(options.firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  if (options.dateKey !== clock.dateKey) {
    return {
      ok: false,
      status: 422,
      message: "Hanya tahanan notifikasi hari ini yang bisa dilepas.",
    };
  }

  if (settings.waEnabled !== true) {
    return {
      ok: false,
      status: 422,
      message: "Notifikasi WhatsApp sedang nonaktif. Aktifkan kembali sebelum melepas tahanan.",
    };
  }

  const templateSnap =
    await options.firestore.getDocument<Partial<WaTemplateRecord>>("waTemplates/tidak_hadir");
  const template = hydrateWaTemplate("tidak_hadir", templateSnap.data);
  if (!template.enabled) {
    return {
      ok: false,
      status: 422,
      message: "Templat tidak hadir sedang nonaktif. Aktifkan kembali sebelum melepas tahanan.",
    };
  }

  const holdDocId = makeWaHoldDocId(clock.dateKey);
  const holdPath = `waHolds/${holdDocId}`;

  const txResult = await options.firestore.runTransaction<
    { ok: true; hold: WaHoldRecord } | { ok: false; status: 404 | 409; message: string }
  >(async (tx) => {
    const snap = await tx.get<Partial<WaHoldRecord>>(holdPath);
    if (!snap.exists || !snap.data) {
      return {
        ok: false,
        status: 404,
        message: "Tahanan notifikasi hari ini tidak ditemukan.",
      };
    }

    const current = hydrateWaHoldRecord(holdDocId, snap.data);
    if (!current) {
      return {
        ok: false,
        status: 404,
        message: "Tahanan notifikasi hari ini tidak ditemukan.",
      };
    }

    if (current.status !== "held") {
      return {
        ok: false,
        status: 409,
        message:
          current.status === "released"
            ? "Tahanan notifikasi hari ini sudah dilepas sebelumnya."
            : "Tahanan notifikasi hari ini sudah dibatalkan sebelumnya.",
      };
    }

    const updated: WaHoldRecord = {
      ...current,
      status: "released",
      decidedBy: options.actor.uid,
      decidedByName: options.actor.name,
      decidedAt: clock.nowIso,
      updatedAt: clock.nowIso,
    };

    tx.update(holdPath, {
      status: updated.status,
      decidedBy: updated.decidedBy,
      decidedByName: updated.decidedByName,
      decidedAt: updated.decidedAt,
      updatedAt: updated.updatedAt,
    });

    return { ok: true, hold: updated };
  });

  if (!txResult.ok) {
    return txResult;
  }

  const snapshot = await computeTodayAbsentNoticeSnapshot({
    firestore: options.firestore,
    settings,
    clock,
  });

  const { queuedCount, skippedNoPhoneCount } = snapshot.isSchoolDay
    ? await queueAbsentNoticesForStudents({
        firestore: options.firestore,
        settings,
        template,
        clock,
        students: snapshot.absentStudents,
        sourceType: "hold_release",
        sourceId: holdDocId,
      })
    : { queuedCount: 0, skippedNoPhoneCount: 0 };

  const updatedAt = clock.nowIso;
  await options.firestore.patchDocument(holdPath, {
    queuedCount,
    updatedAt,
  });

  const finalHold: WaHoldRecord = {
    ...txResult.hold,
    queuedCount,
    updatedAt,
  };

  await writeActivityLog(options.firestore, {
    action: "wa_hold_released",
    actorUid: options.actor.uid,
    targetType: "wa_hold",
    targetId: holdDocId,
    metadata: {
      dateKey: clock.dateKey,
      reason: finalHold.reason,
      queuedCount,
      skippedNoPhoneCount,
      actorName: options.actor.name,
    },
    createdAt: clock.nowIso,
  });

  return {
    ok: true,
    data: {
      hold: finalHold,
      queuedCount,
      skippedNoPhoneCount,
    },
  };
}

export async function cancelTodayWaHold(options: {
  firestore: FirestoreClient;
  actor: Pick<StaffProfile, "uid" | "name">;
  dateKey: string;
  now?: Date;
}): Promise<
  { ok: true; hold: WaHoldRecord } | { ok: false; status: 404 | 409 | 422; message: string }
> {
  const { settings } = await loadSchoolSettingsWithWa(options.firestore);
  const clock = resolveSchoolClock(options.now ?? new Date(), settings.timezone);
  if (options.dateKey !== clock.dateKey) {
    return {
      ok: false,
      status: 422,
      message: "Hanya tahanan notifikasi hari ini yang bisa dibatalkan.",
    };
  }

  const holdDocId = makeWaHoldDocId(clock.dateKey);
  const holdPath = `waHolds/${holdDocId}`;

  const txResult = await options.firestore.runTransaction<
    { ok: true; hold: WaHoldRecord } | { ok: false; status: 404 | 409; message: string }
  >(async (tx) => {
    const snap = await tx.get<Partial<WaHoldRecord>>(holdPath);
    if (!snap.exists || !snap.data) {
      return {
        ok: false,
        status: 404,
        message: "Tahanan notifikasi hari ini tidak ditemukan.",
      };
    }

    const current = hydrateWaHoldRecord(holdDocId, snap.data);
    if (!current) {
      return {
        ok: false,
        status: 404,
        message: "Tahanan notifikasi hari ini tidak ditemukan.",
      };
    }

    if (current.status !== "held") {
      return {
        ok: false,
        status: 409,
        message:
          current.status === "released"
            ? "Tahanan notifikasi hari ini sudah dilepas sebelumnya."
            : "Tahanan notifikasi hari ini sudah dibatalkan sebelumnya.",
      };
    }

    const updated: WaHoldRecord = {
      ...current,
      status: "cancelled",
      decidedBy: options.actor.uid,
      decidedByName: options.actor.name,
      decidedAt: clock.nowIso,
      queuedCount: 0,
      updatedAt: clock.nowIso,
    };

    tx.update(holdPath, {
      status: updated.status,
      decidedBy: updated.decidedBy,
      decidedByName: updated.decidedByName,
      decidedAt: updated.decidedAt,
      queuedCount: 0,
      updatedAt: updated.updatedAt,
    });

    return { ok: true, hold: updated };
  });

  if (txResult.ok) {
    await writeActivityLog(options.firestore, {
      action: "wa_hold_cancelled",
      actorUid: options.actor.uid,
      targetType: "wa_hold",
      targetId: holdDocId,
      metadata: {
        dateKey: clock.dateKey,
        reason: txResult.hold.reason,
        actorName: options.actor.name,
      },
      createdAt: clock.nowIso,
    });
  }

  return txResult;
}

export async function dispatchPendingWaOutbox(options: {
  firestore: FirestoreClient;
  env: WorkerEnvInput;
  now?: Date;
  fetchFn?: typeof fetch;
  maxPerTick?: number;
  preloaded?: Pick<ArrivalCloseTickContext, "settings" | "effectiveSchedule" | "classes">;
}): Promise<{
  processed: number;
  sent: number;
  retried: number;
  failed: number;
  uncertain: number;
  cancelled: number;
  expired: number;
  skippedReason?: string;
}> {
  const summary = {
    processed: 0,
    sent: 0,
    retried: 0,
    failed: 0,
    uncertain: 0,
    cancelled: 0,
    expired: 0,
  };

  const settings = options.preloaded
    ? options.preloaded.settings
    : (await loadSchoolSettingsWithWa(options.firestore)).settings;
  if (settings.waEnabled !== true) {
    return { ...summary, skippedReason: "disabled" };
  }

  const resolvedEnv = inspectWorkerEnv(options.env);
  if (!resolvedEnv.fonnteApiToken) {
    console.warn(
      "[wa-dispatcher] Pengiriman WhatsApp dilewati karena kunci layanan belum dipasang.",
    );
    return { ...summary, skippedReason: "missing_token" };
  }

  const now = options.now ?? new Date();
  const clock = resolveSchoolClock(now, settings.timezone);

  const rows = await options.firestore.runQuery<Partial<WaOutboxRecord>>({
    from: [{ collectionId: "waOutbox" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "status" },
        op: "EQUAL",
        value: { stringValue: "pending" },
      },
    },
  });

  const pendingItems: WaOutboxRecord[] = [];
  for (const row of rows) {
    const hydrated = hydrateWaOutboxRecord(row.id, row.data);
    if (hydrated && hydrated.status === "pending") {
      pendingItems.push(hydrated);
    }
  }

  const expiredOps: FirestoreBatchOperation[] = [];
  const dueItems: WaOutboxRecord[] = [];
  for (const item of pendingItems) {
    if (item.dateKey < clock.dateKey) {
      const expiredRecord: WaOutboxRecord = {
        ...item,
        status: "failed",
        lastError: EXPIRED_PRIOR_DAY_MESSAGE,
        nextAttemptAt: null,
        updatedAt: clock.nowIso,
      };
      expiredOps.push({
        type: "set",
        path: `waOutbox/${item.id}`,
        data: expiredRecord as unknown as Record<string, unknown>,
        currentDocumentExists: true,
      });
      continue;
    }

    if (item.dateKey === clock.dateKey) {
      if (!item.nextAttemptAt || item.nextAttemptAt <= clock.nowIso) {
        dueItems.push(item);
      }
    }
  }

  if (expiredOps.length > 0) {
    await options.firestore.commitWrites(expiredOps);
    summary.expired += expiredOps.length;
  }

  dueItems.sort(compareOldestFirst);
  const effectiveMax = Math.max(0, options.maxPerTick ?? WA_OUTBOX_MAX_PER_TICK);
  const batch = dueItems.slice(0, effectiveMax);

  const absentItems = batch.filter((item) => item.eventType === "tidak_hadir" && item.studentId);
  let absentCtx: AbsentEvalContext | null = null;
  let absentDocsMap: Map<string, Awaited<ReturnType<FirestoreClient["getDocument"]>>> | null = null;

  if (absentItems.length > 0) {
    const uniqueStudentIds = [...new Set(absentItems.map((item) => item.studentId as string))];
    const paths = uniqueStudentIds.flatMap((studentId) => [
      `students/${studentId}`,
      `attendanceDays/${clock.dateKey}/entries/${studentId}`,
    ]);
    const [ctx, docsMap] = await Promise.all([
      loadAbsentEvalContext({
        firestore: options.firestore,
        settings,
        clock,
        ...(options.preloaded ? { preloaded: options.preloaded } : {}),
      }),
      options.firestore.getDocuments<Record<string, unknown>>(paths),
    ]);
    absentCtx = ctx;
    absentDocsMap = docsMap;
  }

  for (const item of batch) {
    const path = `waOutbox/${item.id}`;
    const claimResult = await options.firestore.runTransaction<
      | { action: "skip" }
      | { action: "cancelled" }
      | { action: "send"; item: WaOutboxRecord; attemptNumber: number }
    >(async (tx) => {
      const snap = await tx.get<Partial<WaOutboxRecord>>(path);
      if (!snap.exists || !snap.data) {
        return { action: "skip" };
      }
      const current = hydrateWaOutboxRecord(item.id, snap.data);
      if (
        current?.status !== "pending" ||
        current.dateKey !== clock.dateKey ||
        (current.nextAttemptAt && current.nextAttemptAt > clock.nowIso)
      ) {
        return { action: "skip" };
      }

      if (current.eventType === "tidak_hadir" && current.studentId && absentCtx && absentDocsMap) {
        const studentDoc = absentDocsMap.get(`students/${current.studentId}`);
        const entryDoc = absentDocsMap.get(
          `attendanceDays/${clock.dateKey}/entries/${current.studentId}`,
        );
        const stillAbsent = isStudentStillAbsentInContext(
          absentCtx,
          studentDoc?.exists ? (studentDoc.data as Partial<StudentRecord>) : null,
          entryDoc?.exists ? (entryDoc.data as Partial<AttendanceEntryRecord>) : null,
          current.studentId,
        );
        if (!stillAbsent) {
          tx.update(path, {
            status: "cancelled",
            nextAttemptAt: null,
            lastError: STUDENT_NO_LONGER_ABSENT_MESSAGE,
            updatedAt: clock.nowIso,
          });
          return { action: "cancelled" };
        }
      }

      const attemptNumber = current.attempts + 1;
      tx.update(path, {
        status: "sending",
        attempts: attemptNumber,
        claimedAt: clock.nowIso,
        nextAttemptAt: null,
        updatedAt: clock.nowIso,
      });

      return {
        action: "send",
        item: {
          ...current,
          status: "sending",
          attempts: attemptNumber,
          claimedAt: clock.nowIso,
          nextAttemptAt: null,
          updatedAt: clock.nowIso,
        },
        attemptNumber,
      };
    });

    if (claimResult.action === "skip") {
      continue;
    }

    if (claimResult.action === "cancelled") {
      summary.cancelled += 1;
      continue;
    }

    summary.processed += 1;
    const result = await sendFonnteMessage({
      apiToken: resolvedEnv.fonnteApiToken,
      recipientPhone: claimResult.item.recipientPhone,
      messageBody: claimResult.item.messageBody,
      fetchFn: options.fetchFn,
    });

    // Any Firestore write failure below propagates immediately so the run stops
    // and leaves the claimed row in "sending" (never automatically resent).
    if (result.ok) {
      await options.firestore.patchDocument(path, {
        status: "sent",
        sentAt: clock.nowIso,
        providerMessageId: result.providerMessageId,
        nextAttemptAt: null,
        lastError: null,
        updatedAt: clock.nowIso,
      });
      summary.sent += 1;
      continue;
    }

    if (result.uncertain) {
      await options.firestore.patchDocument(path, {
        status: "uncertain",
        nextAttemptAt: null,
        lastError: toStaffFacingProviderError(result.error),
        updatedAt: clock.nowIso,
      });
      summary.uncertain += 1;
      continue;
    }

    const candidateRetryIso = result.retryable
      ? computeWaNextRetryIso(now, claimResult.attemptNumber)
      : null;
    const canRetrySameDay =
      candidateRetryIso !== null &&
      formatSchoolDateKey(new Date(candidateRetryIso), settings.timezone) === clock.dateKey;

    if (canRetrySameDay && candidateRetryIso) {
      await options.firestore.patchDocument(path, {
        status: "pending",
        nextAttemptAt: candidateRetryIso,
        lastError: result.error,
        updatedAt: clock.nowIso,
      });
      summary.retried += 1;
    } else {
      await options.firestore.patchDocument(path, {
        status: "failed",
        nextAttemptAt: null,
        lastError: result.error,
        updatedAt: clock.nowIso,
      });
      summary.failed += 1;
    }
  }

  return summary;
}
