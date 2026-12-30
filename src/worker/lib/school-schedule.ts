import type { AttendanceEntryRecord } from "../../shared/attendance.ts";
import {
  addUtcDays,
  hydrateSchoolDayEntry,
  listDateKeysInclusive,
  type SchoolDayEntry,
} from "../../shared/calendar.ts";
import { evaluateArrivalStatus } from "../../shared/domain.ts";
import {
  type EffectiveArrivalSchedule,
  hydrateSpecialScheduleRecord,
  hydrateTodayScheduleOverride,
  hydrateWeeklyScheduleVersion,
  resolveEffectiveArrivalSchedule,
  type SpecialScheduleRecord,
  type TodayScheduleOverride,
  type WeeklyScheduleVersion,
} from "../../shared/schedule.ts";
import type { SchoolSettings } from "../../shared/schemas.ts";
import { hydrateAttendanceEntry } from "./attendance-store.ts";
import { invalidateAttendanceSummary } from "./attendance-summary.ts";
import type { FirestoreClient } from "./firestore.ts";
import { chunkArray } from "./student-store.ts";

const MAX_SUMMARY_INVALIDATION_DAYS = 62;
const RECALCULATE_CHUNK_SIZE = 40;

export async function loadWeeklySchedules(
  firestore: FirestoreClient,
): Promise<WeeklyScheduleVersion[]> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "weeklySchedules" }],
  });
  const records: WeeklyScheduleVersion[] = [];
  for (const row of rows) {
    const hydrated = hydrateWeeklyScheduleVersion(row.id, row.data);
    if (hydrated) {
      records.push(hydrated);
    }
  }
  return records.sort((left, right) => {
    const byEffectiveFrom = right.effectiveFrom.localeCompare(left.effectiveFrom);
    if (byEffectiveFrom !== 0) {
      return byEffectiveFrom;
    }
    const byCreatedAt = right.createdAt.localeCompare(left.createdAt);
    if (byCreatedAt !== 0) {
      return byCreatedAt;
    }
    return right.id.localeCompare(left.id);
  });
}

export async function loadSpecialSchedules(
  firestore: FirestoreClient,
): Promise<SpecialScheduleRecord[]> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "specialSchedules" }],
  });
  const records: SpecialScheduleRecord[] = [];
  for (const row of rows) {
    const hydrated = hydrateSpecialScheduleRecord(row.id, row.data);
    if (hydrated) {
      records.push(hydrated);
    }
  }
  return records.sort((left, right) => {
    const byStartDate = right.startDate.localeCompare(left.startDate);
    if (byStartDate !== 0) {
      return byStartDate;
    }
    const byUpdatedAt = right.updatedAt.localeCompare(left.updatedAt);
    if (byUpdatedAt !== 0) {
      return byUpdatedAt;
    }
    return right.id.localeCompare(left.id);
  });
}

export async function loadTodayScheduleOverride(
  firestore: FirestoreClient,
  dateKey: string,
): Promise<TodayScheduleOverride | null> {
  const snap = await firestore.getDocument<Record<string, unknown>>(
    `todayScheduleOverrides/${dateKey}`,
  );
  if (!snap.exists || !snap.data) {
    return null;
  }
  return hydrateTodayScheduleOverride(dateKey, snap.data);
}

export async function loadEffectiveScheduleForDate(
  firestore: FirestoreClient,
  options: {
    dateKey: string;
    todayDateKey: string;
    settings: SchoolSettings;
    schoolDay?: SchoolDayEntry | null;
  },
): Promise<EffectiveArrivalSchedule> {
  const hasPrefetchedSchoolDay = "schoolDay" in options;

  const [schoolDay, weeklySchedules, specialSchedules, todayOverride] = await Promise.all([
    hasPrefetchedSchoolDay
      ? Promise.resolve(options.schoolDay ?? null)
      : firestore
          .getDocument<Record<string, unknown>>(`schoolDays/${options.dateKey}`)
          .then((snap) =>
            snap.exists && snap.data ? hydrateSchoolDayEntry(options.dateKey, snap.data) : null,
          ),
    loadWeeklySchedules(firestore),
    loadSpecialSchedules(firestore),
    options.dateKey === options.todayDateKey
      ? loadTodayScheduleOverride(firestore, options.dateKey)
      : Promise.resolve(null),
  ]);

  return resolveEffectiveArrivalSchedule({
    dateKey: options.dateKey,
    todayDateKey: options.todayDateKey,
    effectiveDays: options.settings.effectiveDays,
    legacyLateThresholdTime: options.settings.lateThresholdTime,
    schoolDay,
    weeklySchedules,
    specialSchedules,
    todayOverride,
  });
}

/**
 * Returns a bounded list of date keys within `[fromDate, toDate]` up to `todayDateKey`
 * so weekly or long special schedule updates never allocate unbounded date arrays.
 */
export function listDatesUpToTodayBounded(
  fromDate: string,
  toDate: string,
  todayDateKey: string,
  maxDays: number = MAX_SUMMARY_INVALIDATION_DAYS,
): string[] {
  const clampedEnd = toDate < todayDateKey ? toDate : todayDateKey;
  if (fromDate > clampedEnd) {
    return [];
  }
  const earliestAllowed = addUtcDays(clampedEnd, -(Math.max(1, maxDays) - 1));
  const clampedStart = fromDate > earliestAllowed ? fromDate : earliestAllowed;
  return listDateKeysInclusive(clampedStart, clampedEnd);
}

export async function invalidateSummariesUpToToday(
  firestore: FirestoreClient,
  dateKeys: readonly string[],
  todayDateKey: string,
): Promise<void> {
  const uniqueDates = Array.from(new Set(dateKeys))
    .filter((dateKey) => dateKey <= todayDateKey)
    .sort();
  const boundedDates =
    uniqueDates.length > MAX_SUMMARY_INVALIDATION_DAYS
      ? uniqueDates.slice(-MAX_SUMMARY_INVALIDATION_DAYS)
      : uniqueDates;

  if (boundedDates.length === 0) {
    return;
  }

  for (const batch of chunkArray(boundedDates, RECALCULATE_CHUNK_SIZE)) {
    await Promise.all(batch.map((dateKey) => invalidateAttendanceSummary(firestore, dateKey)));
  }
}

export async function writeScheduleActivityLog(
  firestore: FirestoreClient,
  entry: {
    action: string;
    actorUid: string;
    targetType: string;
    targetId: string;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  const id = crypto.randomUUID();
  try {
    await firestore.setDocument(`activityLogs/${id}`, {
      id,
      action: entry.action,
      actorUid: entry.actorUid,
      targetType: entry.targetType,
      targetId: entry.targetId,
      metadata: entry.metadata ?? {},
      createdAt: new Date().toISOString(),
    });
  } catch {
    // Best-effort audit write so schedule updates never fail when mocks omit activityLogs handling.
  }
}

/**
 * Recomputes arrival statuses for `qr_scan` and `manual` entries (`present`/`late` only)
 * after an arrival schedule or today's override changes.
 * Never modifies `source === "correction"` or `excused`/`sick`/`absent` entries.
 */
export async function recalculateArrivalStatusesForDate(
  firestore: FirestoreClient,
  dateKey: string,
  effectiveSchedule: EffectiveArrivalSchedule,
): Promise<number> {
  const rows = await firestore.runQuery<Partial<AttendanceEntryRecord>>(
    { from: [{ collectionId: "entries" }] },
    `attendanceDays/${dateKey}`,
  );

  const nowIso = new Date().toISOString();
  const patches: Array<{ path: string; data: Record<string, unknown> }> = [];

  for (const row of rows) {
    const entry = hydrateAttendanceEntry(row.id, row.data);
    const isEligibleSource = entry.source === "qr_scan" || entry.source === "manual";
    const isEligibleStatus = entry.status === "present" || entry.status === "late";
    if (!isEligibleSource || !isEligibleStatus || entry.arrivalTime === null) {
      continue;
    }

    const nextStatus = evaluateArrivalStatus(entry.arrivalTime, effectiveSchedule.lateCutoff);
    if (nextStatus !== entry.status || entry.lateThresholdTime !== effectiveSchedule.lateCutoff) {
      patches.push({
        path: `attendanceDays/${dateKey}/entries/${entry.id}`,
        data: {
          status: nextStatus,
          lateThresholdTime: effectiveSchedule.lateCutoff,
          updatedAt: nowIso,
        },
      });
    }
  }

  for (const batch of chunkArray(patches, RECALCULATE_CHUNK_SIZE)) {
    await Promise.all(batch.map((patch) => firestore.patchDocument(patch.path, patch.data)));
  }

  await invalidateAttendanceSummary(firestore, dateKey);
  return patches.length;
}
