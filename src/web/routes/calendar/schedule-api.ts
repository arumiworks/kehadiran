import type {
  HolidayScope,
  KalenderImportPreview,
  KalenderImportSaveResponse,
  SchoolDayEntry,
  SchoolDayKind,
  SchoolDayType,
} from "@shared/calendar";
import type { SchoolGrade } from "@shared/domain";
import type {
  CreateSpecialScheduleInput,
  CreateWeeklyScheduleInput,
  EffectiveArrivalSchedule,
  SpecialScheduleRecord,
  TodayScheduleOverride,
  UpdateSpecialScheduleInput,
  UpsertTodayScheduleOverrideInput,
  WeeklyScheduleVersion,
} from "@shared/schedule";
import type { ClassSummary } from "@shared/students";
import { apiClient, readApiErrorMessage } from "@/lib/api";

export interface SaveSchoolDayPayload {
  startDate: string;
  endDate: string;
  name: string;
  type: SchoolDayType;
  kind: SchoolDayKind;
  scope?: HolidayScope;
  grades?: SchoolGrade[];
  classIds?: string[];
}

export interface SaveSchoolDayResult {
  holiday: SchoolDayEntry;
  holidays: SchoolDayEntry[];
  existingAttendanceCount: number;
  affectedAttendanceDates: string[];
}

export interface TodayScheduleOverrideResponse {
  dateKey: string;
  override: TodayScheduleOverride | null;
  effectiveSchedule: EffectiveArrivalSchedule;
}

export interface SaveTodayScheduleOverrideResponse {
  override: TodayScheduleOverride;
  effectiveSchedule: EffectiveArrivalSchedule;
  recalculatedCount: number;
}

export interface DeleteTodayScheduleOverrideResponse {
  ok: true;
  dateKey: string;
  effectiveSchedule: EffectiveArrivalSchedule;
  recalculatedCount: number;
}

export async function fetchClassesForCalendar(): Promise<ClassSummary[]> {
  const response = await apiClient.api.classes.$get();
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Daftar kelas gagal dimuat. Coba lagi."));
  }
  const data = (await response.json()) as { classes: ClassSummary[] };
  return data.classes;
}

export async function fetchEffectiveSchedule(date?: string): Promise<EffectiveArrivalSchedule> {
  const response = await apiClient.api.schedule.effective.$get({
    query: date ? { date } : {},
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Jadwal masuk gagal dimuat. Coba lagi."));
  }
  const data = (await response.json()) as { schedule: EffectiveArrivalSchedule };
  return data.schedule;
}

export async function fetchTodayScheduleOverride(): Promise<TodayScheduleOverrideResponse> {
  const response = await apiClient.api.schedule["today-override"].$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Jadwal hari ini gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as TodayScheduleOverrideResponse;
}

export async function saveTodayScheduleOverride(
  input: UpsertTodayScheduleOverrideInput,
): Promise<SaveTodayScheduleOverrideResponse> {
  const response = await apiClient.api.schedule["today-override"].$put({
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Perubahan jam hari ini belum tersimpan. Coba lagi."),
    );
  }
  return (await response.json()) as SaveTodayScheduleOverrideResponse;
}

export async function deleteTodayScheduleOverride(): Promise<DeleteTodayScheduleOverrideResponse> {
  const response = await apiClient.api.schedule["today-override"].$delete();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Jadwal hari ini belum kembali ke pola normal. Coba lagi.",
      ),
    );
  }
  return (await response.json()) as DeleteTodayScheduleOverrideResponse;
}

export async function fetchWeeklySchedules(): Promise<WeeklyScheduleVersion[]> {
  const response = await apiClient.api.admin.schedules.weekly.$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Pola jam mingguan gagal dimuat. Coba lagi."),
    );
  }
  const data = (await response.json()) as { weeklySchedules: WeeklyScheduleVersion[] };
  return data.weeklySchedules;
}

export async function createWeeklySchedule(
  input: CreateWeeklyScheduleInput,
): Promise<WeeklyScheduleVersion> {
  const response = await apiClient.api.admin.schedules.weekly.$post({
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Pola jam mingguan belum tersimpan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { weeklySchedule: WeeklyScheduleVersion };
  return data.weeklySchedule;
}

export async function fetchSpecialSchedules(): Promise<SpecialScheduleRecord[]> {
  const response = await apiClient.api.admin.schedules.special.$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar jadwal khusus gagal dimuat. Coba lagi."),
    );
  }
  const data = (await response.json()) as { specialSchedules: SpecialScheduleRecord[] };
  return data.specialSchedules;
}

export async function createSpecialSchedule(
  input: CreateSpecialScheduleInput,
): Promise<SpecialScheduleRecord> {
  const response = await apiClient.api.admin.schedules.special.$post({
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Jadwal khusus belum tersimpan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { specialSchedule: SpecialScheduleRecord };
  return data.specialSchedule;
}

export async function updateSpecialSchedule(
  id: string,
  input: UpdateSpecialScheduleInput,
): Promise<SpecialScheduleRecord> {
  const response = await apiClient.api.admin.schedules.special[":id"].$patch({
    param: { id },
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Perubahan jadwal khusus belum tersimpan. Coba lagi."),
    );
  }
  const data = (await response.json()) as { specialSchedule: SpecialScheduleRecord };
  return data.specialSchedule;
}

export async function deleteSpecialSchedule(id: string): Promise<{ ok: true; id: string }> {
  const response = await apiClient.api.admin.schedules.special[":id"].$delete({
    param: { id },
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Jadwal khusus belum terhapus. Coba lagi."),
    );
  }
  return (await response.json()) as { ok: true; id: string };
}

export async function fetchSchoolDays(): Promise<{ holidays: SchoolDayEntry[] }> {
  const response = await apiClient.api.admin.holidays.$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar hari libur gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as { holidays: SchoolDayEntry[] };
}

export async function saveSchoolDayRequest(
  payload: SaveSchoolDayPayload,
): Promise<SaveSchoolDayResult> {
  const response = await apiClient.api.admin.holidays.$post({
    json: payload,
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Perubahan belum tersimpan. Coba lagi."));
  }
  return (await response.json()) as SaveSchoolDayResult;
}

export async function deleteSchoolDayRequest(
  date: string,
  group: boolean,
  scopedId?: string,
): Promise<{ deletedCount: number }> {
  const query: { group?: string; scopedId?: string } = {};
  if (group) {
    query.group = "true";
  }
  if (scopedId) {
    query.scopedId = scopedId;
  }
  const response = await apiClient.api.admin.holidays[":date"].$delete({
    param: { date },
    query,
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Hari libur belum terhapus. Coba lagi."));
  }
  return (await response.json()) as { deletedCount: number };
}

export async function importHolidaysRequest(payload: {
  academicYear: string;
  preview: boolean;
  includeDates?: string[];
}): Promise<KalenderImportPreview | KalenderImportSaveResponse> {
  const response = await apiClient.api.admin.holidays.import.$post({
    json: payload,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar libur nasional gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as KalenderImportPreview | KalenderImportSaveResponse;
}
