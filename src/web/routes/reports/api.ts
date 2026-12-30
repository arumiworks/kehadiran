import type {
  SemesterRecapQuery,
  SemesterRecapResponse,
  StudentHistoryQuery,
  StudentHistoryResponse,
} from "@shared/reports";
import { apiClient, readApiErrorMessage } from "@/lib/api";

export async function fetchSemesterRecap(
  query: SemesterRecapQuery,
): Promise<SemesterRecapResponse> {
  const response = await apiClient.api.reports["semester-recap"].$get({
    query: {
      ...(query.schoolYearId ? { schoolYearId: query.schoolYearId } : {}),
      ...(query.semester ? { semester: query.semester } : {}),
      ...(query.classId ? { classId: query.classId } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Rekap rapor semester gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as SemesterRecapResponse;
}

export async function fetchStudentHistory(
  studentId: string,
  query: StudentHistoryQuery,
): Promise<StudentHistoryResponse> {
  const response = await apiClient.api.reports["student-history"][":studentId"].$get({
    param: { studentId },
    query: {
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Riwayat kehadiran siswa gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as StudentHistoryResponse;
}
