import { z } from "zod";
import {
  type SchoolDayEntry,
  SchoolDayEntrySchema,
  type UpsertSchoolDayInput,
  UpsertSchoolDayInputSchema,
} from "./calendar.ts";
import { isValidIanaTimezone, StaffRoleSchema, type Weekday, WeekdaySchema } from "./domain.ts";

export const UsernameSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Username minimal 3 karakter.")
  .max(32, "Username maksimal 32 karakter.")
  .regex(
    /^[a-z0-9._-]+$/,
    "Username hanya boleh berisi huruf kecil, angka, titik, garis bawah, atau tanda hubung.",
  );

export const OptionalEmailSchema = z.union([
  z.literal(""),
  z.string().trim().toLowerCase().pipe(z.email("Format email Google tidak valid.")),
]);

export const TimeHHmmSchema = z
  .string()
  .trim()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Gunakan format jam JJ:mm (contoh: 07:00).");

export const DateKeySchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Gunakan format tanggal YYYY-MM-DD.")
  .refine((value) => {
    const [yearRaw, monthRaw, dayRaw] = value.split("-");
    const year = Number(yearRaw);
    const month = Number(monthRaw);
    const day = Number(dayRaw);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, "Tanggal kalender tidak valid.");

export const AcademicYearSchema = z
  .string()
  .trim()
  .regex(/^\d{4}\/\d{4}$/, "Gunakan format tahun ajaran YYYY/YYYY (contoh: 2026/2027).")
  .refine((value) => {
    const [startRaw, endRaw] = value.split("/");
    return Number(endRaw) === Number(startRaw) + 1;
  }, "Tahun akhir harus tepat 1 tahun setelah tahun awal.");

export const IanaTimezoneSchema = z
  .string()
  .trim()
  .min(1, "Zona waktu wajib diisi.")
  .refine((tz) => isValidIanaTimezone(tz), "Zona waktu IANA tidak valid.");

export const RETENTION_POLICY_STATUSES = ["hold_until_policy"] as const;
export const RetentionPolicyStatusSchema = z.enum(RETENTION_POLICY_STATUSES);
export type RetentionPolicyStatus = z.infer<typeof RetentionPolicyStatusSchema>;

export const DEFAULT_PRIVACY_NOTICE_TEXT =
  "PRIMA Absensi mencatat data kehadiran siswa SMP Negeri 1 Dawe Kudus untuk keperluan administrasi sekolah dan pendampingan belajar. Data siswa hanya diakses oleh staf sekolah yang berwenang. Untuk pertanyaan atau perbaikan data, silakan hubungi Tata Usaha atau Admin sekolah.";

export const OptionalNipSchema = z
  .union([
    z.null(),
    z
      .string()
      .trim()
      .max(30, "NIP maksimal 30 karakter.")
      .refine(
        (value) => value === "" || /^[0-9 .-]+$/.test(value),
        "NIP hanya boleh berisi angka, spasi, titik, atau tanda hubung.",
      ),
  ])
  .transform((value) => {
    if (value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  });

export const SchoolSettingsSchema = z.object({
  schoolName: z.string().trim().min(2, "Nama sekolah minimal 2 karakter.").max(120),
  timezone: IanaTimezoneSchema,
  lateThresholdTime: TimeHHmmSchema,
  effectiveDays: z.array(WeekdaySchema).min(1, "Pilih minimal satu hari efektif sekolah.").max(7),
  academicYear: AcademicYearSchema,
  logoLandscapeKey: z.string().nullable(),
  logoSquareKey: z.string().nullable(),
  schoolAddress: z
    .string()
    .trim()
    .max(255, "Alamat sekolah maksimal 255 karakter.")
    .nullable()
    .optional(),
  schoolCity: z
    .string()
    .trim()
    .max(100, "Kota/kabupaten maksimal 100 karakter.")
    .nullable()
    .optional(),
  activeSchoolYearId: z.string().trim().max(40).nullable().optional(),
  privacyNoticeText: z
    .string()
    .trim()
    .max(2000, "Pemberitahuan privasi maksimal 2.000 karakter.")
    .nullable()
    .optional(),
  retentionPolicyStatus: RetentionPolicyStatusSchema.optional(),
  publicRecapEnabled: z.boolean().optional(),
  waEnabled: z.boolean().optional(),
  waDelayMinutes: z.number().int().min(15).max(240).optional(),
  waArrivalFloorPercent: z.number().int().min(10).max(90).optional(),
});
export type SchoolSettings = z.infer<typeof SchoolSettingsSchema>;

export const DEFAULT_SCHOOL_SETTINGS: SchoolSettings = {
  schoolName: "SMP Negeri 1 Dawe Kudus",
  timezone: "Asia/Jakarta",
  lateThresholdTime: "07:00",
  effectiveDays: ["mon", "tue", "wed", "thu", "fri", "sat"] satisfies Weekday[],
  academicYear: "2026/2027",
  logoLandscapeKey: null,
  logoSquareKey: null,
  schoolAddress: null,
  schoolCity: null,
  activeSchoolYearId: null,
  privacyNoticeText: DEFAULT_PRIVACY_NOTICE_TEXT,
  retentionPolicyStatus: "hold_until_policy",
  publicRecapEnabled: true,
  waEnabled: false,
  waDelayMinutes: 60,
  waArrivalFloorPercent: 50,
};

export const UpdateSchoolSettingsSchema = z.object({
  schoolName: z.string().trim().min(2, "Nama sekolah minimal 2 karakter.").max(120),
  timezone: IanaTimezoneSchema,
  lateThresholdTime: TimeHHmmSchema,
  effectiveDays: z.array(WeekdaySchema).min(1, "Pilih minimal satu hari efektif sekolah.").max(7),
  academicYear: AcademicYearSchema,
  logoLandscapeKey: z.string().nullable().optional(),
  logoSquareKey: z.string().nullable().optional(),
  schoolAddress: z
    .string()
    .trim()
    .max(255, "Alamat sekolah maksimal 255 karakter.")
    .nullable()
    .optional(),
  schoolCity: z
    .string()
    .trim()
    .max(100, "Kota/kabupaten maksimal 100 karakter.")
    .nullable()
    .optional(),
  activeSchoolYearId: z.string().trim().max(40).nullable().optional(),
  privacyNoticeText: z
    .string()
    .trim()
    .max(2000, "Pemberitahuan privasi maksimal 2.000 karakter.")
    .nullable()
    .optional(),
  retentionPolicyStatus: RetentionPolicyStatusSchema.optional(),
  publicRecapEnabled: z.boolean().optional(),
  waEnabled: z.boolean().optional(),
  waDelayMinutes: z.number().int().min(15).max(240).optional(),
  waArrivalFloorPercent: z.number().int().min(10).max(90).optional(),
});
export type UpdateSchoolSettingsInput = z.infer<typeof UpdateSchoolSettingsSchema>;

export function makeSchoolYearDocId(name: string): string {
  return name.trim().replace(/\//g, "-");
}

export interface SchoolYearBounds {
  startDate: string;
  endDate: string;
  oddSemesterStart: string;
  oddSemesterEnd: string;
  evenSemesterStart: string;
  evenSemesterEnd: string;
}

export function schoolYearsOverlap(
  a: Pick<SchoolYearBounds, "startDate" | "endDate">,
  b: Pick<SchoolYearBounds, "startDate" | "endDate">,
): boolean {
  return a.startDate <= b.endDate && b.startDate <= a.endDate;
}

function validateSchoolYearBounds(data: SchoolYearBounds, ctx: z.RefinementCtx): void {
  if (data.startDate >= data.endDate) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: "Tanggal akhir tahun ajaran harus setelah tanggal mulai.",
    });
  }
  if (data.oddSemesterStart < data.startDate || data.oddSemesterStart > data.endDate) {
    ctx.addIssue({
      code: "custom",
      path: ["oddSemesterStart"],
      message: "Tanggal mulai semester ganjil harus berada di dalam rentang tahun ajaran.",
    });
  }
  if (data.oddSemesterEnd < data.oddSemesterStart || data.oddSemesterEnd > data.endDate) {
    ctx.addIssue({
      code: "custom",
      path: ["oddSemesterEnd"],
      message:
        "Tanggal akhir semester ganjil harus sama atau setelah mulai semester ganjil dan berada di dalam tahun ajaran.",
    });
  }
  if (data.evenSemesterStart < data.startDate || data.evenSemesterStart > data.endDate) {
    ctx.addIssue({
      code: "custom",
      path: ["evenSemesterStart"],
      message: "Tanggal mulai semester genap harus berada di dalam rentang tahun ajaran.",
    });
  }
  if (data.evenSemesterEnd < data.evenSemesterStart || data.evenSemesterEnd > data.endDate) {
    ctx.addIssue({
      code: "custom",
      path: ["evenSemesterEnd"],
      message:
        "Tanggal akhir semester genap harus sama atau setelah mulai semester genap dan berada di dalam tahun ajaran.",
    });
  }
  if (data.oddSemesterEnd >= data.evenSemesterStart) {
    ctx.addIssue({
      code: "custom",
      path: ["evenSemesterStart"],
      message: "Semester genap harus dimulai setelah semester ganjil berakhir.",
    });
  }
}

const SchoolYearBaseSchema = z.object({
  name: AcademicYearSchema,
  startDate: DateKeySchema,
  endDate: DateKeySchema,
  oddSemesterStart: DateKeySchema,
  oddSemesterEnd: DateKeySchema,
  evenSemesterStart: DateKeySchema,
  evenSemesterEnd: DateKeySchema,
  isActive: z.boolean().default(false),
});

export const SchoolYearRecordSchema = SchoolYearBaseSchema.extend({
  id: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
}).superRefine(validateSchoolYearBounds);
export type SchoolYearRecord = z.infer<typeof SchoolYearRecordSchema>;

export const CreateSchoolYearInputSchema =
  SchoolYearBaseSchema.superRefine(validateSchoolYearBounds);
export type CreateSchoolYearInput = z.infer<typeof CreateSchoolYearInputSchema>;

export const UpdateSchoolYearInputSchema = z
  .object({
    name: AcademicYearSchema.optional(),
    startDate: DateKeySchema.optional(),
    endDate: DateKeySchema.optional(),
    oddSemesterStart: DateKeySchema.optional(),
    oddSemesterEnd: DateKeySchema.optional(),
    evenSemesterStart: DateKeySchema.optional(),
    evenSemesterEnd: DateKeySchema.optional(),
    isActive: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (
      data.startDate !== undefined &&
      data.endDate !== undefined &&
      data.oddSemesterStart !== undefined &&
      data.oddSemesterEnd !== undefined &&
      data.evenSemesterStart !== undefined &&
      data.evenSemesterEnd !== undefined
    ) {
      validateSchoolYearBounds(
        {
          startDate: data.startDate,
          endDate: data.endDate,
          oddSemesterStart: data.oddSemesterStart,
          oddSemesterEnd: data.oddSemesterEnd,
          evenSemesterStart: data.evenSemesterStart,
          evenSemesterEnd: data.evenSemesterEnd,
        },
        ctx,
      );
    }
  });
export type UpdateSchoolYearInput = z.infer<typeof UpdateSchoolYearInputSchema>;

export const HolidayEntrySchema = SchoolDayEntrySchema;
export type HolidayEntry = SchoolDayEntry;

export const UpsertHolidayInputSchema = UpsertSchoolDayInputSchema;
export type UpsertHolidayInput = UpsertSchoolDayInput;

export const HomeroomAssignmentSchema = z.object({
  id: z.string().min(1),
  staffUid: z.string().min(1),
  classId: z.string().min(1),
  className: z.string().min(1),
  academicYear: AcademicYearSchema,
  startDate: DateKeySchema,
  endDate: DateKeySchema.nullable(),
  active: z.boolean(),
});
export type HomeroomAssignment = z.infer<typeof HomeroomAssignmentSchema>;

export const StaffProfileSchema = z.object({
  uid: z.string().min(1),
  name: z.string().min(1),
  username: z.string().min(1),
  nip: z.string().nullable().optional(),
  allowedGoogleEmail: z.string().nullable(),
  hasPassword: z.boolean(),
  roles: z.array(StaffRoleSchema).min(1),
  active: z.boolean(),
  homeroomClassName: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type StaffProfile = z.infer<typeof StaffProfileSchema>;

export const UsernameLoginInputSchema = z.object({
  username: z.string().trim().min(1, "Username wajib diisi.").max(64),
  password: z.string().min(1, "Kata sandi wajib diisi.").max(128),
});
export type UsernameLoginInput = z.infer<typeof UsernameLoginInputSchema>;

export const GoogleLoginInputSchema = z.object({
  idToken: z.string().trim().min(1, "Token autentikasi Google tidak ditemukan."),
});
export type GoogleLoginInput = z.infer<typeof GoogleLoginInputSchema>;

export const BootstrapAdminInputSchema = z.object({
  schoolName: z.string().trim().min(2, "Nama sekolah minimal 2 karakter.").max(120),
  adminName: z.string().trim().min(2, "Nama lengkap Admin minimal 2 karakter.").max(120),
  username: UsernameSchema,
  password: z.string().min(8, "Kata sandi minimal 8 karakter.").max(128),
  allowedGoogleEmail: OptionalEmailSchema,
  googleIdToken: z.string().trim().optional(),
});
export type BootstrapAdminInput = z.infer<typeof BootstrapAdminInputSchema>;

export const CreateStaffInputSchema = z
  .object({
    name: z.string().trim().min(2, "Nama staf minimal 2 karakter.").max(120),
    username: UsernameSchema,
    nip: OptionalNipSchema.optional(),
    password: z.string().max(128),
    allowedGoogleEmail: OptionalEmailSchema,
    roles: z.array(StaffRoleSchema).min(1, "Pilih minimal satu peran."),
    active: z.boolean(),
    homeroomClassName: z.string().trim().max(40),
  })
  .superRefine((data, ctx) => {
    const hasPassword = data.password.length > 0;
    const hasGoogle = data.allowedGoogleEmail.trim().length > 0;

    if (hasPassword && data.password.length < 8) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: "Kata sandi minimal 8 karakter.",
      });
    }

    if (!hasPassword && !hasGoogle) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: "Isi kata sandi minimal 8 karakter atau email Google yang diizinkan.",
      });
    }
  });
export type CreateStaffInput = z.infer<typeof CreateStaffInputSchema>;

export const UpdateStaffInputSchema = z
  .object({
    name: z.string().trim().min(2, "Nama staf minimal 2 karakter.").max(120).optional(),
    username: UsernameSchema.optional(),
    nip: OptionalNipSchema.optional(),
    password: z.string().max(128).optional(),
    allowedGoogleEmail: OptionalEmailSchema.optional(),
    roles: z.array(StaffRoleSchema).min(1, "Pilih minimal satu peran.").optional(),
    active: z.boolean().optional(),
    homeroomClassName: z.string().trim().max(40).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.password !== undefined && data.password.length > 0 && data.password.length < 8) {
      ctx.addIssue({
        code: "custom",
        path: ["password"],
        message: "Kata sandi baru minimal 8 karakter.",
      });
    }
  });
export type UpdateStaffInput = z.infer<typeof UpdateStaffInputSchema>;
