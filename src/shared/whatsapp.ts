import { z } from "zod";
import { ListLimitQuerySchema } from "./exports.ts";
import { DateKeySchema } from "./schemas.ts";
import { parseOptionalParentWhatsapp } from "./students.ts";

export const WA_EVENT_TYPES = ["scan_masuk", "terlambat", "tidak_hadir", "izin"] as const;
export const WaEventTypeSchema = z.enum(WA_EVENT_TYPES);
export type WaEventType = z.infer<typeof WaEventTypeSchema>;

export const WA_EVENT_LABELS: Record<WaEventType, string> = {
  scan_masuk: "Pindai masuk",
  terlambat: "Datang terlambat",
  tidak_hadir: "Tidak hadir (Alfa)",
  izin: "Izin, sakit, dan Dispensasi",
};

export const WA_EVENT_DESCRIPTIONS: Record<WaEventType, string> = {
  scan_masuk: "Dikirim saat kedatangan siswa tercatat melalui pindai QR atau input manual.",
  terlambat: "Dikirim khusus saat siswa tercatat terlambat. Jika nonaktif, memakai Pindai masuk.",
  tidak_hadir:
    "Dikirim setelah sesi masuk ditutup dan seluruh pemeriksaan keamanan terpenuhi pada hari yang sama.",
  izin: "Dikirim saat izin, sakit, atau Dispensasi siswa disetujui untuk hari ini tanpa isi catatan atau lampiran.",
};

export const WA_OUTBOX_STATUSES = [
  "pending",
  "sending",
  "sent",
  "failed",
  "uncertain",
  "cancelled",
] as const;
export const WaOutboxStatusSchema = z.enum(WA_OUTBOX_STATUSES);
export type WaOutboxStatus = z.infer<typeof WaOutboxStatusSchema>;

export const WA_OUTBOX_STATUS_LABELS: Record<WaOutboxStatus, string> = {
  pending: "Menunggu",
  sending: "Mengirim",
  sent: "Terkirim",
  failed: "Gagal",
  uncertain: "Belum pasti",
  cancelled: "Dibatalkan",
};

export const WA_HOLD_REASONS = ["below_floor", "unsynced_scanner", "offline_scanner"] as const;
export const WaHoldReasonSchema = z.enum(WA_HOLD_REASONS);
export type WaHoldReason = z.infer<typeof WaHoldReasonSchema>;

export const WA_HOLD_REASON_LABELS: Record<WaHoldReason, string> = {
  below_floor: "Jumlah kedatangan belum mencapai batas minimal",
  unsynced_scanner: "Masih ada perangkat pemindai yang belum sinkron",
  offline_scanner: "Ada perangkat pemindai yang belum melapor lebih dari 10 menit",
};

export const OfflineScannerSessionSchema = z.object({
  uid: z.string().min(1),
  staffName: z.string().min(1),
  lastSyncAt: z.string().min(1),
});
export type OfflineScannerSession = z.infer<typeof OfflineScannerSessionSchema>;

export const WA_HOLD_STATUSES = ["held", "released", "cancelled"] as const;
export const WaHoldStatusSchema = z.enum(WA_HOLD_STATUSES);
export type WaHoldStatus = z.infer<typeof WaHoldStatusSchema>;

export const WA_TEMPLATE_PLACEHOLDERS = [
  "{nama}",
  "{kelas}",
  "{tanggal}",
  "{jam}",
  "{status}",
  "{sekolah}",
] as const;

export const WA_DELAY_MINUTES_DEFAULT = 60;
export const WA_DELAY_MINUTES_MIN = 15;
export const WA_DELAY_MINUTES_MAX = 240;

export const WA_ARRIVAL_FLOOR_PERCENT_DEFAULT = 50;
export const WA_ARRIVAL_FLOOR_PERCENT_MIN = 10;
export const WA_ARRIVAL_FLOOR_PERCENT_MAX = 90;

export const WA_OUTBOX_MAX_ATTEMPTS = 3;
// Cloudflare Workers Free allows 50 external subrequests per invocation (K9).
// Each claimed send uses up to 5 outgoing calls (beginTx + get + commit + Fonnte + result patch).
export const WA_OUTBOX_MAX_PER_TICK = 4;
export const WA_RETRY_BACKOFF_MINUTES = [2, 10, 30] as const;

export const DEFAULT_WA_TEMPLATES: Record<WaEventType, { enabled: boolean; body: string }> = {
  scan_masuk: {
    enabled: true,
    body: "Yth. Orang tua/wali {nama} ({kelas}), ananda tercatat {status} di {sekolah} pada {tanggal} pukul {jam} WIB.",
  },
  terlambat: {
    enabled: false,
    body: "Yth. Orang tua/wali {nama} ({kelas}), ananda tercatat Terlambat di {sekolah} pada {tanggal} pukul {jam} WIB.",
  },
  tidak_hadir: {
    enabled: false,
    body: "Yth. Orang tua/wali {nama} ({kelas}), hingga sesi masuk ditutup pada {tanggal}, ananda belum tercatat hadir di {sekolah}. Mohon hubungi wali kelas jika ada keterangan izin atau sakit.",
  },
  izin: {
    enabled: false,
    body: "Yth. Orang tua/wali {nama} ({kelas}), keterangan {status} ananda pada {tanggal} telah dicatat dan disetujui oleh {sekolah}.",
  },
};

export const WaSettingsSchema = z.object({
  waEnabled: z.boolean(),
  waDelayMinutes: z.number().int().min(WA_DELAY_MINUTES_MIN).max(WA_DELAY_MINUTES_MAX),
  waArrivalFloorPercent: z
    .number()
    .int()
    .min(WA_ARRIVAL_FLOOR_PERCENT_MIN)
    .max(WA_ARRIVAL_FLOOR_PERCENT_MAX),
  hasFonnteToken: z.boolean(),
});
export type WaSettings = z.infer<typeof WaSettingsSchema>;

export const UpdateWaSettingsInputSchema = z.object({
  waEnabled: z.boolean(),
  waDelayMinutes: z
    .number()
    .int("Jeda kirim harus berupa angka bulat.")
    .min(WA_DELAY_MINUTES_MIN, `Jeda kirim minimal ${WA_DELAY_MINUTES_MIN} menit.`)
    .max(WA_DELAY_MINUTES_MAX, `Jeda kirim maksimal ${WA_DELAY_MINUTES_MAX} menit.`),
  waArrivalFloorPercent: z
    .number()
    .int("Batas minimal kedatangan harus berupa angka bulat.")
    .min(
      WA_ARRIVAL_FLOOR_PERCENT_MIN,
      `Batas minimal kedatangan paling kecil ${WA_ARRIVAL_FLOOR_PERCENT_MIN}%.`,
    )
    .max(
      WA_ARRIVAL_FLOOR_PERCENT_MAX,
      `Batas minimal kedatangan paling besar ${WA_ARRIVAL_FLOOR_PERCENT_MAX}%.`,
    ),
});
export type UpdateWaSettingsInput = z.infer<typeof UpdateWaSettingsInputSchema>;

export const WaTemplateRecordSchema = z.object({
  eventType: WaEventTypeSchema,
  enabled: z.boolean(),
  body: z.string().trim().min(10).max(1000),
  updatedBy: z.string().nullable(),
  updatedByName: z.string().nullable(),
  updatedAt: z.string().nullable(),
});
export type WaTemplateRecord = z.infer<typeof WaTemplateRecordSchema>;

export const UpdateWaTemplateInputSchema = z.object({
  enabled: z.boolean(),
  body: z
    .string()
    .trim()
    .min(10, "Isi templat minimal 10 karakter.")
    .max(1000, "Isi templat maksimal 1.000 karakter."),
});
export type UpdateWaTemplateInput = z.infer<typeof UpdateWaTemplateInputSchema>;

export const WaTestSendInputSchema = z.object({
  phone: z
    .string()
    .trim()
    .min(1, "Nomor WhatsApp tujuan wajib diisi.")
    .transform((value, ctx) => {
      const parsed = parseOptionalParentWhatsapp(value);
      if (!parsed.ok || !parsed.value) {
        ctx.addIssue({
          code: "custom",
          message: parsed.ok ? "Nomor WhatsApp tujuan wajib diisi." : parsed.error,
        });
        return z.NEVER;
      }
      return parsed.value;
    }),
  eventType: WaEventTypeSchema.optional(),
  message: z.string().trim().max(1000, "Pesan uji maksimal 1.000 karakter.").optional(),
});
export type WaTestSendInput = z.infer<typeof WaTestSendInputSchema>;

export const WA_OUTBOX_SOURCE_TYPES = [
  "qr_scan",
  "manual",
  "leave",
  "auto_alfa",
  "hold_release",
] as const;
export const WaOutboxSourceTypeSchema = z.enum(WA_OUTBOX_SOURCE_TYPES);
export type WaOutboxSourceType = z.infer<typeof WaOutboxSourceTypeSchema>;

export const WaOutboxRecordSchema = z.object({
  id: z.string().min(1),
  idempotencyKey: z.string().min(1),
  studentId: z.string().nullable(),
  studentName: z.string().nullable(),
  className: z.string().nullable(),
  dateKey: DateKeySchema,
  eventType: WaEventTypeSchema,
  sourceType: WaOutboxSourceTypeSchema,
  sourceId: z.string().min(1),
  recipientPhone: z.string().min(10).max(15),
  messageBody: z.string().min(1).max(1200),
  status: WaOutboxStatusSchema,
  attempts: z.number().int().nonnegative(),
  nextAttemptAt: z.string().nullable(),
  sentAt: z.string().nullable(),
  claimedAt: z.string().nullable().optional(),
  providerMessageId: z.string().nullable(),
  lastError: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WaOutboxRecord = z.infer<typeof WaOutboxRecordSchema>;

export const WaOutboxListQuerySchema = z.object({
  status: WaOutboxStatusSchema.optional(),
  dateKey: DateKeySchema.optional(),
  eventType: WaEventTypeSchema.optional(),
  cursor: z.string().trim().max(512).optional(),
  limit: ListLimitQuerySchema,
});
export type WaOutboxListQuery = z.infer<typeof WaOutboxListQuerySchema>;

export const WaOutboxListResponseSchema = z.object({
  items: z.array(WaOutboxRecordSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
  dateKey: DateKeySchema.optional(),
  counts: z.object({
    pending: z.number().int().nonnegative(),
    sending: z.number().int().nonnegative().optional(),
    sent: z.number().int().nonnegative(),
    failed: z.number().int().nonnegative(),
    uncertain: z.number().int().nonnegative().optional(),
    cancelled: z.number().int().nonnegative(),
  }),
});
export type WaOutboxListResponse = z.infer<typeof WaOutboxListResponseSchema>;

export const WaHoldRecordSchema = z.object({
  id: z.string().min(1),
  dateKey: DateKeySchema,
  eventType: z.literal("tidak_hadir"),
  reason: WaHoldReasonSchema,
  recordedPercent: z.number().min(0).max(100),
  recordedArrivals: z.number().int().nonnegative(),
  requiredStudents: z.number().int().nonnegative(),
  unsyncedSessions: z.number().int().nonnegative(),
  offlineScanners: z.array(OfflineScannerSessionSchema).optional(),
  floorPercent: z
    .number()
    .int()
    .min(WA_ARRIVAL_FLOOR_PERCENT_MIN)
    .max(WA_ARRIVAL_FLOOR_PERCENT_MAX),
  status: WaHoldStatusSchema,
  decidedBy: z.string().nullable(),
  decidedByName: z.string().nullable(),
  decidedAt: z.string().nullable(),
  queuedCount: z.number().int().nonnegative().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type WaHoldRecord = z.infer<typeof WaHoldRecordSchema>;

export const WaHoldTodayResponseSchema = z.object({
  dateKey: DateKeySchema,
  hold: WaHoldRecordSchema.nullable(),
  waArrivalFloorPercent: z
    .number()
    .int()
    .min(WA_ARRIVAL_FLOOR_PERCENT_MIN)
    .max(WA_ARRIVAL_FLOOR_PERCENT_MAX),
});
export type WaHoldTodayResponse = z.infer<typeof WaHoldTodayResponseSchema>;

export const WaHoldReleaseResponseSchema = z.object({
  hold: WaHoldRecordSchema,
  queuedCount: z.number().int().nonnegative(),
  skippedNoPhoneCount: z.number().int().nonnegative(),
});
export type WaHoldReleaseResponse = z.infer<typeof WaHoldReleaseResponseSchema>;

const INDONESIAN_MONTHS = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
] as const;

export function maskWhatsappPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) {
    return "****";
  }
  const prefix = digits.slice(0, 3);
  const suffix = digits.slice(-4);
  return `${prefix}****${suffix}`;
}

export function formatWaDateIndonesian(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey.trim());
  if (!match?.[1] || !match[2] || !match[3]) {
    return dateKey;
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthName = INDONESIAN_MONTHS[monthIndex];
  if (!monthName || day < 1 || day > 31) {
    return dateKey;
  }
  return `${day} ${monthName} ${year}`;
}

export function formatWaDateRangeIndonesian(startDate: string, endDate: string): string {
  if (!endDate || startDate === endDate) {
    return formatWaDateIndonesian(startDate);
  }
  return `${formatWaDateIndonesian(startDate)} sampai ${formatWaDateIndonesian(endDate)}`;
}

export function formatWaTimeIndonesian(timeHHmm: string): string {
  return timeHHmm.trim().replace(":", ".");
}

export interface WaTemplateVars {
  nama: string;
  kelas: string;
  tanggal: string;
  jam: string;
  status: string;
  sekolah: string;
}

export function renderWaTemplate(body: string, vars: WaTemplateVars): string {
  return body
    .replaceAll("{nama}", vars.nama)
    .replaceAll("{kelas}", vars.kelas)
    .replaceAll("{tanggal}", vars.tanggal)
    .replaceAll("{jam}", vars.jam)
    .replaceAll("{status}", vars.status)
    .replaceAll("{sekolah}", vars.sekolah);
}

export type WaIdempotencyKeyParams =
  | {
      eventType: "scan_masuk" | "terlambat" | "tidak_hadir";
      studentId: string;
      dateKey: string;
    }
  | {
      eventType: "izin";
      leaveId: string;
    };

export function makeWaIdempotencyKey(params: WaIdempotencyKeyParams): string {
  if (params.eventType === "izin") {
    return `izin:${params.leaveId}`;
  }
  return `${params.eventType}:${params.studentId}:${params.dateKey}`;
}

export function makeWaOutboxDocId(idempotencyKey: string): string {
  return (
    idempotencyKey
      .trim()
      .replaceAll(":", "__")
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .slice(0, 120) || "wa_outbox"
  );
}

export function makeWaHoldDocId(dateKey: string): string {
  return `${dateKey.trim()}_tidak_hadir`;
}

export function parseHHmmToMinutes(hhmm: string): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(hhmm.trim());
  if (!match?.[1] || !match[2]) {
    return -1;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export type AbsentNoticeGuardEvaluation =
  | { outcome: "past_cutoff" }
  | { outcome: "before_delay" }
  | { outcome: "no_required_students" }
  | { outcome: "hold"; reason: WaHoldReason; recordedPercent: number }
  | { outcome: "allow"; recordedPercent: number };

export function evaluateAbsentNoticeGuards(input: {
  nowTimeHHmm: string;
  closeScanTime: string;
  waDelayMinutes: number;
  waArrivalFloorPercent: number;
  unsyncedSessions: number;
  offlineScannersCount?: number;
  recordedArrivals: number;
  requiredStudents: number;
}): AbsentNoticeGuardEvaluation {
  const nowMinutes = parseHHmmToMinutes(input.nowTimeHHmm);
  const closeMinutes = parseHHmmToMinutes(input.closeScanTime);

  // Guard 4: same-day cutoff before midnight WIB (23:59).
  if (nowMinutes < 0 || nowMinutes >= 23 * 60 + 59) {
    return { outcome: "past_cutoff" };
  }

  // Guard 1: delay elapsed after arrival session close.
  if (closeMinutes < 0 || nowMinutes < closeMinutes + input.waDelayMinutes) {
    return { outcome: "before_delay" };
  }

  if (input.requiredStudents <= 0) {
    return { outcome: "no_required_students" };
  }

  const recordedPercent = Math.round((input.recordedArrivals / input.requiredStudents) * 100);

  // Guard 2a: no active scanner session from today with pending unsynced items.
  if (input.unsyncedSessions > 0) {
    return {
      outcome: "hold",
      reason: "unsynced_scanner",
      recordedPercent,
    };
  }

  // Guard 2b: no scanner session marked open today whose heartbeat is stale (>10 minutes).
  if ((input.offlineScannersCount ?? 0) > 0) {
    return {
      outcome: "hold",
      reason: "offline_scanner",
      recordedPercent,
    };
  }

  // Guard 3: exact integer comparison avoids floating-point rounding drift at the threshold.
  if (input.recordedArrivals * 100 < input.requiredStudents * input.waArrivalFloorPercent) {
    return {
      outcome: "hold",
      reason: "below_floor",
      recordedPercent,
    };
  }

  return {
    outcome: "allow",
    recordedPercent,
  };
}

export function computeWaNextRetryIso(now: Date, attemptNumber: number): string | null {
  if (attemptNumber < 1 || attemptNumber >= WA_OUTBOX_MAX_ATTEMPTS) {
    return null;
  }
  const delayMinutes = WA_RETRY_BACKOFF_MINUTES[attemptNumber - 1] ?? WA_RETRY_BACKOFF_MINUTES[0];
  return new Date(now.getTime() + delayMinutes * 60_000).toISOString();
}
