import type {
  PublicOverview,
  PublicSchedulesResponse,
  StaffClassSchedulesResponse,
} from "@shared/public-info";
import { apiClient, readApiErrorMessage } from "@/lib/api";

export async function fetchPublicOverview(): Promise<PublicOverview> {
  const response = await apiClient.api.public.overview.$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Informasi sekolah belum bisa dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as PublicOverview;
}

export async function fetchPublicSchedules(classId?: string): Promise<PublicSchedulesResponse> {
  const response = await apiClient.api.public.schedules.$get({
    query: classId ? { classId } : {},
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Jadwal kelas belum bisa dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as PublicSchedulesResponse;
}

export async function fetchStaffClassSchedules(
  classId?: string,
): Promise<StaffClassSchedulesResponse> {
  const response = await apiClient.api.schedules.classes.$get({
    query: classId ? { classId } : {},
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Jadwal kelas belum bisa dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as StaffClassSchedulesResponse;
}
