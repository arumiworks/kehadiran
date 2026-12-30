import {
  getScopedHolidays,
  hydrateSchoolDayEntry,
  KALENDER_DATA,
  type KalenderBreakSuggestion,
  type KalenderImportCandidate,
  type KalenderImportPreview,
  listDateKeysInclusive,
  resolveAcademicYearDateRange,
  type SchoolDayEntry,
} from "../../shared/calendar.ts";
import type { Weekday } from "../../shared/domain.ts";
import type { FirestoreClient } from "./firestore.ts";

export async function loadAllSchoolDays(firestore: FirestoreClient): Promise<SchoolDayEntry[]> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "schoolDays" }],
  });

  return rows
    .map((row) => hydrateSchoolDayEntry(row.id, row.data))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Loads all `schoolDays` documents within `[fromDate, toDate]` in a single Firestore query
 * (single-field range filter on `date` — no composite index required).
 */
export async function loadSchoolDaysInRange(
  firestore: FirestoreClient,
  fromDate: string,
  toDate: string,
): Promise<Map<string, SchoolDayEntry>> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "schoolDays" }],
    where: {
      compositeFilter: {
        op: "AND",
        filters: [
          {
            fieldFilter: {
              field: { fieldPath: "date" },
              op: "GREATER_THAN_OR_EQUAL",
              value: { stringValue: fromDate },
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: "date" },
              op: "LESS_THAN_OR_EQUAL",
              value: { stringValue: toDate },
            },
          },
        ],
      },
    },
  });

  const map = new Map<string, SchoolDayEntry>();
  for (const row of rows) {
    const hydrated = hydrateSchoolDayEntry(row.id, row.data);
    map.set(hydrated.date, hydrated);
  }
  return map;
}

export async function loadSchoolDaysByGroupId(
  firestore: FirestoreClient,
  groupId: string,
): Promise<SchoolDayEntry[]> {
  const rows = await firestore.runQuery<Record<string, unknown>>({
    from: [{ collectionId: "schoolDays" }],
    where: {
      fieldFilter: {
        field: { fieldPath: "groupId" },
        op: "EQUAL",
        value: { stringValue: groupId },
      },
    },
  });

  return rows
    .map((row) => hydrateSchoolDayEntry(row.id, row.data))
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function countExistingAttendanceInDates(
  firestore: FirestoreClient,
  dateKeys: readonly string[],
): Promise<{ total: number; affectedDates: string[] }> {
  const counts = await Promise.all(
    dateKeys.map(async (dateKey) => {
      const count = await firestore.countQuery(
        { from: [{ collectionId: "entries" }] },
        `attendanceDays/${dateKey}`,
      );
      return { dateKey, count };
    }),
  );

  let total = 0;
  const affectedDates: string[] = [];
  for (const item of counts) {
    if (item.count > 0) {
      total += item.count;
      affectedDates.push(item.dateKey);
    }
  }
  return { total, affectedDates };
}

function classifyAgainstExisting(
  candidate: {
    date: string;
    name: string;
    kind: SchoolDayEntry["kind"];
    estimate: boolean;
    defaultSelected: boolean;
  },
  existing: SchoolDayEntry | undefined,
): { bucket: "toAdd" | "alreadyPresent" | "adminModified"; item: KalenderImportCandidate } {
  if (!existing) {
    return {
      bucket: "toAdd",
      item: {
        ...candidate,
        existingName: null,
        existingType: null,
        existingSource: null,
      },
    };
  }

  const hasScopedHoliday =
    getScopedHolidays(existing).length > 0 ||
    (existing.scope !== undefined && existing.scope !== "school");

  const unchangedKalenderImport =
    !hasScopedHoliday &&
    existing.source === "kalender" &&
    existing.type === "holiday" &&
    existing.customized !== true &&
    existing.name === candidate.name &&
    existing.kind === candidate.kind;

  if (unchangedKalenderImport) {
    return {
      bucket: "alreadyPresent",
      item: {
        ...candidate,
        defaultSelected: false,
        existingName: existing.name,
        existingType: existing.type,
        existingSource: existing.source,
      },
    };
  }

  return {
    bucket: "adminModified",
    item: {
      ...candidate,
      defaultSelected: false,
      existingName: existing.name,
      existingType: existing.type,
      existingSource: existing.source,
    },
  };
}

export interface BreakCandidateWithGroup extends KalenderImportCandidate {
  groupKey: string;
}

export interface KalenderImportPlan {
  preview: KalenderImportPreview;
  allNewCandidatesByDate: Map<
    string,
    { name: string; kind: SchoolDayEntry["kind"]; groupKey: string | null }
  >;
  alreadyPresentDates: Set<string>;
  adminModifiedDates: Set<string>;
}

/**
 * Builds the preview diff and import guard sets for `arumiworks/kalender` data.
 * Any date modified, opened, renamed, or created manually by Admin is placed in `adminModified`
 * and is never overwritten by an import.
 */
export function buildKalenderImportPlan(options: {
  academicYear: string;
  effectiveDays: readonly Weekday[];
  existingDays: ReadonlyMap<string, SchoolDayEntry>;
}): KalenderImportPlan {
  const { academicYear, effectiveDays, existingDays } = options;
  const range = resolveAcademicYearDateRange(academicYear);
  const effectiveWeekDays: 5 | 6 = effectiveDays.includes("sat") ? 6 : 5;

  const schoolCalendar = KALENDER_DATA.schoolCalendars.find(
    (calendar) => calendar.schoolYear === academicYear,
  );

  const regularMap = new Map<
    string,
    { date: string; name: string; kind: SchoolDayEntry["kind"]; estimate: boolean }
  >();

  for (const item of KALENDER_DATA.national) {
    if (item.date >= range.fromDate && item.date <= range.toDate) {
      regularMap.set(item.date, {
        date: item.date,
        name: item.name,
        kind: item.kind,
        estimate: item.estimate,
      });
    }
  }

  for (const item of KALENDER_DATA.regional) {
    if (item.date >= range.fromDate && item.date <= range.toDate && !regularMap.has(item.date)) {
      regularMap.set(item.date, {
        date: item.date,
        name: item.name,
        kind: "regional",
        estimate: item.estimate,
      });
    }
  }

  const toAdd: KalenderImportCandidate[] = [];
  const alreadyPresent: KalenderImportCandidate[] = [];
  const adminModified: KalenderImportCandidate[] = [];
  const allNewCandidatesByDate = new Map<
    string,
    { name: string; kind: SchoolDayEntry["kind"]; groupKey: string | null }
  >();
  const alreadyPresentDates = new Set<string>();
  const adminModifiedDates = new Set<string>();

  for (const entry of Array.from(regularMap.values()).sort((a, b) =>
    a.date.localeCompare(b.date),
  )) {
    const existing = existingDays.get(entry.date);
    const classified = classifyAgainstExisting(
      {
        ...entry,
        defaultSelected: true,
      },
      existing,
    );
    if (classified.bucket === "toAdd") {
      toAdd.push(classified.item);
      allNewCandidatesByDate.set(entry.date, {
        name: entry.name,
        kind: entry.kind,
        groupKey: null,
      });
    } else if (classified.bucket === "alreadyPresent") {
      alreadyPresent.push(classified.item);
      alreadyPresentDates.add(entry.date);
    } else {
      adminModified.push(classified.item);
      adminModifiedDates.add(entry.date);
    }
  }

  const suggestedSchoolBreaks: KalenderBreakSuggestion[] = [];
  if (schoolCalendar) {
    const matchingPeriods = schoolCalendar.periods.filter(
      (period) => period.week === undefined || period.week === effectiveWeekDays,
    );

    for (const period of matchingPeriods) {
      const groupKey = `kalender-school-${period.from}-${period.until}`;
      const periodDates = listDateKeysInclusive(period.from, period.until);
      const dates: KalenderImportCandidate[] = [];
      let alreadyPresentCount = 0;
      let adminModifiedCount = 0;

      for (const date of periodDates) {
        // Keep national/joint leave/regional rows authoritative if a semester break spans them.
        if (regularMap.has(date)) {
          continue;
        }
        const existing = existingDays.get(date);
        const classified = classifyAgainstExisting(
          {
            date,
            name: period.name,
            kind: "school",
            estimate: Boolean(period.estimate),
            defaultSelected: false,
          },
          existing,
        );

        if (classified.bucket === "toAdd") {
          dates.push(classified.item);
          if (!allNewCandidatesByDate.has(date)) {
            allNewCandidatesByDate.set(date, {
              name: period.name,
              kind: "school",
              groupKey: periodDates.length > 1 ? groupKey : null,
            });
          }
        } else if (classified.bucket === "alreadyPresent") {
          alreadyPresentCount += 1;
          alreadyPresentDates.add(date);
        } else {
          adminModifiedCount += 1;
          adminModifiedDates.add(date);
        }
      }

      suggestedSchoolBreaks.push({
        groupKey,
        name: period.name,
        from: period.from,
        until: period.until,
        estimate: Boolean(period.estimate),
        dates,
        alreadyPresentCount,
        adminModifiedCount,
      });
    }
  }

  return {
    preview: {
      academicYear,
      range,
      kalenderMeta: {
        sourceRepo: KALENDER_DATA.sourceRepo,
        commit: KALENDER_DATA.commit,
        pulledAt: KALENDER_DATA.pulledAt,
        appliesNote: schoolCalendar?.applies ?? null,
        calendarNote: schoolCalendar?.note ?? null,
        effectiveWeekDays,
      },
      toAdd,
      alreadyPresent,
      adminModified,
      suggestedSchoolBreaks,
    },
    allNewCandidatesByDate,
    alreadyPresentDates,
    adminModifiedDates,
  };
}
