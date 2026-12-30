import {
  type AttendanceAbsenceInput,
  type AttendanceBulkAbsenceInput,
  type AttendanceBulkAbsenceResult,
  AttendanceBulkAbsenceResultSchema,
  type AttendanceCorrectionInput,
  type AttendanceCorrectionResult,
  AttendanceCorrectionResultSchema,
  type AttendanceEntryRecord,
  AttendanceEntryRecordSchema,
  type AttendanceListQuery,
  type AttendanceListResponse,
  AttendanceListResponseSchema,
  type FlaggedScanListResponse,
  FlaggedScanListResponseSchema,
  type FlaggedScanRecord,
  FlaggedScanRecordSchema,
  type ResolveFlaggedScanInput,
} from "@shared/attendance";
import { z } from "zod";
import { readApiErrorMessage, readCsrfToken } from "@/lib/api";

const MutateFactResultSchema = z.object({
  entry: AttendanceEntryRecordSchema.nullable(),
  deleted: z.boolean(),
});
export type MutateFactResult = {
  entry: AttendanceEntryRecord | null;
  deleted: boolean;
};

function buildAttendanceListSearch(query: AttendanceListQuery): string {
  const params = new URLSearchParams();
  if (query.dateKey) {
    params.set("dateKey", query.dateKey);
  }
  if (query.classId) {
    params.set("classId", query.classId);
  }
  if (query.status) {
    params.set("status", query.status);
  }
  if (query.sort) {
    params.set("sort", query.sort);
  }
  if (query.dir) {
    params.set("dir", query.dir);
  }
  if (query.cursor) {
    params.set("cursor", query.cursor);
  }
  if (query.limit) {
    params.set("limit", query.limit);
  }
  const encoded = params.toString();
  return encoded.length > 0 ? `?${encoded}` : "";
}

/**
 * GET daftar absensi memakai fetch bertipe. Klien RPC `apiClient.api.attendance`
 * saat ini menunjuk ke rute pindai (`/today`, `/scans`, `/manual`), sehingga
 * `$get` pada akar `/api/attendance` belum bisa dipanggil dengan aman.
 */
export async function fetchAttendanceList(
  query: AttendanceListQuery,
): Promise<AttendanceListResponse> {
  const response = await fetch(`/api/attendance${buildAttendanceListSearch(query)}`, {
    method: "GET",
    credentials: "include",
  });

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Daftar absensi gagal dimuat. Periksa koneksi, lalu coba lagi.",
      ),
    );
  }

  const parsed = AttendanceListResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Daftar absensi tidak bisa dibaca. Muat ulang halaman, lalu coba lagi.");
  }
  return parsed.data;
}

export async function patchAttendanceCorrection(input: {
  dateKey: string;
  studentId: string;
  body: AttendanceCorrectionInput;
}): Promise<AttendanceCorrectionResult> {
  const csrf = readCsrfToken();
  const response = await fetch(
    `/api/attendance/${encodeURIComponent(input.dateKey)}/${encodeURIComponent(input.studentId)}`,
    {
      method: "PATCH",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(csrf ? { "x-csrf-token": csrf } : {}),
      },
      body: JSON.stringify(input.body),
    },
  );

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Koreksi gagal disimpan. Periksa isian, lalu coba lagi."),
    );
  }

  const parsed = AttendanceCorrectionResultSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(
      "Hasil koreksi tidak bisa dibaca. Muat ulang daftar, lalu periksa status siswa.",
    );
  }
  return parsed.data;
}

export async function deleteAttendanceCorrection(input: {
  dateKey: string;
  studentId: string;
  reason: string;
}): Promise<MutateFactResult> {
  const csrf = readCsrfToken();
  const response = await fetch(
    `/api/attendance/${encodeURIComponent(input.dateKey)}/${encodeURIComponent(input.studentId)}/correction`,
    {
      method: "DELETE",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(csrf ? { "x-csrf-token": csrf } : {}),
      },
      body: JSON.stringify({ reason: input.reason }),
    },
  );

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Koreksi gagal dihapus. Periksa isian, lalu coba lagi."),
    );
  }

  const parsed = MutateFactResultSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Hasil penghapusan koreksi tidak bisa dibaca. Muat ulang daftar.");
  }
  return parsed.data;
}

export async function cancelManualArrival(input: {
  dateKey: string;
  studentId: string;
  reason: string;
}): Promise<MutateFactResult> {
  const csrf = readCsrfToken();
  const response = await fetch(
    `/api/attendance/${encodeURIComponent(input.dateKey)}/${encodeURIComponent(input.studentId)}/manual/cancel`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(csrf ? { "x-csrf-token": csrf } : {}),
      },
      body: JSON.stringify({ reason: input.reason }),
    },
  );

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Input manual gagal dibatalkan. Periksa isian, lalu coba lagi.",
      ),
    );
  }

  const parsed = MutateFactResultSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Hasil pembatalan input manual tidak bisa dibaca. Muat ulang daftar.");
  }
  return parsed.data;
}

export async function fetchFlaggedScans(dateKey?: string): Promise<FlaggedScanListResponse> {
  const search = dateKey ? `?dateKey=${encodeURIComponent(dateKey)}` : "";
  const response = await fetch(`/api/attendance/flagged-scans${search}`, {
    method: "GET",
    credentials: "include",
  });

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar pindai perlu diperiksa gagal dimuat."),
    );
  }

  const parsed = FlaggedScanListResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Daftar pindai perlu diperiksa tidak bisa dibaca.");
  }
  return parsed.data;
}

export async function resolveFlaggedScan(input: {
  scanId: string;
  body: ResolveFlaggedScanInput;
}): Promise<FlaggedScanRecord> {
  const csrf = readCsrfToken();
  const response = await fetch(
    `/api/attendance/flagged-scans/${encodeURIComponent(input.scanId)}/resolve`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(csrf ? { "x-csrf-token": csrf } : {}),
      },
      body: JSON.stringify(input.body),
    },
  );

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Keputusan pemeriksaan gagal disimpan. Coba lagi."),
    );
  }

  const parsed = FlaggedScanRecordSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Hasil keputusan pemeriksaan tidak bisa dibaca.");
  }
  return parsed.data;
}

export async function postAttendanceAbsence(input: {
  dateKey: string;
  studentId: string;
  body: AttendanceAbsenceInput;
}): Promise<AttendanceCorrectionResult> {
  const csrf = readCsrfToken();
  const response = await fetch(
    `/api/attendance/${encodeURIComponent(input.dateKey)}/${encodeURIComponent(input.studentId)}/absence`,
    {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(csrf ? { "x-csrf-token": csrf } : {}),
      },
      body: JSON.stringify(input.body),
    },
  );

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Status ketidakhadiran gagal disimpan. Periksa isian, lalu coba lagi.",
      ),
    );
  }

  const parsed = AttendanceCorrectionResultSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(
      "Hasil pencatatan tidak bisa dibaca. Muat ulang daftar, lalu periksa status siswa.",
    );
  }
  return parsed.data;
}

export async function postBulkAttendanceAbsence(input: {
  dateKey: string;
  body: AttendanceBulkAbsenceInput;
}): Promise<AttendanceBulkAbsenceResult> {
  const csrf = readCsrfToken();
  const response = await fetch(`/api/attendance/${encodeURIComponent(input.dateKey)}/absences`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(csrf ? { "x-csrf-token": csrf } : {}),
    },
    body: JSON.stringify(input.body),
  });

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Status ketidakhadiran sekaligus gagal disimpan. Periksa isian, lalu coba lagi.",
      ),
    );
  }

  const parsed = AttendanceBulkAbsenceResultSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error(
      "Hasil pencatatan sekaligus tidak bisa dibaca. Muat ulang daftar, lalu periksa status siswa.",
    );
  }
  return parsed.data;
}
