import { z } from "zod";
import {
  dateKeyToWeekday,
  getScopedHolidays,
  inclusiveDayCount,
  resolveSchoolDayState,
  resolveStudentHolidayForDate,
  type SchoolDayEntry,
  type SchoolDayKind,
  SchoolDayKindSchema,
  type ScopedHolidayItem,
  ScopedHolidayItemSchema,
  type StudentHolidayTarget,
} from "./calendar.ts";
import { StaffRoleSchema, WEEKDAYS, type Weekday, WeekdaySchema } from "./domain.ts";
import { DateKeySchema, TimeHHmmSchema } from "./schemas.ts";

export const MAX_LATE_TOLERANCE_MINUTES = 240;
export const MAX_SPECIAL_SCHEDULE_DAYS = 366;
export const TODAY_OVERRIDE_REASON_MIN = 5;
export const TODAY_OVERRIDE_REASON_MAX = 255;

export const SCHEDULE_SOURCES = ["today_override", "special", "weekly", "legacy"] as const;
export const ScheduleSourceSchema = z.enum(SCHEDULE_SOURCES);
export type ScheduleSource = z.infer<typeof ScheduleSourceSchema>;

export const SCHEDULE_SOURCE_LABELS: Record<ScheduleSource, string> = {
  today_override: "Perubahan jam hari ini",
  special: "Jadwal khusus",
  weekly: "Pola jam mingguan",
  legacy: "Pengaturan lama",
};

export interface ArrivalHoursWindow {
  openScanTime: string;
  arrivalStartTime: string;
  lateToleranceMinutes: number;
  closeScanTime: string;
}

const TIME_HHMM_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function timeHHmmToMinutes(value: string): number | null {
  const match = TIME_HHMM_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export function minutesToTimeHHmm(totalMinutes: number): string | null {
  if (!Number.isInteger(totalMinutes) || totalMinutes < 0 || totalMinutes > 1439) {
    return null;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function formatTimeDot(hhmm: string): string {
  return hhmm.trim().replace(":", ".");
}

export function computeLateCutoff(
  arrivalStartTime: string,
  lateToleranceMinutes: number,
): string | null {
  const startMinutes = timeHHmmToMinutes(arrivalStartTime);
  if (
    startMinutes === null ||
    !Number.isInteger(lateToleranceMinutes) ||
    lateToleranceMinutes < 0 ||
    lateToleranceMinutes > MAX_LATE_TOLERANCE_MINUTES
  ) {
    return null;
  }
  return minutesToTimeHHmm(startMinutes + lateToleranceMinutes);
}

export type ArrivalHoursValidationResult =
  | { ok: true; lateCutoff: string }
  | { ok: false; field: keyof ArrivalHoursWindow; message: string };

/**
 * BR-JAM-02: openScanTime <= arrivalStartTime <= lateCutoff < closeScanTime <= 23:59,
 * with integer 0 <= lateToleranceMinutes <= 240.
 */
export function validateArrivalHoursOrder(
  window: ArrivalHoursWindow,
): ArrivalHoursValidationResult {
  const openMinutes = timeHHmmToMinutes(window.openScanTime);
  if (openMinutes === null) {
    return {
      ok: false,
      field: "openScanTime",
      message: "Gunakan format jam JJ:mm (contoh: 06:00).",
    };
  }
  const arrivalMinutes = timeHHmmToMinutes(window.arrivalStartTime);
  if (arrivalMinutes === null) {
    return {
      ok: false,
      field: "arrivalStartTime",
      message: "Gunakan format jam JJ:mm (contoh: 07:00).",
    };
  }
  if (
    !Number.isInteger(window.lateToleranceMinutes) ||
    window.lateToleranceMinutes < 0 ||
    window.lateToleranceMinutes > MAX_LATE_TOLERANCE_MINUTES
  ) {
    return {
      ok: false,
      field: "lateToleranceMinutes",
      message: `Toleransi terlambat harus berupa bilangan bulat 0 sampai ${MAX_LATE_TOLERANCE_MINUTES} menit.`,
    };
  }
  const closeMinutes = timeHHmmToMinutes(window.closeScanTime);
  if (closeMinutes === null) {
    return {
      ok: false,
      field: "closeScanTime",
      message: "Gunakan format jam JJ:mm (contoh: 08:00).",
    };
  }
  if (openMinutes > arrivalMinutes) {
    return {
      ok: false,
      field: "openScanTime",
      message: "Jam buka scan tidak boleh lebih lambat dari jam masuk.",
    };
  }
  const cutoffMinutes = arrivalMinutes + window.lateToleranceMinutes;
  const lateCutoff = minutesToTimeHHmm(cutoffMinutes);
  if (lateCutoff === null) {
    return {
      ok: false,
      field: "lateToleranceMinutes",
      message: "Batas tepat waktu melewati pukul 23.59. Kurangi toleransi terlambat.",
    };
  }
  if (cutoffMinutes >= closeMinutes) {
    return {
      ok: false,
      field: "closeScanTime",
      message: "Jam tutup scan harus lebih lambat dari batas tepat waktu.",
    };
  }
  return { ok: true, lateCutoff };
}

function addArrivalWindowIssues(window: ArrivalHoursWindow, ctx: z.RefinementCtx): void {
  const result = validateArrivalHoursOrder(window);
  if (!result.ok) {
    ctx.addIssue({
      code: "custom",
      path: [result.field],
      message: result.message,
    });
  }
}

export const WeeklyDayScheduleSchema = z
  .object({
    isSchoolDay: z.boolean(),
    openScanTime: TimeHHmmSchema.optional(),
    arrivalStartTime: TimeHHmmSchema.optional(),
    lateToleranceMinutes: z
      .number()
      .int("Toleransi terlambat harus berupa bilangan bulat.")
      .min(0, "Toleransi terlambat minimal 0 menit.")
      .max(
        MAX_LATE_TOLERANCE_MINUTES,
        `Toleransi terlambat maksimal ${MAX_LATE_TOLERANCE_MINUTES} menit.`,
      )
      .optional(),
    closeScanTime: TimeHHmmSchema.optional(),
  })
  .superRefine((day, ctx) => {
    if (!day.isSchoolDay) {
      return;
    }
    if (!day.openScanTime) {
      ctx.addIssue({
        code: "custom",
        path: ["openScanTime"],
        message: "Jam buka scan wajib diisi.",
      });
      return;
    }
    if (!day.arrivalStartTime) {
      ctx.addIssue({
        code: "custom",
        path: ["arrivalStartTime"],
        message: "Jam masuk wajib diisi.",
      });
      return;
    }
    if (day.lateToleranceMinutes === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["lateToleranceMinutes"],
        message: "Toleransi terlambat wajib diisi.",
      });
      return;
    }
    if (!day.closeScanTime) {
      ctx.addIssue({
        code: "custom",
        path: ["closeScanTime"],
        message: "Jam tutup scan wajib diisi.",
      });
      return;
    }
    addArrivalWindowIssues(
      {
        openScanTime: day.openScanTime,
        arrivalStartTime: day.arrivalStartTime,
        lateToleranceMinutes: day.lateToleranceMinutes,
        closeScanTime: day.closeScanTime,
      },
      ctx,
    );
  });
export type WeeklyDaySchedule = z.infer<typeof WeeklyDayScheduleSchema>;

export const WeeklyScheduleDaysSchema = z.object({
  mon: WeeklyDayScheduleSchema,
  tue: WeeklyDayScheduleSchema,
  wed: WeeklyDayScheduleSchema,
  thu: WeeklyDayScheduleSchema,
  fri: WeeklyDayScheduleSchema,
  sat: WeeklyDayScheduleSchema,
  sun: WeeklyDayScheduleSchema,
});
export type WeeklyScheduleDays = z.infer<typeof WeeklyScheduleDaysSchema>;

export const DEFAULT_WEEKLY_SCHEDULE_DAYS: WeeklyScheduleDays = {
  mon: {
    isSchoolDay: true,
    openScanTime: "06:00",
    arrivalStartTime: "06:45",
    lateToleranceMinutes: 0,
    closeScanTime: "08:00",
  },
  tue: {
    isSchoolDay: true,
    openScanTime: "06:00",
    arrivalStartTime: "07:00",
    lateToleranceMinutes: 0,
    closeScanTime: "08:00",
  },
  wed: {
    isSchoolDay: true,
    openScanTime: "06:00",
    arrivalStartTime: "07:00",
    lateToleranceMinutes: 0,
    closeScanTime: "08:00",
  },
  thu: {
    isSchoolDay: true,
    openScanTime: "06:00",
    arrivalStartTime: "07:00",
    lateToleranceMinutes: 0,
    closeScanTime: "08:00",
  },
  fri: {
    isSchoolDay: true,
    openScanTime: "06:00",
    arrivalStartTime: "07:00",
    lateToleranceMinutes: 0,
    closeScanTime: "08:00",
  },
  sat: {
    isSchoolDay: true,
    openScanTime: "06:00",
    arrivalStartTime: "07:00",
    lateToleranceMinutes: 0,
    closeScanTime: "08:00",
  },
  sun: {
    isSchoolDay: false,
  },
};

export const WeeklyScheduleVersionSchema = z.object({
  id: z.string().min(1),
  effectiveFrom: DateKeySchema,
  days: WeeklyScheduleDaysSchema,
  note: z.string().trim().max(255).nullable().optional(),
  createdBy: z.string(),
  createdAt: z.string(),
});
export type WeeklyScheduleVersion = z.infer<typeof WeeklyScheduleVersionSchema>;

export const CreateWeeklyScheduleInputSchema = z
  .object({
    effectiveFrom: DateKeySchema,
    days: WeeklyScheduleDaysSchema,
    note: z.string().trim().max(255, "Catatan maksimal 255 karakter.").nullable().optional(),
  })
  .superRefine((data, ctx) => {
    const hasAnySchoolDay = WEEKDAYS.some((day) => data.days[day].isSchoolDay);
    if (!hasAnySchoolDay) {
      ctx.addIssue({
        code: "custom",
        path: ["days"],
        message: "Pilih minimal satu hari sekolah aktif dalam satu minggu.",
      });
    }
  });
export type CreateWeeklyScheduleInput = z.infer<typeof CreateWeeklyScheduleInputSchema>;

const SpecialScheduleBaseSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Nama jadwal khusus minimal 2 karakter.")
    .max(120, "Nama jadwal khusus maksimal 120 karakter."),
  startDate: DateKeySchema,
  endDate: DateKeySchema,
  openScanTime: TimeHHmmSchema,
  arrivalStartTime: TimeHHmmSchema,
  lateToleranceMinutes: z
    .number()
    .int("Toleransi terlambat harus berupa bilangan bulat.")
    .min(0, "Toleransi terlambat minimal 0 menit.")
    .max(
      MAX_LATE_TOLERANCE_MINUTES,
      `Toleransi terlambat maksimal ${MAX_LATE_TOLERANCE_MINUTES} menit.`,
    ),
  closeScanTime: TimeHHmmSchema,
  opensNonSchoolDays: z.boolean().default(false),
});

function refineSpecialSchedule(
  data: z.infer<typeof SpecialScheduleBaseSchema>,
  ctx: z.RefinementCtx,
): void {
  if (data.startDate > data.endDate) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: "Tanggal akhir tidak boleh lebih awal dari tanggal mulai.",
    });
  } else if (inclusiveDayCount(data.startDate, data.endDate) > MAX_SPECIAL_SCHEDULE_DAYS) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: `Rentang jadwal khusus paling lama ${MAX_SPECIAL_SCHEDULE_DAYS} hari.`,
    });
  }
  addArrivalWindowIssues(
    {
      openScanTime: data.openScanTime,
      arrivalStartTime: data.arrivalStartTime,
      lateToleranceMinutes: data.lateToleranceMinutes,
      closeScanTime: data.closeScanTime,
    },
    ctx,
  );
}

export const SpecialScheduleRecordSchema = SpecialScheduleBaseSchema.extend({
  id: z.string().min(1),
  createdBy: z.string(),
  updatedAt: z.string(),
}).superRefine(refineSpecialSchedule);
export type SpecialScheduleRecord = z.infer<typeof SpecialScheduleRecordSchema>;

export const CreateSpecialScheduleInputSchema =
  SpecialScheduleBaseSchema.superRefine(refineSpecialSchedule);
export type CreateSpecialScheduleInput = z.infer<typeof CreateSpecialScheduleInputSchema>;

export const UpdateSpecialScheduleInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Nama jadwal khusus minimal 2 karakter.")
    .max(120, "Nama jadwal khusus maksimal 120 karakter.")
    .optional(),
  startDate: DateKeySchema.optional(),
  endDate: DateKeySchema.optional(),
  openScanTime: TimeHHmmSchema.optional(),
  arrivalStartTime: TimeHHmmSchema.optional(),
  lateToleranceMinutes: z
    .number()
    .int("Toleransi terlambat harus berupa bilangan bulat.")
    .min(0, "Toleransi terlambat minimal 0 menit.")
    .max(
      MAX_LATE_TOLERANCE_MINUTES,
      `Toleransi terlambat maksimal ${MAX_LATE_TOLERANCE_MINUTES} menit.`,
    )
    .optional(),
  closeScanTime: TimeHHmmSchema.optional(),
  opensNonSchoolDays: z.boolean().optional(),
});
export type UpdateSpecialScheduleInput = z.infer<typeof UpdateSpecialScheduleInputSchema>;

export const TodayOverrideReasonSchema = z
  .string()
  .trim()
  .min(
    TODAY_OVERRIDE_REASON_MIN,
    `Alasan perubahan jam minimal ${TODAY_OVERRIDE_REASON_MIN} karakter.`,
  )
  .max(
    TODAY_OVERRIDE_REASON_MAX,
    `Alasan perubahan jam maksimal ${TODAY_OVERRIDE_REASON_MAX} karakter.`,
  );

export const TodayScheduleOverrideSchema = z
  .object({
    date: DateKeySchema,
    openScanTime: TimeHHmmSchema,
    arrivalStartTime: TimeHHmmSchema,
    lateToleranceMinutes: z
      .number()
      .int("Toleransi terlambat harus berupa bilangan bulat.")
      .min(0, "Toleransi terlambat minimal 0 menit.")
      .max(
        MAX_LATE_TOLERANCE_MINUTES,
        `Toleransi terlambat maksimal ${MAX_LATE_TOLERANCE_MINUTES} menit.`,
      ),
    closeScanTime: TimeHHmmSchema,
    reason: TodayOverrideReasonSchema,
    actorUid: z.string().min(1),
    actorName: z.string().optional(),
    actorRole: StaffRoleSchema,
    updatedAt: z.string(),
  })
  .superRefine((data, ctx) => {
    addArrivalWindowIssues(
      {
        openScanTime: data.openScanTime,
        arrivalStartTime: data.arrivalStartTime,
        lateToleranceMinutes: data.lateToleranceMinutes,
        closeScanTime: data.closeScanTime,
      },
      ctx,
    );
  });
export type TodayScheduleOverride = z.infer<typeof TodayScheduleOverrideSchema>;

export const UpsertTodayScheduleOverrideInputSchema = z
  .object({
    date: DateKeySchema.optional(),
    openScanTime: TimeHHmmSchema,
    arrivalStartTime: TimeHHmmSchema,
    lateToleranceMinutes: z
      .number()
      .int("Toleransi terlambat harus berupa bilangan bulat.")
      .min(0, "Toleransi terlambat minimal 0 menit.")
      .max(
        MAX_LATE_TOLERANCE_MINUTES,
        `Toleransi terlambat maksimal ${MAX_LATE_TOLERANCE_MINUTES} menit.`,
      ),
    closeScanTime: TimeHHmmSchema,
    reason: TodayOverrideReasonSchema,
  })
  .superRefine((data, ctx) => {
    addArrivalWindowIssues(
      {
        openScanTime: data.openScanTime,
        arrivalStartTime: data.arrivalStartTime,
        lateToleranceMinutes: data.lateToleranceMinutes,
        closeScanTime: data.closeScanTime,
      },
      ctx,
    );
  });
export type UpsertTodayScheduleOverrideInput = z.infer<
  typeof UpsertTodayScheduleOverrideInputSchema
>;

export const EffectiveArrivalScheduleSchema = z.object({
  dateKey: DateKeySchema,
  weekday: WeekdaySchema,
  isSchoolDay: z.boolean(),
  isForcedOpen: z.boolean(),
  closedReasonType: z.enum(["holiday", "non_effective_day"]).nullable(),
  closedReasonMessage: z.string().nullable(),
  holidayName: z.string().nullable(),
  holidayKind: SchoolDayKindSchema.nullable(),
  scopedHolidays: z.array(ScopedHolidayItemSchema),
  scheduleSource: ScheduleSourceSchema,
  scheduleName: z.string().nullable(),
  hasTodayOverride: z.boolean(),
  todayOverride: TodayScheduleOverrideSchema.nullable(),
  openScanTime: TimeHHmmSchema,
  arrivalStartTime: TimeHHmmSchema,
  lateToleranceMinutes: z.number().int().min(0).max(MAX_LATE_TOLERANCE_MINUTES),
  lateCutoff: TimeHHmmSchema,
  closeScanTime: TimeHHmmSchema,
});
export type EffectiveArrivalSchedule = z.infer<typeof EffectiveArrivalScheduleSchema>;

export function hydrateWeeklyScheduleVersion(
  docId: string,
  raw: Record<string, unknown>,
): WeeklyScheduleVersion | null {
  const candidate = {
    id: typeof raw.id === "string" && raw.id.trim().length > 0 ? raw.id.trim() : docId,
    effectiveFrom: raw.effectiveFrom,
    days: raw.days,
    note:
      typeof raw.note === "string" && raw.note.trim().length > 0
        ? raw.note.trim()
        : raw.note === null
          ? null
          : undefined,
    createdBy: typeof raw.createdBy === "string" ? raw.createdBy : "",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : "",
  };
  const parsed = WeeklyScheduleVersionSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function hydrateSpecialScheduleRecord(
  docId: string,
  raw: Record<string, unknown>,
): SpecialScheduleRecord | null {
  const candidate = {
    id: typeof raw.id === "string" && raw.id.trim().length > 0 ? raw.id.trim() : docId,
    name: raw.name,
    startDate: raw.startDate,
    endDate: raw.endDate,
    openScanTime: raw.openScanTime,
    arrivalStartTime: raw.arrivalStartTime,
    lateToleranceMinutes:
      typeof raw.lateToleranceMinutes === "number"
        ? raw.lateToleranceMinutes
        : Number(raw.lateToleranceMinutes),
    closeScanTime: raw.closeScanTime,
    opensNonSchoolDays: Boolean(raw.opensNonSchoolDays),
    createdBy: typeof raw.createdBy === "string" ? raw.createdBy : "",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
  const parsed = SpecialScheduleRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function hydrateTodayScheduleOverride(
  docId: string,
  raw: Record<string, unknown>,
): TodayScheduleOverride | null {
  const candidate = {
    date: typeof raw.date === "string" && raw.date.trim().length > 0 ? raw.date.trim() : docId,
    openScanTime: raw.openScanTime,
    arrivalStartTime: raw.arrivalStartTime,
    lateToleranceMinutes:
      typeof raw.lateToleranceMinutes === "number"
        ? raw.lateToleranceMinutes
        : Number(raw.lateToleranceMinutes),
    closeScanTime: raw.closeScanTime,
    reason: raw.reason,
    actorUid: typeof raw.actorUid === "string" ? raw.actorUid : "",
    ...(typeof raw.actorName === "string" && raw.actorName.trim().length > 0
      ? { actorName: raw.actorName.trim() }
      : {}),
    actorRole: raw.actorRole,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
  const parsed = TodayScheduleOverrideSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function findActiveSpecialSchedule(
  dateKey: string,
  specialSchedules: readonly SpecialScheduleRecord[],
): SpecialScheduleRecord | null {
  const matching = specialSchedules.filter(
    (item) => item.startDate <= dateKey && dateKey <= item.endDate,
  );
  if (matching.length === 0) {
    return null;
  }
  matching.sort((left, right) => {
    const byUpdated = right.updatedAt.localeCompare(left.updatedAt);
    if (byUpdated !== 0) {
      return byUpdated;
    }
    return right.id.localeCompare(left.id);
  });
  return matching[0] ?? null;
}

function findActiveWeeklySchedule(
  dateKey: string,
  weeklySchedules: readonly WeeklyScheduleVersion[],
): WeeklyScheduleVersion | null {
  const eligible = weeklySchedules.filter((item) => item.effectiveFrom <= dateKey);
  if (eligible.length === 0) {
    return null;
  }
  eligible.sort((left, right) => {
    const byDate = right.effectiveFrom.localeCompare(left.effectiveFrom);
    if (byDate !== 0) {
      return byDate;
    }
    const byCreated = right.createdAt.localeCompare(left.createdAt);
    if (byCreated !== 0) {
      return byCreated;
    }
    return right.id.localeCompare(left.id);
  });
  return eligible[0] ?? null;
}

function legacyWindow(legacyLateThresholdTime: string): {
  openScanTime: string;
  arrivalStartTime: string;
  lateToleranceMinutes: number;
  lateCutoff: string;
  closeScanTime: string;
} {
  const safeThreshold =
    timeHHmmToMinutes(legacyLateThresholdTime) !== null ? legacyLateThresholdTime.trim() : "07:00";
  return {
    openScanTime: "00:00",
    arrivalStartTime: safeThreshold,
    lateToleranceMinutes: 0,
    lateCutoff: safeThreshold,
    closeScanTime: "23:59",
  };
}

/**
 * BR-JAM-01: Resolves effective arrival hours and school-day state for `dateKey`.
 * Precedence: todayOverride > specialSchedule > versioned weeklySchedule > legacy lateThresholdTime.
 */
export function resolveEffectiveArrivalSchedule(input: {
  dateKey: string;
  todayDateKey?: string;
  weekday?: Weekday;
  effectiveDays: readonly Weekday[];
  legacyLateThresholdTime: string;
  schoolDay?: SchoolDayEntry | null;
  weeklySchedules?: readonly WeeklyScheduleVersion[];
  specialSchedules?: readonly SpecialScheduleRecord[];
  todayOverride?: TodayScheduleOverride | null;
}): EffectiveArrivalSchedule {
  const weekday = input.weekday ?? dateKeyToWeekday(input.dateKey);
  const schoolDay = input.schoolDay ?? null;
  const scopedHolidays: ScopedHolidayItem[] = getScopedHolidays(schoolDay);
  const activeSpecial = findActiveSpecialSchedule(input.dateKey, input.specialSchedules ?? []);
  const activeWeekly = findActiveWeeklySchedule(input.dateKey, input.weeklySchedules ?? []);

  const effectiveDaysForDate: readonly Weekday[] = activeWeekly
    ? WEEKDAYS.filter((day) => activeWeekly.days[day].isSchoolDay)
    : input.effectiveDays;

  const baseDayState = resolveSchoolDayState({
    dateKey: input.dateKey,
    weekday,
    effectiveDays: effectiveDaysForDate,
    schoolDay,
  });

  let isSchoolDay = baseDayState.isSchoolDay;
  let isForcedOpen = baseDayState.isForcedOpen;
  let closedReasonType = baseDayState.closedReasonType;
  let closedReasonMessage = baseDayState.closedReasonMessage;
  let holidayName: string | null = baseDayState.holidayName;
  let holidayKind: SchoolDayKind | null = baseDayState.holidayKind;

  // BR-KAL-04: A special schedule with opensNonSchoolDays opens a regular non-school day,
  // unless the date is explicitly marked as a school-wide holiday.
  if (
    !baseDayState.isSchoolDay &&
    baseDayState.closedReasonType === "non_effective_day" &&
    activeSpecial?.opensNonSchoolDays
  ) {
    isSchoolDay = true;
    isForcedOpen = true;
    closedReasonType = null;
    closedReasonMessage = null;
    holidayName = null;
    holidayKind = null;
  }

  const overrideApplies =
    input.todayOverride != null &&
    input.todayOverride.date === input.dateKey &&
    (!input.todayDateKey || input.todayDateKey === input.dateKey);
  const activeOverride = overrideApplies ? (input.todayOverride ?? null) : null;

  const fallback = legacyWindow(input.legacyLateThresholdTime);
  let scheduleSource: ScheduleSource = "legacy";
  let scheduleName: string | null = null;
  let openScanTime = fallback.openScanTime;
  let arrivalStartTime = fallback.arrivalStartTime;
  let lateToleranceMinutes = fallback.lateToleranceMinutes;
  let lateCutoff = fallback.lateCutoff;
  let closeScanTime = fallback.closeScanTime;

  if (activeOverride) {
    const computed = computeLateCutoff(
      activeOverride.arrivalStartTime,
      activeOverride.lateToleranceMinutes,
    );
    if (computed !== null) {
      scheduleSource = "today_override";
      scheduleName = "Perubahan jam hari ini";
      openScanTime = activeOverride.openScanTime;
      arrivalStartTime = activeOverride.arrivalStartTime;
      lateToleranceMinutes = activeOverride.lateToleranceMinutes;
      lateCutoff = computed;
      closeScanTime = activeOverride.closeScanTime;
    }
  } else if (activeSpecial) {
    const computed = computeLateCutoff(
      activeSpecial.arrivalStartTime,
      activeSpecial.lateToleranceMinutes,
    );
    if (computed !== null) {
      scheduleSource = "special";
      scheduleName = activeSpecial.name;
      openScanTime = activeSpecial.openScanTime;
      arrivalStartTime = activeSpecial.arrivalStartTime;
      lateToleranceMinutes = activeSpecial.lateToleranceMinutes;
      lateCutoff = computed;
      closeScanTime = activeSpecial.closeScanTime;
    }
  } else if (activeWeekly) {
    const weeklyDay = activeWeekly.days[weekday];
    if (
      weeklyDay.isSchoolDay &&
      weeklyDay.openScanTime &&
      weeklyDay.arrivalStartTime &&
      weeklyDay.lateToleranceMinutes !== undefined &&
      weeklyDay.closeScanTime
    ) {
      const computed = computeLateCutoff(
        weeklyDay.arrivalStartTime,
        weeklyDay.lateToleranceMinutes,
      );
      if (computed !== null) {
        scheduleSource = "weekly";
        scheduleName = activeWeekly.note ?? `Pola mulai ${activeWeekly.effectiveFrom}`;
        openScanTime = weeklyDay.openScanTime;
        arrivalStartTime = weeklyDay.arrivalStartTime;
        lateToleranceMinutes = weeklyDay.lateToleranceMinutes;
        lateCutoff = computed;
        closeScanTime = weeklyDay.closeScanTime;
      }
    }
  }

  return {
    dateKey: input.dateKey,
    weekday,
    isSchoolDay,
    isForcedOpen,
    closedReasonType,
    closedReasonMessage,
    holidayName,
    holidayKind,
    scopedHolidays,
    scheduleSource,
    scheduleName,
    hasTodayOverride: activeOverride !== null,
    todayOverride: activeOverride,
    openScanTime,
    arrivalStartTime,
    lateToleranceMinutes,
    lateCutoff,
    closeScanTime,
  };
}

export type ScanWindowEvaluationResult =
  | { ok: true }
  | {
      ok: false;
      code: "NOT_SCHOOL_DAY" | "SCOPED_HOLIDAY" | "SCAN_NOT_OPEN" | "SCAN_CLOSED";
      message: string;
    };

/**
 * BR-JAM-04: Evaluates school day, scan window [openScanTime, closeScanTime), and scoped holidays
 * with exact plain-Indonesian rejection messages.
 * - Legacy pre-migration schedules skip open/close rejection for backward compatibility.
 * - Manual arrival skips open/close rejection (BR-KOR-02).
 */
export function evaluateScanWindow(options: {
  timeHHmm: string;
  source: "qr_scan" | "manual";
  schedule: Pick<
    EffectiveArrivalSchedule,
    "isSchoolDay" | "scheduleSource" | "openScanTime" | "closeScanTime" | "scopedHolidays"
  >;
  student?: StudentHolidayTarget | null;
}): ScanWindowEvaluationResult {
  const { timeHHmm, source, schedule, student } = options;

  if (!schedule.isSchoolDay) {
    return {
      ok: false,
      code: "NOT_SCHOOL_DAY",
      message: "Hari ini bukan hari sekolah.",
    };
  }

  if (source === "qr_scan" && schedule.scheduleSource !== "legacy") {
    if (timeHHmm < schedule.openScanTime) {
      return {
        ok: false,
        code: "SCAN_NOT_OPEN",
        message: `Scan masuk dibuka pukul ${formatTimeDot(schedule.openScanTime)}.`,
      };
    }
    if (timeHHmm >= schedule.closeScanTime) {
      return {
        ok: false,
        code: "SCAN_CLOSED",
        message: "Sesi masuk sudah ditutup. Catat lewat input manual jika siswa baru tiba.",
      };
    }
  }

  if (student) {
    const matchedHoliday = resolveStudentHolidayForDate(schedule.scopedHolidays, student);
    if (matchedHoliday) {
      return {
        ok: false,
        code: "SCOPED_HOLIDAY",
        message: `${matchedHoliday.name} untuk ${matchedHoliday.scopeLabel} hari ini.`,
      };
    }
  }

  return { ok: true };
}
