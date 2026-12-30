import { describe, expect, it } from "vitest";
import {
  CreateAnnouncementInputSchema,
  FORBIDDEN_PUBLIC_PII_KEYS,
  isAnnouncementActiveForDate,
  PublicOverviewSchema,
  PublicSchedulesResponseSchema,
  SubjectCodeSchema,
  sortClassScheduleSlots,
  splitAnnouncementParagraphs,
  UpsertClassScheduleInputSchema,
} from "../public-info.ts";

describe("public-info shared schemas and helpers", () => {
  it("validates announcement publish window ordering", () => {
    const valid = CreateAnnouncementInputSchema.safeParse({
      title: "Libur Akhir Semester",
      body: "Kegiatan belajar libur mulai Senin depan.",
      isPublished: true,
      publishStartAt: "2026-12-20",
      publishEndAt: "2026-12-31",
    });
    expect(valid.success).toBe(true);

    const invalid = CreateAnnouncementInputSchema.safeParse({
      title: "Libur Akhir Semester",
      body: "Kegiatan belajar libur mulai Senin depan.",
      isPublished: true,
      publishStartAt: "2026-12-31",
      publishEndAt: "2026-12-20",
    });
    expect(invalid.success).toBe(false);
    expect(invalid.error?.issues[0]?.path).toEqual(["publishEndAt"]);
  });

  it("evaluates announcement active window accurately", () => {
    expect(
      isAnnouncementActiveForDate(
        { isPublished: false, publishStartAt: null, publishEndAt: null },
        "2026-07-15",
      ),
    ).toBe(false);
    expect(
      isAnnouncementActiveForDate(
        { isPublished: true, publishStartAt: "2026-07-16", publishEndAt: null },
        "2026-07-15",
      ),
    ).toBe(false);
    expect(
      isAnnouncementActiveForDate(
        { isPublished: true, publishStartAt: "2026-07-01", publishEndAt: "2026-07-14" },
        "2026-07-15",
      ),
    ).toBe(false);
    expect(
      isAnnouncementActiveForDate(
        { isPublished: true, publishStartAt: "2026-07-15", publishEndAt: "2026-07-15" },
        "2026-07-15",
      ),
    ).toBe(true);
    expect(
      isAnnouncementActiveForDate(
        { isPublished: true, publishStartAt: null, publishEndAt: null },
        "2026-07-15",
      ),
    ).toBe(true);
  });

  it("splits plain-text announcement paragraphs across CRLF and blank lines", () => {
    expect(
      splitAnnouncementParagraphs("Paragraf satu.\r\n\r\nParagraf dua.\n\n\nParagraf tiga."),
    ).toEqual(["Paragraf satu.", "Paragraf dua.", "Paragraf tiga."]);
  });

  it("normalizes subject codes to uppercase", () => {
    expect(SubjectCodeSchema.parse("  mtk-7 ")).toBe("MTK-7");
    expect(SubjectCodeSchema.safeParse("a").success).toBe(false);
    expect(SubjectCodeSchema.safeParse("MTK 7").success).toBe(false);
  });

  it("validates class schedule slots (end > start, unique day+period, non-overlapping times)", () => {
    const valid = UpsertClassScheduleInputSchema.safeParse({
      slots: [
        { dayOfWeek: 1, period: 1, startTime: "07:00", endTime: "07:40", subjectId: "sub-mtk" },
        { dayOfWeek: 1, period: 2, startTime: "07:40", endTime: "08:20", subjectId: "sub-bin" },
        { dayOfWeek: 2, period: 1, startTime: "07:00", endTime: "07:40", subjectId: "sub-ipa" },
      ],
    });
    expect(valid.success).toBe(true);

    const reversed = UpsertClassScheduleInputSchema.safeParse({
      slots: [
        { dayOfWeek: 1, period: 1, startTime: "08:00", endTime: "07:40", subjectId: "sub-mtk" },
      ],
    });
    expect(reversed.success).toBe(false);

    const duplicatePeriod = UpsertClassScheduleInputSchema.safeParse({
      slots: [
        { dayOfWeek: 1, period: 1, startTime: "07:00", endTime: "07:40", subjectId: "sub-mtk" },
        { dayOfWeek: 1, period: 1, startTime: "07:40", endTime: "08:20", subjectId: "sub-bin" },
      ],
    });
    expect(duplicatePeriod.success).toBe(false);

    const overlapping = UpsertClassScheduleInputSchema.safeParse({
      slots: [
        { dayOfWeek: 1, period: 1, startTime: "07:00", endTime: "07:50", subjectId: "sub-mtk" },
        { dayOfWeek: 1, period: 2, startTime: "07:40", endTime: "08:20", subjectId: "sub-bin" },
      ],
    });
    expect(overlapping.success).toBe(false);
  });

  it("sorts class schedule slots by day, period, and start time", () => {
    const sorted = sortClassScheduleSlots([
      { dayOfWeek: 3 as const, period: 1, startTime: "07:00" },
      { dayOfWeek: 1 as const, period: 2, startTime: "07:40" },
      { dayOfWeek: 1 as const, period: 1, startTime: "07:00" },
    ]);
    expect(sorted).toEqual([
      { dayOfWeek: 1, period: 1, startTime: "07:00" },
      { dayOfWeek: 1, period: 2, startTime: "07:40" },
      { dayOfWeek: 3, period: 1, startTime: "07:00" },
    ]);
  });

  it("strips every injected PII key from PublicOverviewSchema and PublicSchedulesResponseSchema", () => {
    const dirtyOverview = {
      school: {
        schoolName: "SMP Negeri 1 Dawe Kudus",
        schoolAddress: "Jl. Contoh No. 1",
        schoolCity: "Kudus",
        academicYear: "2026/2027",
        timezone: "Asia/Jakarta",
        logoSquareUrl: "/brand/logo-smp-1-dawe-square.png",
        logoLandscapeUrl: "/brand/logo-prima-landscape.png",
        privacyNoticeText: "Pemberitahuan privasi sekolah.",
        allowedGoogleEmail: "rahasia@contoh.sch.id",
        nisn: "0091234561",
      },
      publicRecapEnabled: true,
      announcements: [
        {
          id: "ann-1",
          title: "Info Apel",
          body: "Apel dilaksanakan pukul 07.00.",
          publishStartAt: "2026-07-01",
          publishEndAt: null,
          updatedAt: "2026-07-15T00:00:00.000Z",
          createdBy: "staff-admin",
          description: "Keterangan internal izin",
        },
      ],
      todayAttendance: {
        dateKey: "2026-07-15",
        weekday: "wed",
        isSchoolDay: true,
        closedReasonType: null,
        closedReasonMessage: null,
        holidayName: null,
        isFinal: false,
        todayNotFinalNotice: "Data hari ini belum final (pukul 07.20 WIB)",
        openScanTime: "06:00",
        arrivalStartTime: "07:00",
        lateCutoff: "07:00",
        closeScanTime: "08:00",
        totals: {
          activeStudents: 2,
          hadir: 1,
          terlambat: 0,
          izin: 0,
          sakit: 0,
          dispensasi: 0,
          alfa: 0,
          belumHadir: 1,
          effectiveSchoolStudents: 1,
          attendancePercent: 100,
          fullName: "Aisyah Putri Ramadhani",
          parentWhatsapp: "6281234567890",
        },
        classes: [
          {
            classId: "2026-2027_7a",
            className: "7A",
            grade: 7,
            activeStudents: 2,
            hadir: 1,
            terlambat: 0,
            izin: 0,
            sakit: 0,
            dispensasi: 0,
            alfa: 0,
            belumHadir: 1,
            effectiveSchoolStudents: 1,
            attendancePercent: 100,
            isClosed: false,
            closedReason: null,
            studentName: "Bima Adi Nugraha",
            nis: "1001",
            photoUpdatedAt: "2026-07-15T00:00:00.000Z",
          },
        ],
        generatedAt: "2026-07-15T00:20:00.000Z",
      },
    };

    const parsedOverview = PublicOverviewSchema.parse(dirtyOverview);
    const overviewJson = JSON.stringify(parsedOverview);
    for (const key of FORBIDDEN_PUBLIC_PII_KEYS) {
      expect(overviewJson).not.toContain(`"${key}"`);
    }

    const dirtySchedule = {
      schoolName: "SMP Negeri 1 Dawe Kudus",
      academicYear: "2026/2027",
      selectedClassId: "2026-2027_7a",
      classes: [{ classId: "2026-2027_7a", className: "7A", grade: 7, nisn: "0091234561" }],
      schedule: {
        classId: "2026-2027_7a",
        className: "7A",
        grade: 7,
        schoolYear: "2026/2027",
        slots: [
          {
            dayOfWeek: 1,
            period: 1,
            startTime: "07:00",
            endTime: "07:40",
            subjectCode: "MTK",
            subjectName: "Matematika",
            teacherName: "Ibu Rina",
            nip: "198705142010012003",
            allowedGoogleEmail: "rina@contoh.sch.id",
          },
        ],
        updatedAt: "2026-07-15T00:00:00.000Z",
        actorUid: "staff-admin",
      },
      schedules: [],
    };

    const parsedSchedule = PublicSchedulesResponseSchema.parse(dirtySchedule);
    const scheduleJson = JSON.stringify(parsedSchedule);
    for (const key of FORBIDDEN_PUBLIC_PII_KEYS) {
      expect(scheduleJson).not.toContain(`"${key}"`);
    }
  });
});
