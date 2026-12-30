import type {
  BulkDispensasiInput,
  BulkDispensasiResult,
  CreateLeaveInput,
  LeaveAttachment,
  LeaveListQuery,
  LeaveListResponse,
  LeaveOptionsResponse,
  LeaveRequestRecord,
  UpdateLeaveDecisionInput,
  UpdateLeaveGroupDecisionInput,
  VerifyLeaveInput,
} from "@shared/leaves";
import { apiClient, readApiErrorMessage, readCsrfToken } from "@/lib/api";

export async function fetchLeaveOptions(): Promise<LeaveOptionsResponse> {
  const response = await apiClient.api.leaves.options.$get();
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Pilihan siswa dan kelas gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as LeaveOptionsResponse;
}

export async function fetchLeaves(query: LeaveListQuery): Promise<LeaveListResponse> {
  const params: Record<string, string> = {};
  if (query.status && query.status !== "all") {
    params.status = query.status;
  }
  if (query.type && query.type !== "all") {
    params.type = query.type;
  }
  if (query.classId) {
    params.classId = query.classId;
  }
  if (query.studentId) {
    params.studentId = query.studentId;
  }
  if (query.from) {
    params.from = query.from;
  }
  if (query.to) {
    params.to = query.to;
  }
  if (query.cursor) {
    params.cursor = query.cursor;
  }
  if (query.limit !== undefined) {
    params.limit = String(query.limit);
  }

  const response = await apiClient.api.leaves.$get({ query: params });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Daftar izin gagal dimuat. Coba lagi sebentar lagi."),
    );
  }
  return (await response.json()) as LeaveListResponse;
}

export async function createLeaveRequest(input: CreateLeaveInput): Promise<LeaveRequestRecord> {
  const response = await apiClient.api.leaves.$post({ json: input });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Catatan izin gagal disimpan. Periksa isian Anda."),
    );
  }
  const body = (await response.json()) as { leave: LeaveRequestRecord };
  return body.leave;
}

export async function createBulkDispensasiRequest(
  input: BulkDispensasiInput,
): Promise<BulkDispensasiResult> {
  const response = await apiClient.api.leaves["bulk-dispensasi"].$post({ json: input });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Dispensasi massal gagal disimpan. Periksa pilihan Anda.",
      ),
    );
  }
  return (await response.json()) as BulkDispensasiResult;
}

export async function verifyLeaveApi(
  leaveId: string,
  input: VerifyLeaveInput,
): Promise<LeaveRequestRecord> {
  const response = await apiClient.api.leaves[":id"].verify.$post({
    param: { id: leaveId },
    json: input,
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Verifikasi izin gagal disimpan."));
  }
  const body = (await response.json()) as { leave: LeaveRequestRecord };
  return body.leave;
}

export async function updateLeaveDecisionApi(
  leaveId: string,
  input: UpdateLeaveDecisionInput,
): Promise<LeaveRequestRecord> {
  const response = await apiClient.api.leaves[":id"].decision.$patch({
    param: { id: leaveId },
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Perubahan keputusan izin gagal disimpan."),
    );
  }
  const body = (await response.json()) as { leave: LeaveRequestRecord };
  return body.leave;
}

export async function updateLeaveGroupDecisionApi(
  groupId: string,
  input: UpdateLeaveGroupDecisionInput,
): Promise<{ updatedCount: number }> {
  const response = await apiClient.api.leaves.groups[":groupId"].decision.$patch({
    param: { groupId },
    json: input,
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Perubahan keputusan kelompok gagal disimpan."),
    );
  }
  return (await response.json()) as { updatedCount: number };
}

export async function uploadLeaveAttachmentsApi(
  target: { kind: "leave"; id: string } | { kind: "group"; id: string },
  files: readonly File[],
): Promise<LeaveAttachment[]> {
  const formData = new FormData();
  for (const file of files) {
    formData.append("files", file, file.name);
  }

  const headers: Record<string, string> = {};
  const csrf = readCsrfToken();
  if (csrf) {
    headers["x-csrf-token"] = csrf;
  }

  const url =
    target.kind === "leave"
      ? `/api/leaves/${encodeURIComponent(target.id)}/attachments`
      : `/api/leaves/groups/${encodeURIComponent(target.id)}/attachments`;

  const response = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers,
    body: formData,
  });

  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(
        response,
        "Lampiran gagal diunggah. Periksa ukuran dan jenis file.",
      ),
    );
  }
  const body = (await response.json()) as { attachments: LeaveAttachment[] };
  return body.attachments;
}

export async function deleteLeaveAttachmentApi(attachmentId: string): Promise<void> {
  const response = await apiClient.api.leaves.attachments[":attachmentId"].$delete({
    param: { attachmentId },
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Lampiran gagal dihapus. Coba lagi."));
  }
}

export function leaveAttachmentUrl(attachmentId: string, download = false): string {
  const base = `/api/leaves/attachments/${encodeURIComponent(attachmentId)}`;
  return download ? `${base}?download=1` : base;
}
