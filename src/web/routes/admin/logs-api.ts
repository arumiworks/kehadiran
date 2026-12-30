import type {
  ActivityLogListResponse,
  ActivityLogQuery,
  AttachmentAccessLogListResponse,
  AttachmentAccessLogQuery,
} from "@shared/logs";
import { apiClient, readApiErrorMessage } from "@/lib/api";

export async function fetchActivityLogs(query: ActivityLogQuery): Promise<ActivityLogListResponse> {
  const response = await apiClient.api.admin.logs.activity.$get({
    query: {
      ...(query.action ? { action: query.action } : {}),
      ...(query.actorUid ? { actorUid: query.actorUid } : {}),
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
      ...(query.limit ? { limit: query.limit } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(await readApiErrorMessage(response, "Log aktivitas gagal dimuat. Coba lagi."));
  }
  return (await response.json()) as ActivityLogListResponse;
}

export async function fetchAttachmentAccessLogs(
  query: AttachmentAccessLogQuery,
): Promise<AttachmentAccessLogListResponse> {
  const response = await apiClient.api.admin.logs.attachments.$get({
    query: {
      ...(query.actorUid ? { actorUid: query.actorUid } : {}),
      ...(query.isDownload ? { isDownload: query.isDownload } : {}),
      ...(query.fromDate ? { fromDate: query.fromDate } : {}),
      ...(query.toDate ? { toDate: query.toDate } : {}),
      ...(query.cursor ? { cursor: query.cursor } : {}),
      ...(query.limit ? { limit: query.limit } : {}),
    },
  });
  if (!response.ok) {
    throw new Error(
      await readApiErrorMessage(response, "Log akses lampiran gagal dimuat. Coba lagi."),
    );
  }
  return (await response.json()) as AttachmentAccessLogListResponse;
}
