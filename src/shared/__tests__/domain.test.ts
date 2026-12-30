import { describe, expect, it } from "vitest";
import {
  canCorrectAttendanceByRole,
  canManageAdminByRole,
  canManageStudentsByRole,
  canRestoreBackupByRole,
  canScanByRole,
  canVerifyLeaveByRole,
  canViewAttendanceByRole,
  canViewLeavesByRole,
  canViewReportsByRole,
  evaluateArrivalStatus,
  getRoleCapabilities,
  hasSchoolWideAttendanceCorrectionByRole,
  hasSchoolWideAttendanceViewByRole,
  hasSchoolWideLeaveVerifyByRole,
  hasSchoolWideReportsByRole,
  isEffectiveSchoolDay,
  NisnSchema,
  R2_PREFIXES,
  STAFF_ROLE_LABELS,
  STAFF_ROLES,
  type StaffRole,
} from "../domain.ts";
import {
  ClientEnvSchema,
  isClientGoogleAuthReady,
  parseFirebaseServiceAccount,
  sanitizeEnvString,
  sanitizeFirebaseAuthDomain,
} from "../env.ts";
import {
  AcademicYearSchema,
  CreateStaffInputSchema,
  DateKeySchema,
  IanaTimezoneSchema,
  UsernameSchema,
} from "../schemas.ts";

describe("NisnSchema", () => {
  it("mempertahankan nol di depan untuk NISN 10 digit", () => {
    const parsed = NisnSchema.parse(" 0012345678 ");
    expect(parsed).toBe("0012345678");
  });

  it("menolak NISN yang bukan 10 digit angka", () => {
    expect(NisnSchema.safeParse("123456789").success).toBe(false);
    expect(NisnSchema.safeParse("001234567A").success).toBe(false);
  });
});

describe("Aturan operasional D-23", () => {
  it("menetapkan tepat jam batas sebagai Hadir dan melewati jam batas sebagai Terlambat", () => {
    expect(evaluateArrivalStatus("06:59", "07:00")).toBe("present");
    expect(evaluateArrivalStatus("07:00", "07:00")).toBe("present");
    expect(evaluateArrivalStatus("07:01", "07:00")).toBe("late");
  });

  it("menolak hari libur dan hari di luar jadwal efektif mingguan", () => {
    const effective = ["mon", "tue", "wed", "thu", "fri", "sat"] as const;
    expect(isEffectiveSchoolDay("mon", effective, false)).toBe(true);
    expect(isEffectiveSchoolDay("mon", effective, true)).toBe(false);
    expect(isEffectiveSchoolDay("sun", effective, false)).toBe(false);
  });
});

describe("Skema bersama auth & administrasi", () => {
  it("menormalisasi username dan menolak karakter tidak aman", () => {
    expect(UsernameSchema.parse("  Admin.Spensada  ")).toBe("admin.spensada");
    expect(UsernameSchema.safeParse("ab").success).toBe(false);
    expect(UsernameSchema.safeParse("user/evil").success).toBe(false);
  });

  it("memvalidasi tanggal kalender, tahun ajaran, dan zona waktu IANA", () => {
    expect(DateKeySchema.safeParse("2026-12-20").success).toBe(true);
    expect(DateKeySchema.safeParse("2026-02-31").success).toBe(false);
    expect(AcademicYearSchema.safeParse("2026/2027").success).toBe(true);
    expect(AcademicYearSchema.safeParse("2026/2028").success).toBe(false);
    expect(IanaTimezoneSchema.safeParse("Asia/Jakarta").success).toBe(true);
    expect(IanaTimezoneSchema.safeParse("Mars/Olympus").success).toBe(false);
  });

  it("mewajibkan kata sandi atau email Google saat membuat staf baru", () => {
    expect(
      CreateStaffInputSchema.safeParse({
        name: "Budi Contoh",
        username: "budi.contoh",
        password: "",
        allowedGoogleEmail: "",
        roles: ["duty_teacher"],
        active: true,
        homeroomClassName: "",
      }).success,
    ).toBe(false);

    expect(
      CreateStaffInputSchema.safeParse({
        name: "Budi Contoh",
        username: "budi.contoh",
        password: "",
        allowedGoogleEmail: "budi@contoh.sch.id",
        roles: ["duty_teacher", "homeroom_teacher"],
        active: true,
        homeroomClassName: "7A",
      }).success,
    ).toBe(true);
  });

  it("menyediakan label Bahasa Indonesia untuk seluruh peran staf", () => {
    expect(STAFF_ROLE_LABELS.duty_teacher).toBe("Guru Piket");
    expect(STAFF_ROLE_LABELS.homeroom_teacher).toBe("Wali Kelas");
  });
});

describe("parseFirebaseServiceAccount & sanitasi env", () => {
  it("membersihkan tanda kutip, koma, dan skema URL liar dari nilai env Firebase", () => {
    expect(sanitizeEnvString(' "AIzaContohKey", ')).toBe("AIzaContohKey");
    expect(sanitizeFirebaseAuthDomain('spensadaqr.firebaseapp.com"')).toBe(
      "spensadaqr.firebaseapp.com",
    );
    expect(sanitizeFirebaseAuthDomain("https://spensadaqr.firebaseapp.com/,")).toBe(
      "spensadaqr.firebaseapp.com",
    );

    const parsed = ClientEnvSchema.parse({
      VITE_FIREBASE_API_KEY: ' "AIzaContohKey",',
      VITE_FIREBASE_AUTH_DOMAIN: 'spensadaqr.firebaseapp.com"',
      VITE_FIREBASE_PROJECT_ID: "'spensadaqr'",
      VITE_FIREBASE_APP_ID: '"1:123:web:abc";',
    });

    expect(parsed).toEqual({
      VITE_FIREBASE_API_KEY: "AIzaContohKey",
      VITE_FIREBASE_AUTH_DOMAIN: "spensadaqr.firebaseapp.com",
      VITE_FIREBASE_PROJECT_ID: "spensadaqr",
      VITE_FIREBASE_APP_ID: "1:123:web:abc",
    });
  });

  it("menerima JSON service account yang lengkap termasuk yang terbungkus tanda kutip", () => {
    const raw = JSON.stringify({
      type: "service_account",
      project_id: 'prima-dev-example"',
      client_email: "worker@prima-dev-example.iam.gserviceaccount.com",
      private_key: "-----BEGIN PRIVATE KEY-----\nexample\n-----END PRIVATE KEY-----\n",
    });

    const result = parseFirebaseServiceAccount(`'${raw}'`);
    expect(result.valid).toBe(true);
    expect(result.data?.project_id).toBe("prima-dev-example");
  });

  it("menolak JSON rusak atau field penting yang hilang", () => {
    expect(parseFirebaseServiceAccount("bukan-json").valid).toBe(false);
    expect(parseFirebaseServiceAccount(JSON.stringify({ project_id: "hanya-id" })).valid).toBe(
      false,
    );
  });
});

describe("isClientGoogleAuthReady", () => {
  it("mengembalikan true hanya jika seluruh variabel publik Firebase lengkap", () => {
    expect(isClientGoogleAuthReady({ VITE_FIREBASE_API_KEY: "abc" })).toBe(false);
    expect(
      isClientGoogleAuthReady({
        VITE_FIREBASE_API_KEY: "abc",
        VITE_FIREBASE_AUTH_DOMAIN: "prima.firebaseapp.com",
        VITE_FIREBASE_PROJECT_ID: "prima-dev",
        VITE_FIREBASE_APP_ID: "1:123:web:abc",
      }),
    ).toBe(true);
  });
});

describe("R2_PREFIXES", () => {
  it("memiliki seluruh prefix penyimpanan yang disepakati", () => {
    expect(Object.values(R2_PREFIXES)).toEqual([
      "school-assets",
      "exports",
      "imports",
      "students",
      "backups",
      "leave-attachments",
    ]);
  });
});

describe("Peran staf & matriks hak akses 7 peran (ADP-P1)", () => {
  it("mencakup seluruh 7 peran staf beserta label Bahasa Indonesia", () => {
    expect(STAFF_ROLES).toEqual([
      "admin",
      "headmaster",
      "vice_headmaster",
      "tu",
      "counselor",
      "duty_teacher",
      "homeroom_teacher",
    ]);
    expect(STAFF_ROLE_LABELS).toEqual({
      admin: "Admin",
      headmaster: "Kepala Sekolah",
      vice_headmaster: "Wakasek",
      tu: "Tata Usaha (TU)",
      counselor: "Guru BK",
      duty_teacher: "Guru Piket",
      homeroom_teacher: "Wali Kelas",
    });
  });

  it("menghasilkan matriks kemampuan yang akurat untuk setiap peran", () => {
    const expectedMatrix: Record<StaffRole, ReturnType<typeof getRoleCapabilities>> = {
      admin: {
        canScan: true,
        canViewAttendance: true,
        hasSchoolWideAttendanceView: true,
        canCorrectAttendance: true,
        hasSchoolWideAttendanceCorrection: true,
        canVerifyLeave: true,
        hasSchoolWideLeaveVerify: true,
        canViewLeaves: true,
        canViewReports: true,
        hasSchoolWideReports: true,
        canManageStudents: true,
        canManageAdmin: true,
        canRestoreBackup: true,
        canOverrideTodaySchedule: true,
        canManageWaHolds: true,
      },
      headmaster: {
        canScan: false,
        canViewAttendance: true,
        hasSchoolWideAttendanceView: true,
        canCorrectAttendance: false,
        hasSchoolWideAttendanceCorrection: false,
        canVerifyLeave: false,
        hasSchoolWideLeaveVerify: false,
        canViewLeaves: true,
        canViewReports: true,
        hasSchoolWideReports: true,
        canManageStudents: false,
        canManageAdmin: false,
        canRestoreBackup: false,
        canOverrideTodaySchedule: false,
        canManageWaHolds: false,
      },
      vice_headmaster: {
        canScan: false,
        canViewAttendance: true,
        hasSchoolWideAttendanceView: true,
        canCorrectAttendance: false,
        hasSchoolWideAttendanceCorrection: false,
        canVerifyLeave: false,
        hasSchoolWideLeaveVerify: false,
        canViewLeaves: true,
        canViewReports: true,
        hasSchoolWideReports: true,
        canManageStudents: false,
        canManageAdmin: false,
        canRestoreBackup: false,
        canOverrideTodaySchedule: false,
        canManageWaHolds: false,
      },
      tu: {
        canScan: false,
        canViewAttendance: true,
        hasSchoolWideAttendanceView: true,
        canCorrectAttendance: false,
        hasSchoolWideAttendanceCorrection: false,
        canVerifyLeave: false,
        hasSchoolWideLeaveVerify: false,
        canViewLeaves: false,
        canViewReports: true,
        hasSchoolWideReports: true,
        canManageStudents: true,
        canManageAdmin: false,
        canRestoreBackup: false,
        canOverrideTodaySchedule: false,
        canManageWaHolds: false,
      },
      counselor: {
        canScan: false,
        canViewAttendance: true,
        hasSchoolWideAttendanceView: true,
        canCorrectAttendance: true,
        hasSchoolWideAttendanceCorrection: true,
        canVerifyLeave: true,
        hasSchoolWideLeaveVerify: true,
        canViewLeaves: true,
        canViewReports: true,
        hasSchoolWideReports: true,
        canManageStudents: false,
        canManageAdmin: false,
        canRestoreBackup: false,
        canOverrideTodaySchedule: false,
        canManageWaHolds: false,
      },
      duty_teacher: {
        canScan: true,
        canViewAttendance: false,
        hasSchoolWideAttendanceView: false,
        canCorrectAttendance: false,
        hasSchoolWideAttendanceCorrection: false,
        canVerifyLeave: false,
        hasSchoolWideLeaveVerify: false,
        canViewLeaves: false,
        canViewReports: false,
        hasSchoolWideReports: false,
        canManageStudents: false,
        canManageAdmin: false,
        canRestoreBackup: false,
        canOverrideTodaySchedule: true,
        canManageWaHolds: true,
      },
      homeroom_teacher: {
        canScan: false,
        canViewAttendance: true,
        hasSchoolWideAttendanceView: false,
        canCorrectAttendance: true,
        hasSchoolWideAttendanceCorrection: false,
        canVerifyLeave: true,
        hasSchoolWideLeaveVerify: false,
        canViewLeaves: true,
        canViewReports: true,
        hasSchoolWideReports: false,
        canManageStudents: false,
        canManageAdmin: false,
        canRestoreBackup: false,
        canOverrideTodaySchedule: false,
        canManageWaHolds: false,
      },
    };

    for (const role of STAFF_ROLES) {
      const roles: StaffRole[] = [role];
      const expected = expectedMatrix[role];
      expect(getRoleCapabilities(roles)).toEqual(expected);
      expect(canScanByRole(roles)).toBe(expected.canScan);
      expect(canViewAttendanceByRole(roles)).toBe(expected.canViewAttendance);
      expect(hasSchoolWideAttendanceViewByRole(roles)).toBe(expected.hasSchoolWideAttendanceView);
      expect(canCorrectAttendanceByRole(roles)).toBe(expected.canCorrectAttendance);
      expect(hasSchoolWideAttendanceCorrectionByRole(roles)).toBe(
        expected.hasSchoolWideAttendanceCorrection,
      );
      expect(canVerifyLeaveByRole(roles)).toBe(expected.canVerifyLeave);
      expect(hasSchoolWideLeaveVerifyByRole(roles)).toBe(expected.hasSchoolWideLeaveVerify);
      expect(canViewLeavesByRole(roles)).toBe(expected.canViewLeaves);
      expect(canViewReportsByRole(roles)).toBe(expected.canViewReports);
      expect(hasSchoolWideReportsByRole(roles)).toBe(expected.hasSchoolWideReports);
      expect(canManageStudentsByRole(roles)).toBe(expected.canManageStudents);
      expect(canManageAdminByRole(roles)).toBe(expected.canManageAdmin);
      expect(canRestoreBackupByRole(roles)).toBe(expected.canRestoreBackup);
    }

    // Wakasek persis sama dengan Kepala Sekolah
    expect(getRoleCapabilities(["vice_headmaster"])).toEqual(getRoleCapabilities(["headmaster"]));

    // Kombinasi peran menggabungkan hak akses
    const combined = getRoleCapabilities(["duty_teacher", "homeroom_teacher"]);
    expect(combined.canScan).toBe(true);
    expect(combined.canViewAttendance).toBe(true);
    expect(combined.canViewLeaves).toBe(true);
    expect(combined.canCorrectAttendance).toBe(true);
    expect(combined.hasSchoolWideAttendanceCorrection).toBe(false);
    expect(combined.canManageStudents).toBe(false);
  });
});
