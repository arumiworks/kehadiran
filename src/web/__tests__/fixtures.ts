import type {
  AttendanceEntryRecord,
  AttendanceListResponse,
  AttendanceTodayContext,
} from "@shared/attendance";
import type { DashboardResponse } from "@shared/dashboard";
import {
  BACKUP_RETENTION_DAYS,
  type BackupListResponse,
  type BackupRestorePreview,
  type StaffRole,
} from "@shared/domain";
import type { LeaveListResponse, LeaveOptionsResponse, LeaveRequestRecord } from "@shared/leaves";
import type { ActivityLogListResponse, AttachmentAccessLogListResponse } from "@shared/logs";
import type {
  AnnouncementRecord,
  PublicOverview,
  PublicSchedulesResponse,
  StaffClassSchedulesResponse,
  SubjectRecord,
} from "@shared/public-info";
import type {
  AttendanceReportResponse,
  SemesterRecapResponse,
  StudentHistoryResponse,
} from "@shared/reports";
import type { AttendanceRosterResponse } from "@shared/scan-offline";
import {
  DEFAULT_WEEKLY_SCHEDULE_DAYS,
  type EffectiveArrivalSchedule,
  type SpecialScheduleRecord,
  type WeeklyScheduleVersion,
} from "@shared/schedule";
import {
  DEFAULT_PRIVACY_NOTICE_TEXT,
  DEFAULT_SCHOOL_SETTINGS,
  type HolidayEntry,
  type SchoolYearRecord,
  type StaffProfile,
} from "@shared/schemas";
import type { ClassSummary, StudentListResponse, StudentRecord } from "@shared/students";
import {
  DEFAULT_WA_TEMPLATES,
  WA_EVENT_TYPES,
  type WaHoldTodayResponse,
  type WaOutboxListResponse,
  type WaSettings,
  type WaTemplateRecord,
} from "@shared/whatsapp";
import type { MePayload } from "@/lib/auth";

/** Every name, NISN, and number here is invented. */
const STAMP = "2026-07-15T06:45:00+07:00";
const ACADEMIC_YEAR = "2026/2027";
const TODAY = "2026-07-15";

export function staff(
  roles: StaffRole[],
  name = "Rina Kusuma, S.Pd.",
  nip: string | null = null,
): StaffProfile {
  return {
    uid: `staff-${roles.join("-")}`,
    name,
    username: "rina.kusuma",
    nip,
    allowedGoogleEmail: null,
    hasPassword: true,
    roles,
    active: true,
    homeroomClassName: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
}

function student(index: number, name: string): StudentRecord {
  return {
    id: `student-${index}`,
    nisn: `009123456${index}`,
    nis: null,
    name,
    nameLower: name.toLowerCase(),
    gender: index % 2 === 0 ? "L" : "P",
    birthDate: "2013-04-12",
    classId: "2026-2027_7a",
    className: "7A",
    academicYear: ACADEMIC_YEAR,
    active: true,
    address: `Desa Cendono RT 0${index} RW 01, Dawe, Kudus`,
    parentName: index === 1 ? "Siti Aminah" : "Slamet Widodo",
    parentWhatsapp: `628123456789${index}`,
    activePeriods: [{ startDate: "2026-07-13", endDate: null }],
    lastAttendanceDate: TODAY,
    photoUpdatedAt: null,
    createdAt: STAMP,
    updatedAt: STAMP,
    createdBy: "staff-admin",
    updatedBy: "staff-admin",
  };
}

const students = [student(1, "Aisyah Putri Ramadhani"), student(2, "Bima Adi Nugraha")];

const classes: ClassSummary[] = [
  {
    id: "2026-2027_7a",
    name: "7A",
    academicYear: ACADEMIC_YEAR,
    createdAt: STAMP,
    updatedAt: STAMP,
    studentCount: 2,
    activeStudentCount: 2,
  },
  {
    id: "2026-2027_7b",
    name: "7B",
    academicYear: ACADEMIC_YEAR,
    createdAt: STAMP,
    updatedAt: STAMP,
    studentCount: 0,
    activeStudentCount: 0,
  },
];

const entry: AttendanceEntryRecord = {
  id: `${TODAY}_student-1`,
  dateKey: TODAY,
  studentId: "student-1",
  nisn: "0091234561",
  studentName: "Aisyah Putri Ramadhani",
  classId: "2026-2027_7a",
  className: "7A",
  academicYear: ACADEMIC_YEAR,
  status: "late",
  arrivalTime: "07:12",
  lateThresholdTime: "07:00",
  source: "qr_scan",
  reason: null,
  recordedAt: STAMP,
  recordedBy: "staff-duty_teacher",
  recordedByName: "Rina Kusuma, S.Pd.",
  updatedAt: STAMP,
  updatedBy: "staff-duty_teacher",
};

const today: AttendanceTodayContext = {
  dateKey: TODAY,
  weekday: "wed",
  serverTimeHHmm: "07:20",
  timezone: "Asia/Jakarta",
  academicYear: ACADEMIC_YEAR,
  schoolName: DEFAULT_SCHOOL_SETTINGS.schoolName,
  lateThresholdTime: "07:00",
  openScanTime: "06:00",
  arrivalStartTime: "07:00",
  lateToleranceMinutes: 0,
  lateCutoff: "07:00",
  closeScanTime: "08:00",
  scheduleSource: "weekly",
  scheduleName: "Pola normal",
  hasTodayOverride: false,
  scopedHolidays: [],
  isSchoolDay: true,
  closedReasonType: null,
  closedReasonMessage: null,
  holidayName: null,
  counts: { present: 0, late: 1, totalArrivals: 1 },
  recentEntries: [entry],
};

const visibleClasses = classes.map((item) => ({ classId: item.id, className: item.name }));

const roster: AttendanceRosterResponse = {
  dateKey: TODAY,
  weekday: "wed",
  serverNowIso: STAMP,
  serverTimeHHmm: "07:20",
  timezone: "Asia/Jakarta",
  academicYear: ACADEMIC_YEAR,
  schoolName: DEFAULT_SCHOOL_SETTINGS.schoolName,
  lateThresholdTime: "07:00",
  openScanTime: "06:00",
  arrivalStartTime: "07:00",
  lateToleranceMinutes: 0,
  lateCutoff: "07:00",
  closeScanTime: "08:00",
  scheduleSource: "weekly",
  scheduleName: "Pola normal",
  hasTodayOverride: false,
  scopedHolidays: [],
  isSchoolDay: true,
  closedReasonType: null,
  closedReasonMessage: null,
  holidayName: null,
  students: students.map((item) => ({
    id: item.id,
    nisn: item.nisn,
    name: item.name,
    classId: item.classId,
    className: item.className,
    grade: 7,
    recordedStatus: item.id === "student-1" ? "late" : null,
    recordedArrivalTime: item.id === "student-1" ? "07:12" : null,
    recordedSource: item.id === "student-1" ? "qr_scan" : null,
  })),
};

const dashboard: DashboardResponse = {
  scope: "school",
  todayDateKey: TODAY,
  todayWeekday: "wed",
  academicYear: ACADEMIC_YEAR,
  lateThresholdTime: "07:00",
  isSchoolDay: true,
  closedReasonType: null,
  holidayName: null,
  selectedClassId: null,
  visibleClasses,
  today: {
    activeStudents: 2,
    present: 0,
    late: 1,
    excused: 0,
    sick: 0,
    absent: 0,
    unrecorded: 1,
    arrivedCount: 1,
    arrivedPercent: 50,
  },
  classesToday: [
    {
      classId: "2026-2027_7a",
      className: "7A",
      activeStudents: 2,
      present: 0,
      late: 1,
      excused: 0,
      sick: 0,
      absent: 0,
      unrecorded: 1,
    },
  ],
  trend30Days: [
    {
      dateKey: TODAY,
      label: "15 Jul",
      arrivedCount: 1,
      activeStudents: 2,
      arrivedPercent: 50,
      present: 0,
      late: 1,
      excused: 0,
      sick: 0,
      absent: 0,
      unrecorded: 1,
    },
  ],
  arrivalHistogram: [
    {
      startHHmm: "07:10",
      endHHmm: "07:20",
      label: "07.10",
      count: 1,
      isLateBucket: true,
    },
  ],
  hasAnyRecords: true,
};

const attendanceList: AttendanceListResponse = {
  dateKey: TODAY,
  academicYear: ACADEMIC_YEAR,
  rows: [
    { ...entry, kind: "recorded", canCorrect: true },
    {
      kind: "unrecorded",
      id: `${TODAY}_student-2`,
      dateKey: TODAY,
      studentId: "student-2",
      nisn: "0091234562",
      studentName: "Bima Adi Nugraha",
      classId: "2026-2027_7a",
      className: "7A",
      academicYear: ACADEMIC_YEAR,
      status: null,
      arrivalTime: null,
      canCorrect: false,
      canRecordAbsence: true,
    },
  ],
  nextCursor: null,
  filteredCount: 2,
  recordedCount: 1,
  unrecordedCount: 1,
  visibleClasses,
  canCorrectAny: true,
};

const reportCounts = {
  present: 0,
  late: 1,
  excused: 0,
  sick: 0,
  dispensasi: 0,
  absent: 0,
  unrecorded: 1,
  belumHadir: 1,
  effectiveSchoolStudents: 1,
  absences: 0,
  attendancePercent: 100,
  recordedCount: 1,
  totalArrivals: 1,
};

const report: AttendanceReportResponse = {
  fromDate: TODAY,
  toDate: TODAY,
  academicYear: ACADEMIC_YEAR,
  rows: [{ dateKey: TODAY, classId: "2026-2027_7a", className: "7A", ...reportCounts }],
  nextCursor: null,
  filteredCount: 1,
  totals: reportCounts,
  visibleClasses,
  isFinal: true,
  todayNotFinalNotice: null,
  schoolCity: "Kudus",
  homeroomSigner: { name: "Rina Kusuma, S.Pd.", nip: "198705142010012003" },
  scopedClosedReason: null,
};

const backupCounts = {
  staff: 3,
  students: 2,
  classes: 2,
  classAssignments: 1,
  holidays: 1,
  attendanceEntries: 1,
  attendanceChanges: 0,
  photos: 0,
};

const backup: BackupRestorePreview["backup"] = {
  id: "bulanan-2026-06",
  createdAt: "2026-06-30T15:00:00.000Z",
  schoolDate: "2026-06-30",
  trigger: "scheduled",
  actorUid: null,
  actorName: null,
  academicYear: ACADEMIC_YEAR,
  schoolName: DEFAULT_SCHOOL_SETTINGS.schoolName,
  counts: backupCounts,
  files: [{ name: "students.csv", contentType: "text/csv; charset=utf-8", bytes: 120 }],
};

const holidays: HolidayEntry[] = [
  {
    date: "2026-08-17",
    name: "Hari Kemerdekaan",
    type: "holiday",
    kind: "national",
    source: "kalender",
    groupId: null,
    updatedAt: STAMP,
    updatedBy: "staff-admin",
  },
];

const schoolYears: SchoolYearRecord[] = [
  {
    id: "2026-2027",
    name: ACADEMIC_YEAR,
    startDate: "2026-07-13",
    endDate: "2027-06-19",
    oddSemesterStart: "2026-07-13",
    oddSemesterEnd: "2026-12-19",
    evenSemesterStart: "2027-01-04",
    evenSemesterEnd: "2027-06-19",
    isActive: true,
    createdAt: STAMP,
    updatedAt: STAMP,
  },
];

const weeklySchedules: WeeklyScheduleVersion[] = [
  {
    id: "weekly-2026-07-13",
    effectiveFrom: "2026-07-13",
    days: DEFAULT_WEEKLY_SCHEDULE_DAYS,
    note: "Pola normal tahun ajaran baru",
    createdBy: "staff-admin",
    createdAt: STAMP,
  },
];

const specialSchedules: SpecialScheduleRecord[] = [
  {
    id: "special-ramadan-2027",
    name: "Jam masuk Ramadan",
    startDate: "2027-02-08",
    endDate: "2027-03-09",
    openScanTime: "06:30",
    arrivalStartTime: "07:30",
    lateToleranceMinutes: 0,
    closeScanTime: "08:30",
    opensNonSchoolDays: false,
    createdBy: "staff-admin",
    updatedAt: STAMP,
  },
];

const effectiveSchedule: EffectiveArrivalSchedule = {
  dateKey: TODAY,
  weekday: "wed",
  isSchoolDay: true,
  isForcedOpen: false,
  closedReasonType: null,
  closedReasonMessage: null,
  holidayName: null,
  holidayKind: null,
  scopedHolidays: [],
  scheduleSource: "weekly",
  scheduleName: "Pola normal tahun ajaran baru",
  hasTodayOverride: false,
  todayOverride: null,
  openScanTime: "06:00",
  arrivalStartTime: "07:00",
  lateToleranceMinutes: 0,
  lateCutoff: "07:00",
  closeScanTime: "08:00",
};

const leaveRecord: LeaveRequestRecord = {
  id: "leave-1",
  studentId: "student-1",
  nisn: "0091234561",
  studentName: "Aisyah Putri Ramadhani",
  classId: "2026-2027_7a",
  className: "7A",
  academicYear: ACADEMIC_YEAR,
  type: "sakit",
  startDate: TODAY,
  endDate: TODAY,
  description: "Demam ringan dan istirahat di rumah.",
  status: "pending",
  groupId: null,
  attachments: [],
  createdBy: "staff-admin",
  createdByName: "Rina Kusuma, S.Pd.",
  createdAt: STAMP,
  verifiedBy: null,
  verifiedByName: null,
  verifiedAt: null,
  decisionNote: null,
  updatedAt: STAMP,
  history: [
    {
      id: "hist-1",
      action: "created",
      actorUid: "staff-admin",
      actorName: "Rina Kusuma, S.Pd.",
      note: "Demam ringan dan istirahat di rumah.",
      at: STAMP,
    },
  ],
};

const leaveList: LeaveListResponse = {
  leaves: [leaveRecord],
  nextCursor: null,
  totalCount: 1,
  pendingCount: 1,
  visibleClasses,
  canManage: true,
};

const leaveOptions: LeaveOptionsResponse = {
  todayDateKey: TODAY,
  academicYear: ACADEMIC_YEAR,
  visibleClasses: classes.map((cls) => ({
    classId: cls.id,
    className: cls.name,
    grade: 7,
  })),
  students: students.map((item) => ({
    id: item.id,
    nisn: item.nisn,
    name: item.name,
    classId: item.classId,
    className: item.className,
    grade: 7,
  })),
  canManage: true,
  canBulkAllClasses: true,
  schoolYearBounds: {
    startDate: "2026-07-13",
    endDate: "2027-06-30",
    name: ACADEMIC_YEAR,
  },
};

const semesterRecap: SemesterRecapResponse = {
  schoolYears: [
    {
      id: "2026-2027",
      name: ACADEMIC_YEAR,
      isActive: true,
      oddSemesterStart: "2026-07-13",
      oddSemesterEnd: "2026-12-19",
      evenSemesterStart: "2027-01-04",
      evenSemesterEnd: "2027-06-19",
    },
  ],
  selectedSchoolYearId: "2026-2027",
  academicYear: ACADEMIC_YEAR,
  semester: "odd",
  semesterLabel: "Ganjil",
  fromDate: "2026-07-13",
  toDate: TODAY,
  semesterEndDate: "2026-12-19",
  isOngoing: true,
  ongoingNotice: "Semester belum selesai (s.d. 15 Juli 2026)",
  isFinal: true,
  todayNotFinalNotice: null,
  selectedClassId: "2026-2027_7a",
  selectedClassName: "7A",
  visibleClasses,
  homeroomSigner: { name: "Rina Kusuma, S.Pd.", nip: "198705142010012003" },
  schoolCity: "Kudus",
  rows: [
    {
      studentId: "student-1",
      nisn: "0091234561",
      nis: "26001",
      studentName: "Aisyah Putri Ramadhani",
      sick: 1,
      excused: 0,
      absent: 0,
      dispensasi: 1,
      present: 1,
      late: 0,
      belumHadir: 0,
      effectiveSchoolDays: 3,
      absences: 1,
      attendancePercent: 67,
      previousClassNames: ["7B"],
      note: "Pindah dari 7B",
    },
  ],
  totals: {
    sick: 1,
    excused: 0,
    absent: 0,
    dispensasi: 1,
    present: 1,
    late: 0,
    belumHadir: 0,
    effectiveSchoolDays: 3,
    absences: 1,
    attendancePercent: 67,
  },
  closedDaysCount: 0,
};

const studentHistory: StudentHistoryResponse = {
  student: {
    id: "student-1",
    nisn: "0091234561",
    nis: "26001",
    name: "Aisyah Putri Ramadhani",
    classId: "2026-2027_7a",
    className: "7A",
    active: true,
  },
  fromDate: "2026-07-13",
  toDate: TODAY,
  isFinal: true,
  todayNotFinalNotice: null,
  homeroomSigner: { name: "Rina Kusuma, S.Pd.", nip: "198705142010012003" },
  schoolCity: "Kudus",
  totals: {
    effectiveSchoolDays: 2,
    present: 1,
    late: 0,
    excused: 0,
    sick: 0,
    dispensasi: 1,
    absent: 0,
    belumHadir: 0,
    absences: 0,
    attendancePercent: 100,
  },
  rows: [
    {
      dateKey: TODAY,
      weekday: "wed",
      classId: "2026-2027_7a",
      className: "7A",
      status: "present",
      arrivalTime: "06:40",
      source: "qr_scan",
      leaveSummary: "Dispensasi: Lomba Sains",
      correctionSummary: null,
      reason: null,
      hasLeaveScanConflict: true,
    },
    {
      dateKey: "2026-07-14",
      weekday: "tue",
      classId: "2026-2027_7a",
      className: "7A",
      status: "dispensasi",
      arrivalTime: null,
      source: "leave",
      leaveSummary: "Dispensasi: Upacara Kecamatan",
      correctionSummary: null,
      reason: "Upacara Kecamatan",
      hasLeaveScanConflict: false,
    },
  ],
  closedDays: [],
};

const activityLogs: ActivityLogListResponse = {
  items: [
    {
      id: "log-1",
      action: "export_report",
      actionLabel: "Ekspor laporan",
      actorUid: "staff-admin",
      actorName: "Rina Kusuma, S.Pd.",
      targetType: "export",
      targetId: "exp-1",
      classId: "2026-2027_7a",
      metadata: {
        kind: "semester_recap_xlsx",
        filename: "rekap-rapor-2026-2027-ganjil-7a.xlsx",
        rowCount: 30,
      },
      createdAt: STAMP,
    },
  ],
  nextCursor: null,
  totalCount: 1,
  availableActions: ["export_report"],
  availableActors: [{ uid: "staff-admin", name: "Rina Kusuma, S.Pd." }],
};

const attachmentLogs: AttachmentAccessLogListResponse = {
  items: [
    {
      id: "att-log-1",
      attachmentId: "att-1",
      leaveId: "leave-1",
      groupId: null,
      studentId: "student-1",
      studentName: "Aisyah Putri Ramadhani",
      actorUid: "staff-admin",
      actorName: "Rina Kusuma, S.Pd.",
      ipAddress: "203.0.113.10",
      isDownload: false,
      createdAt: STAMP,
    },
  ],
  nextCursor: null,
  totalCount: 1,
  availableActors: [{ uid: "staff-admin", name: "Rina Kusuma, S.Pd." }],
};

const announcementsFixture: AnnouncementRecord[] = [
  {
    id: "ann-1",
    title: "Upacara bendera Senin pagi",
    body: "Seluruh siswa hadir paling lambat pukul 06.45.\n\nGunakan seragam lengkap dan topi sekolah.",
    isPublished: true,
    publishStartAt: "2026-07-01",
    publishEndAt: "2026-07-31",
    createdBy: "staff-admin",
    createdByName: "Rina Kusuma, S.Pd.",
    createdAt: STAMP,
    updatedAt: STAMP,
  },
];

const subjectsFixture: SubjectRecord[] = [
  {
    id: "sub-mtk",
    code: "MTK",
    name: "Matematika",
    active: true,
    createdAt: STAMP,
    updatedAt: STAMP,
  },
  {
    id: "sub-bin",
    code: "BIN",
    name: "Bahasa Indonesia",
    active: true,
    createdAt: STAMP,
    updatedAt: STAMP,
  },
];

const staffClassSchedulesFixture: StaffClassSchedulesResponse = {
  academicYear: ACADEMIC_YEAR,
  classes: [
    { classId: "2026-2027_7a", className: "7A", grade: 7 },
    { classId: "2026-2027_7b", className: "7B", grade: 7 },
  ],
  selectedClassId: "2026-2027_7a",
  schedule: {
    classId: "2026-2027_7a",
    className: "7A",
    grade: 7,
    schoolYear: ACADEMIC_YEAR,
    slots: [
      {
        dayOfWeek: 1,
        period: 1,
        startTime: "07:00",
        endTime: "07:40",
        subjectId: "sub-mtk",
        subjectCode: "MTK",
        subjectName: "Matematika",
        teacherName: "Ibu Sari",
      },
      {
        dayOfWeek: 1,
        period: 2,
        startTime: "07:40",
        endTime: "08:20",
        subjectId: "sub-bin",
        subjectCode: "BIN",
        subjectName: "Bahasa Indonesia",
        teacherName: "Pak Dodi",
      },
    ],
    updatedBy: "staff-admin",
    updatedAt: STAMP,
  },
  schedules: [
    {
      classId: "2026-2027_7a",
      className: "7A",
      grade: 7,
      schoolYear: ACADEMIC_YEAR,
      slots: [
        {
          dayOfWeek: 1,
          period: 1,
          startTime: "07:00",
          endTime: "07:40",
          subjectId: "sub-mtk",
          subjectCode: "MTK",
          subjectName: "Matematika",
          teacherName: "Ibu Sari",
        },
      ],
      updatedBy: "staff-admin",
      updatedAt: STAMP,
    },
    {
      classId: "2026-2027_7b",
      className: "7B",
      grade: 7,
      schoolYear: ACADEMIC_YEAR,
      slots: [],
      updatedBy: "staff-admin",
      updatedAt: STAMP,
    },
  ],
};

const publicSchedulesFixture: PublicSchedulesResponse = {
  schoolName: DEFAULT_SCHOOL_SETTINGS.schoolName,
  academicYear: ACADEMIC_YEAR,
  selectedClassId: "2026-2027_7a",
  classes: [
    { classId: "2026-2027_7a", className: "7A", grade: 7 },
    { classId: "2026-2027_7b", className: "7B", grade: 7 },
  ],
  schedule: {
    classId: "2026-2027_7a",
    className: "7A",
    grade: 7,
    schoolYear: ACADEMIC_YEAR,
    slots: [
      {
        dayOfWeek: 1,
        period: 1,
        startTime: "07:00",
        endTime: "07:40",
        subjectCode: "MTK",
        subjectName: "Matematika",
        teacherName: "Ibu Sari",
      },
    ],
    updatedAt: STAMP,
  },
  schedules: [
    {
      classId: "2026-2027_7a",
      className: "7A",
      grade: 7,
      schoolYear: ACADEMIC_YEAR,
      slots: [
        {
          dayOfWeek: 1,
          period: 1,
          startTime: "07:00",
          endTime: "07:40",
          subjectCode: "MTK",
          subjectName: "Matematika",
          teacherName: "Ibu Sari",
        },
      ],
      updatedAt: STAMP,
    },
  ],
};

const publicOverviewFixture: PublicOverview = {
  school: {
    schoolName: DEFAULT_SCHOOL_SETTINGS.schoolName,
    schoolAddress: "Jl. Raya Dawe No. 10",
    schoolCity: "Kudus",
    academicYear: ACADEMIC_YEAR,
    timezone: "Asia/Jakarta",
    logoSquareUrl: "/brand/logo-smp-1-dawe-square.png",
    logoLandscapeUrl: "/brand/logo-prima-landscape.png",
    privacyNoticeText: DEFAULT_PRIVACY_NOTICE_TEXT,
  },
  publicRecapEnabled: true,
  announcements: [
    {
      id: "ann-1",
      title: "Upacara bendera Senin pagi",
      body: "Seluruh siswa hadir paling lambat pukul 06.45.\n\nGunakan seragam lengkap dan topi sekolah.",
      publishStartAt: "2026-07-01",
      publishEndAt: "2026-07-31",
      updatedAt: STAMP,
    },
  ],
  todayAttendance: {
    dateKey: TODAY,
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
      activeStudents: 30,
      hadir: 24,
      terlambat: 2,
      izin: 1,
      sakit: 1,
      dispensasi: 1,
      alfa: 0,
      belumHadir: 1,
      effectiveSchoolStudents: 29,
      attendancePercent: 93,
    },
    classes: [
      {
        classId: "2026-2027_7a",
        className: "7A",
        grade: 7,
        activeStudents: 30,
        hadir: 24,
        terlambat: 2,
        izin: 1,
        sakit: 1,
        dispensasi: 1,
        alfa: 0,
        belumHadir: 1,
        effectiveSchoolStudents: 29,
        attendancePercent: 93,
        isClosed: false,
        closedReason: null,
      },
      {
        classId: "2026-2027_7b",
        className: "7B",
        grade: 7,
        activeStudents: 0,
        hadir: 0,
        terlambat: 0,
        izin: 0,
        sakit: 0,
        dispensasi: 0,
        alfa: 0,
        belumHadir: 0,
        effectiveSchoolStudents: 0,
        attendancePercent: null,
        isClosed: true,
        closedReason: "Kunjungan belajar 7B",
      },
    ],
    generatedAt: STAMP,
  },
};

export const API_RESPONSES: Record<string, unknown> = {
  "/api/public/overview": publicOverviewFixture,
  "/api/public/schedules": publicSchedulesFixture,
  "/api/schedules/classes": staffClassSchedulesFixture,
  "/api/admin/announcements": { announcements: announcementsFixture },
  "/api/admin/subjects": { subjects: subjectsFixture },
  "/api/auth/setup-status": {
    configured: true,
    needsBootstrap: false,
    passwordAuthReady: true,
    privacyNoticeText: DEFAULT_PRIVACY_NOTICE_TEXT,
    backendError: null,
  },
  "/api/dashboard": dashboard,
  "/api/attendance/today": today,
  "/api/attendance/roster": roster,
  "/api/attendance/flagged-scans": { items: [] },
  "/api/attendance": attendanceList,
  "/api/leaves": leaveList,
  "/api/leaves/options": leaveOptions,
  "/api/reports/attendance": report,
  "/api/reports/semester-recap": semesterRecap,
  "/api/reports/student-history/student-1": studentHistory,
  "/api/admin/logs/activity": activityLogs,
  "/api/admin/logs/attachments": attachmentLogs,
  "/api/classes": { classes, academicYear: ACADEMIC_YEAR },
  "/api/students": {
    students,
    nextCursor: null,
    totalCount: 2,
    filteredCount: 2,
    academicYear: ACADEMIC_YEAR,
  } satisfies StudentListResponse,
  "/api/admin/settings": { settings: DEFAULT_SCHOOL_SETTINGS },
  "/api/admin/school-years": { schoolYears },
  "/api/admin/holidays": { holidays },
  "/api/admin/schedules/weekly": { weeklySchedules },
  "/api/admin/schedules/special": { specialSchedules },
  "/api/schedule/effective": { schedule: effectiveSchedule, todayDateKey: TODAY },
  "/api/schedule/today-override": {
    dateKey: TODAY,
    override: null,
    effectiveSchedule,
  },
  "/api/admin/staff": {
    staff: [
      staff(["admin"], "Rina Kusuma, S.Pd.", "198705142010012003"),
      staff(["duty_teacher"], "Budi Santoso"),
      staff(["counselor"], "Diah Wulandari, S.Pd."),
      staff(["vice_headmaster"], "Hendra Pratama, M.Pd."),
    ],
  },
  "/api/admin/backups": {
    backups: [backup],
    latest: backup,
    retentionDays: BACKUP_RETENTION_DAYS,
  } satisfies BackupListResponse,
  "/api/admin/backups/bulanan-2026-06/restore-preview": {
    backup,
    schoolName: DEFAULT_SCHOOL_SETTINGS.schoolName,
    confirmationLabel: "Ketik nama sekolah saat ini",
    currentCounts: backupCounts,
    backupCounts,
    warning: "Data sekolah sekarang diganti dengan isi cadangan.",
  } satisfies BackupRestorePreview,
  "/api/wa/holds/today": {
    dateKey: TODAY,
    hold: null,
    waArrivalFloorPercent: 50,
  } satisfies WaHoldTodayResponse,
  "/api/admin/wa/settings": {
    settings: {
      waEnabled: false,
      waDelayMinutes: 60,
      waArrivalFloorPercent: 50,
      hasFonnteToken: true,
    } satisfies WaSettings,
  },
  "/api/admin/wa/templates": {
    templates: WA_EVENT_TYPES.map(
      (eventType): WaTemplateRecord => ({
        eventType,
        enabled: DEFAULT_WA_TEMPLATES[eventType].enabled,
        body: DEFAULT_WA_TEMPLATES[eventType].body,
        updatedBy: null,
        updatedByName: null,
        updatedAt: null,
      }),
    ),
  },
  "/api/admin/wa/outbox": {
    items: [],
    nextCursor: null,
    totalCount: 0,
    counts: { pending: 0, sent: 0, failed: 0, cancelled: 0 },
  } satisfies WaOutboxListResponse,
};

export function session(roles: StaffRole[]): MePayload {
  return {
    user: staff(roles),
    homeroomAssignments: [],
    school: DEFAULT_SCHOOL_SETTINGS,
    csrfToken: "test-token",
  };
}
