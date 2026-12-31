import { z } from "zod";

export const STAFF_ROLES = [
  "admin",
  "headmaster",
  "vice_headmaster",
  "tu",
  "counselor",
  "duty_teacher",
  "homeroom_teacher",
] as const;

export const StaffRoleSchema = z.enum(STAFF_ROLES);
export type StaffRole = z.infer<typeof StaffRoleSchema>;

export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  admin: "Admin",
  headmaster: "Kepala Sekolah",
  vice_headmaster: "Wakasek",
  tu: "Tata Usaha (TU)",
  counselor: "Guru BK",
  duty_teacher: "Guru Piket",
  homeroom_teacher: "Wali Kelas",
};

export const ROLE_CAPABILITY_GROUPS = {
  scan: ["admin", "duty_teacher"] as const satisfies readonly StaffRole[],
  viewAttendance: [
    "admin",
    "tu",
    "headmaster",
    "vice_headmaster",
    "counselor",
    "homeroom_teacher",
  ] as const satisfies readonly StaffRole[],
  viewAttendanceSchoolWide: [
    "admin",
    "tu",
    "headmaster",
    "vice_headmaster",
    "counselor",
  ] as const satisfies readonly StaffRole[],
  correctAttendance: [
    "admin",
    "counselor",
    "homeroom_teacher",
  ] as const satisfies readonly StaffRole[],
  correctAttendanceSchoolWide: ["admin", "counselor"] as const satisfies readonly StaffRole[],
  verifyLeave: ["admin", "counselor", "homeroom_teacher"] as const satisfies readonly StaffRole[],
  verifyLeaveSchoolWide: ["admin", "counselor"] as const satisfies readonly StaffRole[],
  viewLeaves: [
    "admin",
    "counselor",
    "homeroom_teacher",
    "headmaster",
    "vice_headmaster",
  ] as const satisfies readonly StaffRole[],
  viewReports: [
    "admin",
    "tu",
    "headmaster",
    "vice_headmaster",
    "counselor",
    "homeroom_teacher",
  ] as const satisfies readonly StaffRole[],
  viewReportsSchoolWide: [
    "admin",
    "tu",
    "headmaster",
    "vice_headmaster",
    "counselor",
  ] as const satisfies readonly StaffRole[],
  manageStudents: ["admin", "tu"] as const satisfies readonly StaffRole[],
  manageAdmin: ["admin"] as const satisfies readonly StaffRole[],
  restoreBackup: ["admin"] as const satisfies readonly StaffRole[],
  overrideTodaySchedule: ["admin", "duty_teacher"] as const satisfies readonly StaffRole[],
  manageWaHolds: ["admin", "duty_teacher"] as const satisfies readonly StaffRole[],
} as const;

export function hasAnyStaffRole(
  roles: readonly StaffRole[],
  allowed: readonly StaffRole[],
): boolean {
  return roles.some((role) => allowed.includes(role));
}

export function canScanByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.scan);
}

export function canViewAttendanceByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.viewAttendance);
}

export function hasSchoolWideAttendanceViewByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.viewAttendanceSchoolWide);
}

export function canCorrectAttendanceByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.correctAttendance);
}

export function hasSchoolWideAttendanceCorrectionByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.correctAttendanceSchoolWide);
}

export function canVerifyLeaveByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.verifyLeave);
}

export function hasSchoolWideLeaveVerifyByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.verifyLeaveSchoolWide);
}

export function canViewLeavesByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.viewLeaves);
}

export function canViewReportsByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.viewReports);
}

export function hasSchoolWideReportsByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.viewReportsSchoolWide);
}

export function canManageStudentsByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.manageStudents);
}

export function canManageAdminByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.manageAdmin);
}

export function canRestoreBackupByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.restoreBackup);
}

export function canOverrideTodayScheduleByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.overrideTodaySchedule);
}

export function canManageWaHoldsByRole(roles: readonly StaffRole[]): boolean {
  return hasAnyStaffRole(roles, ROLE_CAPABILITY_GROUPS.manageWaHolds);
}

export interface RoleCapabilities {
  canScan: boolean;
  canViewAttendance: boolean;
  hasSchoolWideAttendanceView: boolean;
  canCorrectAttendance: boolean;
  hasSchoolWideAttendanceCorrection: boolean;
  canVerifyLeave: boolean;
  hasSchoolWideLeaveVerify: boolean;
  canViewLeaves: boolean;
  canViewReports: boolean;
  hasSchoolWideReports: boolean;
  canManageStudents: boolean;
  canManageAdmin: boolean;
  canRestoreBackup: boolean;
  canOverrideTodaySchedule: boolean;
  canManageWaHolds: boolean;
}

export function getRoleCapabilities(roles: readonly StaffRole[]): RoleCapabilities {
  return {
    canScan: canScanByRole(roles),
    canViewAttendance: canViewAttendanceByRole(roles),
    hasSchoolWideAttendanceView: hasSchoolWideAttendanceViewByRole(roles),
    canCorrectAttendance: canCorrectAttendanceByRole(roles),
    hasSchoolWideAttendanceCorrection: hasSchoolWideAttendanceCorrectionByRole(roles),
    canVerifyLeave: canVerifyLeaveByRole(roles),
    hasSchoolWideLeaveVerify: hasSchoolWideLeaveVerifyByRole(roles),
    canViewLeaves: canViewLeavesByRole(roles),
    canViewReports: canViewReportsByRole(roles),
    hasSchoolWideReports: hasSchoolWideReportsByRole(roles),
    canManageStudents: canManageStudentsByRole(roles),
    canManageAdmin: canManageAdminByRole(roles),
    canRestoreBackup: canRestoreBackupByRole(roles),
    canOverrideTodaySchedule: canOverrideTodayScheduleByRole(roles),
    canManageWaHolds: canManageWaHoldsByRole(roles),
  };
}

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export const WeekdaySchema = z.enum(WEEKDAYS);
export type Weekday = z.infer<typeof WeekdaySchema>;

export const WEEKDAY_LABELS: Record<Weekday, string> = {
  mon: "Senin",
  tue: "Selasa",
  wed: "Rabu",
  thu: "Kamis",
  fri: "Jumat",
  sat: "Sabtu",
  sun: "Minggu",
};

export const ATTENDANCE_STATUSES = [
  "present",
  "late",
  "excused",
  "sick",
  "dispensasi",
  "absent",
] as const;

export const AttendanceStatusSchema = z.enum(ATTENDANCE_STATUSES);
export type AttendanceStatus = z.infer<typeof AttendanceStatusSchema>;

export const ATTENDANCE_SOURCES = [
  "qr_scan",
  "manual",
  "correction",
  "leave",
  "auto_alfa",
] as const;
export const AttendanceSourceSchema = z.enum(ATTENDANCE_SOURCES);
export type AttendanceSource = z.infer<typeof AttendanceSourceSchema>;

/**
 * NISN disimpan sebagai string tepat 10 digit agar angka nol di depan tetap utuh.
 */
export const NisnSchema = z
  .string()
  .trim()
  .regex(/^\d{10}$/, "NISN harus terdiri dari tepat 10 digit angka.");

export const R2_PREFIXES = {
  schoolAssets: "school-assets",
  exports: "exports",
  imports: "imports",
  students: "students",
  backups: "backups",
  leaveAttachments: "leave-attachments",
} as const;

export type R2PrefixKey = keyof typeof R2_PREFIXES;
export type R2PrefixValue = (typeof R2_PREFIXES)[R2PrefixKey];

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidIanaTimezone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * D-23: Datang tepat pada jam batas tetap berstatus Hadir;
 * status Terlambat berlaku setelah melewati jam batas.
 */
export function evaluateArrivalStatus(
  arrivalHHmm: string,
  thresholdHHmm: string,
): "present" | "late" {
  return arrivalHHmm <= thresholdHHmm ? "present" : "late";
}

/**
 * D-23: Pemindaian ditolak pada hari libur atau di luar hari efektif sekolah.
 */
export function isEffectiveSchoolDay(
  weekday: Weekday,
  effectiveDays: readonly Weekday[],
  isHoliday: boolean,
): boolean {
  return !isHoliday && effectiveDays.includes(weekday);
}

export function normalizeClassId(className: string): string {
  return className
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * ABS-14: cadangan berkala data sekolah ke R2 `backups/` (D-17, D-25).
 * Hanya admin. Worker yang menulis dan menyajikan berkas. UI tidak menyebut R2.
 */
export const BACKUP_TRIGGERS = ["manual", "scheduled"] as const;
export const BackupTriggerSchema = z.enum(BACKUP_TRIGGERS);
export type BackupTrigger = z.infer<typeof BackupTriggerSchema>;

export const BACKUP_TRIGGER_LABELS: Record<BackupTrigger, string> = {
  manual: "Dibuat admin",
  scheduled: "Cadangan bulanan",
};

/** Simpan cadangan selama 3 tahun (D-25). */
export const BACKUP_RETENTION_DAYS = 1095;

/**
 * Cron UTC 15.00 pada tanggal 28-31. Handler hanya menulis cadangan
 * pada hari terakhir bulan menurut zona waktu sekolah (22.00 Asia/Jakarta).
 */
export const BACKUP_CRON_UTC = "0 15 28-31 * *";

export const BACKUP_FILE_NAMES = [
  "manifest.json",
  "snapshot.json",
  "students.csv",
  "staff.csv",
  "attendance.csv",
] as const;
export const BackupFileNameSchema = z.enum(BACKUP_FILE_NAMES);
export type BackupFileName = z.infer<typeof BackupFileNameSchema>;

export const BACKUP_FILE_LABELS: Record<BackupFileName, string> = {
  "manifest.json": "Ringkasan cadangan",
  "snapshot.json": "Salinan lengkap JSON",
  "students.csv": "Daftar siswa CSV",
  "staff.csv": "Daftar staf CSV",
  "attendance.csv": "Catatan kehadiran CSV",
};

export const BACKUP_FILE_CONTENT_TYPES: Record<BackupFileName, string> = {
  "manifest.json": "application/json; charset=utf-8",
  "snapshot.json": "application/json; charset=utf-8",
  "students.csv": "text/csv; charset=utf-8",
  "staff.csv": "text/csv; charset=utf-8",
  "attendance.csv": "text/csv; charset=utf-8",
};

export const BackupIdSchema = z
  .string()
  .trim()
  .regex(
    /^(bulanan-\d{4}-\d{2}|harian-\d{4}-\d{2}-\d{2}|manual-\d{8}T\d{6}Z)$/,
    "Kode cadangan tidak dikenali.",
  );

export const SCHOOL_GRADES = [7, 8, 9] as const;
export const SchoolGradeSchema = z.union([z.literal(7), z.literal(8), z.literal(9)]);
export type SchoolGrade = z.infer<typeof SchoolGradeSchema>;

export const SCHOOL_GRADE_LABELS: Record<SchoolGrade, string> = {
  7: "Kelas 7",
  8: "Kelas 8",
  9: "Kelas 9",
};

/**
 * Infers grade level (7, 8, or 9) from an Arabic or Roman class name such as "7A", "Kelas 8 B", or "IX-C".
 */
export function inferGradeFromClassName(className: string): SchoolGrade | null {
  const cleaned = className
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^kelas\s+/i, "");
  if (!cleaned) {
    return null;
  }

  const arabicMatch = /^([789])(?:[^0-9]|$)/.exec(cleaned);
  if (arabicMatch?.[1]) {
    const grade = Number(arabicMatch[1]);
    if (grade === 7 || grade === 8 || grade === 9) {
      return grade;
    }
  }

  const romanMatch = /^(VIII|VII|IX)(?:[^IVX]|$)/i.exec(cleaned);
  if (romanMatch?.[1]) {
    const token = romanMatch[1].toUpperCase();
    if (token === "VII") {
      return 7;
    }
    if (token === "VIII") {
      return 8;
    }
    if (token === "IX") {
      return 9;
    }
  }

  return null;
}

export function normalizeClassGrade(rawGrade: unknown, className: string): SchoolGrade | null {
  if (rawGrade === 7 || rawGrade === 8 || rawGrade === 9) {
    return rawGrade;
  }
  if (typeof rawGrade === "string") {
    const trimmed = rawGrade.trim();
    if (trimmed === "7") {
      return 7;
    }
    if (trimmed === "8") {
      return 8;
    }
    if (trimmed === "9") {
      return 9;
    }
  }
  return inferGradeFromClassName(className);
}

export const BackupCountsSchema = z.object({
  staff: z.number().int().nonnegative(),
  students: z.number().int().nonnegative(),
  classes: z.number().int().nonnegative(),
  classAssignments: z.number().int().nonnegative(),
  holidays: z.number().int().nonnegative(),
  schoolYears: z.number().int().nonnegative().optional(),
  weeklySchedules: z.number().int().nonnegative().optional(),
  specialSchedules: z.number().int().nonnegative().optional(),
  todayScheduleOverrides: z.number().int().nonnegative().optional(),
  leaveRequests: z.number().int().nonnegative().optional(),
  leaveGroups: z.number().int().nonnegative().optional(),
  attachmentAccessLogs: z.number().int().nonnegative().optional(),
  leaveAttachments: z.number().int().nonnegative().optional(),
  flaggedScans: z.number().int().nonnegative().optional(),
  announcements: z.number().int().nonnegative().optional(),
  subjects: z.number().int().nonnegative().optional(),
  classSchedules: z.number().int().nonnegative().optional(),
  waTemplates: z.number().int().nonnegative().optional(),
  waOutbox: z.number().int().nonnegative().optional(),
  waHolds: z.number().int().nonnegative().optional(),
  attendanceEntries: z.number().int().nonnegative(),
  attendanceChanges: z.number().int().nonnegative(),
  photos: z.number().int().nonnegative().optional(),
});
export type BackupCounts = z.infer<typeof BackupCountsSchema>;

export const BackupFileInfoSchema = z.object({
  name: BackupFileNameSchema,
  contentType: z.string().min(1),
  bytes: z.number().int().nonnegative(),
});
export type BackupFileInfo = z.infer<typeof BackupFileInfoSchema>;

export const BackupPhotoRefSchema = z.object({
  studentId: z.string().min(1),
  key: z.string().min(1),
  version: z.string().nullable().optional(),
});
export type BackupPhotoRef = z.infer<typeof BackupPhotoRefSchema>;

export const BackupLeaveAttachmentRefSchema = z.object({
  attachmentId: z.string().min(1),
  r2Key: z.string().min(1),
  backupKey: z.string().min(1),
  contentType: z.string().min(1),
});
export type BackupLeaveAttachmentRef = z.infer<typeof BackupLeaveAttachmentRefSchema>;

export const BackupManifestSchema = z.object({
  id: BackupIdSchema,
  createdAt: z.string().min(1),
  schoolDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  trigger: BackupTriggerSchema,
  actorUid: z.string().nullable(),
  actorName: z.string().nullable(),
  academicYear: z.string().min(1),
  schoolName: z.string().min(1),
  counts: BackupCountsSchema,
  files: z.array(BackupFileInfoSchema),
  photoRefs: z.array(BackupPhotoRefSchema).optional(),
  leaveAttachmentRefs: z.array(BackupLeaveAttachmentRefSchema).optional(),
});
export type BackupManifest = z.infer<typeof BackupManifestSchema>;

export const BackupSummarySchema = BackupManifestSchema;
export type BackupSummary = z.infer<typeof BackupSummarySchema>;

export const BackupLastRunStatusSchema = z.object({
  ranAt: z.string().min(1),
  trigger: BackupTriggerSchema,
  status: z.enum(["ok", "failed"]),
  backupId: z.string().nullable(),
  reusedExisting: z.boolean(),
  error: z.string().nullable(),
});
export type BackupLastRunStatus = z.infer<typeof BackupLastRunStatusSchema>;

export const BackupListResponseSchema = z.object({
  backups: z.array(BackupSummarySchema),
  latest: BackupSummarySchema.nullable(),
  retentionDays: z.literal(BACKUP_RETENTION_DAYS),
  lastRun: BackupLastRunStatusSchema.nullable().optional(),
});
export type BackupListResponse = z.infer<typeof BackupListResponseSchema>;

export const BackupCreateResponseSchema = z.object({
  backup: BackupSummarySchema,
  reusedExisting: z.boolean(),
});
export type BackupCreateResponse = z.infer<typeof BackupCreateResponseSchema>;

export function scheduledBackupId(schoolDate: string): string {
  return `bulanan-${schoolDate.slice(0, 7)}`;
}

/** `schoolDate` memakai format `YYYY-MM-DD` di zona waktu sekolah. */
export function isLastSchoolDayOfMonth(schoolDate: string): boolean {
  const year = Number(schoolDate.slice(0, 4));
  const month = Number(schoolDate.slice(5, 7));
  const day = Number(schoolDate.slice(8, 10));
  if (!year || !month || !day) {
    return false;
  }
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day === lastDay;
}

export function manualBackupId(now: Date): string {
  const iso = now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return `manual-${iso}`;
}

/** D-59: admin types the current school name before a full restore. */
export const BackupRestorePreviewSchema = z.object({
  backup: BackupSummarySchema,
  schoolName: z.string().min(1),
  confirmationLabel: z.string().min(1),
  currentCounts: BackupCountsSchema,
  backupCounts: BackupCountsSchema,
  warning: z.string().min(1),
});
export type BackupRestorePreview = z.infer<typeof BackupRestorePreviewSchema>;

export const BackupRestoreInputSchema = z.object({
  confirmation: z.string().trim().min(1, "Ketik nama sekolah untuk mengonfirmasi pemulihan."),
});
export type BackupRestoreInput = z.infer<typeof BackupRestoreInputSchema>;

export const BackupRestoreResponseSchema = z.object({
  restoredBackupId: BackupIdSchema,
  safetyBackupId: BackupIdSchema,
  counts: BackupCountsSchema,
});
export type BackupRestoreResponse = z.infer<typeof BackupRestoreResponseSchema>;
