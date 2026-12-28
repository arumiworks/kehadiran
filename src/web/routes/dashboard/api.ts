import { type DashboardResponse, DashboardResponseSchema } from "@shared/dashboard";
import { readApiErrorMessage } from "@/lib/api";

export async function fetchDashboard(classId?: string): Promise<DashboardResponse> {
  const params = new URLSearchParams();
  if (classId && classId.trim().length > 0) {
    params.set("classId", classId.trim());
  }
  const suffix = params.toString();
  const response = await fetch(`/api/dashboard${suffix ? `?${suffix}` : ""}`, {
    method: "GET",
    credentials: "include",
  });

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Ringkasan kehadiran gagal dimuat. Periksa koneksi, lalu coba lagi.",
      ),
    );
  }

  const parsed = DashboardResponseSchema.safeParse(await response.json());
  if (!parsed.success) {
    throw new Error("Ringkasan kehadiran tidak bisa dibaca. Muat ulang halaman, lalu coba lagi.");
  }
  return parsed.data;
}
