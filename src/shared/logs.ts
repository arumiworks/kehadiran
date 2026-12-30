import { z } from "zod";
import { ListLimitQuerySchema } from "./exports.ts";
import { DateKeySchema } from "./schemas.ts";

export const ACTIVITY_ACTION_LABELS: Record<string, string> = {
  export_report: "Ekspor laporan",
  schedule_override: "Ubah jam hari ini",
  schedule_override_updated: "Ubah jam hari ini",
  schedule_override_deleted: "Batalkan ubah jam hari ini",
  today_override_set: "Ubah jam hari ini",
  today_override_deleted: "Batalkan ubah jam hari ini",
  weekly_schedule_created: "Tambah pola jam mingguan",
  special_schedule_created: "Tambah jadwal khusus",
  special_schedule_updated: "Perbarui jadwal khusus",
  special_schedule_deleted: "Hapus jadwal khusus",
  holiday_created: "Tambah hari libur",
  holiday_deleted: "Hapus hari libur",
  leave_created: "Catat izin atau dispensasi",
  leave_bulk_dispensasi_created: "Catat dispensasi massal",
  leave_verified: "Verifikasi izin",
  leave_decision_updated: "Perbarui keputusan izin",
  leave_group_decision_updated: "Perbarui keputusan dispensasi massal",
  leave_attachment_uploaded: "Unggah lampiran izin",
  leave_attachment_deleted: "Hapus lampiran izin",
  flagged_scan_accepted: "Terima pindaian perlu diperiksa",
  flagged_scan_rejected: "Tolak pindaian perlu diperiksa",
  manual_arrival_cancelled: "Batalkan input manual",
  correction_deleted: "Hapus koreksi kehadiran",
  wa_hold_released: "Lepas tahanan notifikasi",
  wa_hold_cancelled: "Batalkan tahanan notifikasi",
  wa_settings_updated: "Perbarui pengaturan WhatsApp",
  wa_template_updated: "Perbarui templat WhatsApp",
  wa_test_sent: "Kirim pesan uji WhatsApp",
  wa_outbox_retried: "Kirim ulang pesan WhatsApp",
  wa_outbox_cancelled: "Batalkan pesan WhatsApp",
  announcement_created: "Tambah pengumuman",
  announcement_updated: "Perbarui pengumuman",
  announcement_deleted: "Hapus pengumuman",
  subject_created: "Tambah mata pelajaran",
  subject_updated: "Perbarui mata pelajaran",
  subject_deleted: "Hapus mata pelajaran",
  class_schedule_updated: "Perbarui jadwal kelas",
};

export function getActivityActionLabel(action: string): string {
  return ACTIVITY_ACTION_LABELS[action] ?? action.replaceAll("_", " ");
}

export const ActivityLogActorOptionSchema = z.object({
  uid: z.string().min(1),
  name: z.string().min(1),
});
export type ActivityLogActorOption = z.infer<typeof ActivityLogActorOptionSchema>;

export const ActivityLogRecordSchema = z.object({
  id: z.string().min(1),
  action: z.string().min(1),
  actionLabel: z.string().min(1),
  actorUid: z.string().min(1),
  actorName: z.string().min(1),
  targetType: z.string().min(1),
  targetId: z.string().min(1),
  classId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  createdAt: z.string().min(1),
});
export type ActivityLogRecord = z.infer<typeof ActivityLogRecordSchema>;

export const ActivityLogQuerySchema = z.object({
  action: z.string().trim().max(120).optional(),
  actorUid: z.string().trim().max(120).optional(),
  fromDate: DateKeySchema.optional(),
  toDate: DateKeySchema.optional(),
  cursor: z.string().trim().max(512).optional(),
  limit: ListLimitQuerySchema,
});
export type ActivityLogQuery = z.infer<typeof ActivityLogQuerySchema>;

export const ActivityLogListResponseSchema = z.object({
  items: z.array(ActivityLogRecordSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
  availableActions: z.array(z.string()),
  availableActors: z.array(ActivityLogActorOptionSchema),
});
export type ActivityLogListResponse = z.infer<typeof ActivityLogListResponseSchema>;

export const AttachmentAccessLogRecordSchema = z.object({
  id: z.string().min(1),
  attachmentId: z.string().min(1),
  leaveId: z.string().nullable(),
  groupId: z.string().nullable(),
  studentId: z.string().nullable(),
  studentName: z.string().nullable(),
  actorUid: z.string().min(1),
  actorName: z.string().min(1),
  ipAddress: z.string().min(1),
  isDownload: z.boolean(),
  createdAt: z.string().min(1),
});
export type AttachmentAccessLogRecord = z.infer<typeof AttachmentAccessLogRecordSchema>;

export const AttachmentAccessLogQuerySchema = z.object({
  actorUid: z.string().trim().max(120).optional(),
  isDownload: z.enum(["true", "false"]).optional(),
  fromDate: DateKeySchema.optional(),
  toDate: DateKeySchema.optional(),
  cursor: z.string().trim().max(512).optional(),
  limit: ListLimitQuerySchema,
});
export type AttachmentAccessLogQuery = z.infer<typeof AttachmentAccessLogQuerySchema>;

export const AttachmentAccessLogListResponseSchema = z.object({
  items: z.array(AttachmentAccessLogRecordSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
  availableActors: z.array(ActivityLogActorOptionSchema),
});
export type AttachmentAccessLogListResponse = z.infer<typeof AttachmentAccessLogListResponseSchema>;
