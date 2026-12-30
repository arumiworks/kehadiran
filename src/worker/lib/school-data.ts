import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import {
  DEFAULT_PRIVACY_NOTICE_TEXT,
  DEFAULT_SCHOOL_SETTINGS,
  type HomeroomAssignment,
  type SchoolSettings,
  SchoolSettingsSchema,
  type SchoolYearRecord,
  SchoolYearRecordSchema,
} from "../../shared/schemas.ts";
import {
  WA_ARRIVAL_FLOOR_PERCENT_DEFAULT,
  WA_ARRIVAL_FLOOR_PERCENT_MAX,
  WA_ARRIVAL_FLOOR_PERCENT_MIN,
  WA_DELAY_MINUTES_DEFAULT,
  WA_DELAY_MINUTES_MAX,
  WA_DELAY_MINUTES_MIN,
} from "../../shared/whatsapp.ts";
import type { StoredClassAssignmentDoc } from "./auth.ts";
import type { FirestoreClient } from "./firestore.ts";

export function formatSchoolDateKey(date: Date, timeZone: string): string {
  const tzDate = new TZDate(date, timeZone);
  return format(tzDate, "yyyy-MM-dd");
}

function normalizeOptionalText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function hydrateSchoolSettings(snap: {
  exists: boolean;
  data: Partial<SchoolSettings> | null;
}): SchoolSettings {
  if (!snap.exists || !snap.data) {
    return { ...DEFAULT_SCHOOL_SETTINGS };
  }

  const merged: SchoolSettings = {
    schoolName: snap.data.schoolName ?? DEFAULT_SCHOOL_SETTINGS.schoolName,
    timezone: snap.data.timezone ?? DEFAULT_SCHOOL_SETTINGS.timezone,
    lateThresholdTime: snap.data.lateThresholdTime ?? DEFAULT_SCHOOL_SETTINGS.lateThresholdTime,
    effectiveDays:
      Array.isArray(snap.data.effectiveDays) && snap.data.effectiveDays.length > 0
        ? snap.data.effectiveDays
        : [...DEFAULT_SCHOOL_SETTINGS.effectiveDays],
    academicYear: snap.data.academicYear ?? DEFAULT_SCHOOL_SETTINGS.academicYear,
    logoLandscapeKey: snap.data.logoLandscapeKey ?? null,
    logoSquareKey: snap.data.logoSquareKey ?? null,
    schoolAddress: normalizeOptionalText(snap.data.schoolAddress),
    schoolCity: normalizeOptionalText(snap.data.schoolCity),
    activeSchoolYearId: normalizeOptionalText(snap.data.activeSchoolYearId),
    privacyNoticeText:
      normalizeOptionalText(snap.data.privacyNoticeText) ?? DEFAULT_PRIVACY_NOTICE_TEXT,
    retentionPolicyStatus: "hold_until_policy",
    publicRecapEnabled:
      typeof snap.data.publicRecapEnabled === "boolean" ? snap.data.publicRecapEnabled : true,
    waEnabled: typeof snap.data.waEnabled === "boolean" ? snap.data.waEnabled : false,
    waDelayMinutes:
      typeof snap.data.waDelayMinutes === "number" &&
      Number.isInteger(snap.data.waDelayMinutes) &&
      snap.data.waDelayMinutes >= WA_DELAY_MINUTES_MIN &&
      snap.data.waDelayMinutes <= WA_DELAY_MINUTES_MAX
        ? snap.data.waDelayMinutes
        : WA_DELAY_MINUTES_DEFAULT,
    waArrivalFloorPercent:
      typeof snap.data.waArrivalFloorPercent === "number" &&
      Number.isInteger(snap.data.waArrivalFloorPercent) &&
      snap.data.waArrivalFloorPercent >= WA_ARRIVAL_FLOOR_PERCENT_MIN &&
      snap.data.waArrivalFloorPercent <= WA_ARRIVAL_FLOOR_PERCENT_MAX
        ? snap.data.waArrivalFloorPercent
        : WA_ARRIVAL_FLOOR_PERCENT_DEFAULT,
  };

  const parsed = SchoolSettingsSchema.safeParse(merged);
  return parsed.success ? parsed.data : { ...DEFAULT_SCHOOL_SETTINGS };
}

export async function loadSchoolSettings(firestore: FirestoreClient): Promise<SchoolSettings> {
  const snap = await firestore.getDocument<Partial<SchoolSettings>>("settings/school");
  return hydrateSchoolSettings(snap);
}

export function hydrateSchoolYearRecord(
  docId: string,
  raw: Partial<SchoolYearRecord>,
): SchoolYearRecord | null {
  const candidate = {
    id: typeof raw.id === "string" && raw.id.trim().length > 0 ? raw.id.trim() : docId,
    name: raw.name,
    startDate: raw.startDate,
    endDate: raw.endDate,
    oddSemesterStart: raw.oddSemesterStart,
    oddSemesterEnd: raw.oddSemesterEnd,
    evenSemesterStart: raw.evenSemesterStart,
    evenSemesterEnd: raw.evenSemesterEnd,
    isActive: Boolean(raw.isActive),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
  const parsed = SchoolYearRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export async function loadSchoolYears(firestore: FirestoreClient): Promise<SchoolYearRecord[]> {
  const rows = await firestore.runQuery<Partial<SchoolYearRecord>>({
    from: [{ collectionId: "schoolYears" }],
  });
  const records: SchoolYearRecord[] = [];
  for (const row of rows) {
    const hydrated = hydrateSchoolYearRecord(row.id, row.data);
    if (hydrated) {
      records.push(hydrated);
    }
  }
  return records.sort((left, right) => {
    const byStart = right.startDate.localeCompare(left.startDate);
    if (byStart !== 0) {
      return byStart;
    }
    return right.name.localeCompare(left.name);
  });
}

export async function loadActiveHomeroomAssignments(
  firestore: FirestoreClient,
  academicYear: string,
  staffUid?: string,
): Promise<HomeroomAssignment[]> {
  const filters: Array<{
    fieldFilter: {
      field: { fieldPath: string };
      op: "EQUAL";
      value: { stringValue: string } | { booleanValue: boolean };
    };
  }> = [
    {
      fieldFilter: {
        field: { fieldPath: "academicYear" },
        op: "EQUAL",
        value: { stringValue: academicYear },
      },
    },
    {
      fieldFilter: {
        field: { fieldPath: "active" },
        op: "EQUAL",
        value: { booleanValue: true },
      },
    },
  ];

  if (staffUid) {
    filters.push({
      fieldFilter: {
        field: { fieldPath: "staffUid" },
        op: "EQUAL",
        value: { stringValue: staffUid },
      },
    });
  }

  const rows = await firestore.runQuery<StoredClassAssignmentDoc>({
    from: [{ collectionId: "classAssignments" }],
    where: {
      compositeFilter: {
        op: "AND",
        filters,
      },
    },
  });

  const collator = new Intl.Collator("id", { numeric: true, sensitivity: "base" });
  return rows
    .map((row) => ({
      id: row.data.id ?? row.id,
      staffUid: row.data.staffUid,
      classId: row.data.classId,
      className: row.data.className,
      academicYear: row.data.academicYear,
      startDate: row.data.startDate,
      endDate: row.data.endDate ?? null,
      active: Boolean(row.data.active),
    }))
    .sort((a, b) => collator.compare(a.className, b.className));
}

/**
 * Memuat seluruh penugasan wali kelas pada tahun ajaran, termasuk yang sudah berakhir.
 * Dipakai untuk cakupan riwayat D-24.
 */
export async function loadStaffHomeroomAssignments(
  firestore: FirestoreClient,
  academicYear: string,
  staffUid: string,
): Promise<HomeroomAssignment[]> {
  const rows = await firestore.runQuery<StoredClassAssignmentDoc>({
    from: [{ collectionId: "classAssignments" }],
    where: {
      compositeFilter: {
        op: "AND",
        filters: [
          {
            fieldFilter: {
              field: { fieldPath: "academicYear" },
              op: "EQUAL",
              value: { stringValue: academicYear },
            },
          },
          {
            fieldFilter: {
              field: { fieldPath: "staffUid" },
              op: "EQUAL",
              value: { stringValue: staffUid },
            },
          },
        ],
      },
    },
  });

  const collator = new Intl.Collator("id", { numeric: true, sensitivity: "base" });
  return rows
    .map((row) => ({
      id: row.data.id ?? row.id,
      staffUid: row.data.staffUid,
      classId: row.data.classId,
      className: row.data.className,
      academicYear: row.data.academicYear,
      startDate: row.data.startDate,
      endDate: row.data.endDate ?? null,
      active: Boolean(row.data.active),
    }))
    .sort((a, b) => collator.compare(a.className, b.className));
}
