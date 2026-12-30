import { z } from "zod";
import { SchoolGradeSchema } from "./domain.ts";
import { ListLimitQuerySchema } from "./exports.ts";
import { AcademicYearSchema, DateKeySchema } from "./schemas.ts";

const LeaveVisibleClassSchema = z.object({
  classId: z.string().min(1),
  className: z.string().min(1),
});

export const LEAVE_TYPES = ["izin", "sakit", "dispensasi"] as const;
export const LeaveTypeSchema = z.enum(LEAVE_TYPES);
export type LeaveType = z.infer<typeof LeaveTypeSchema>;

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  izin: "Izin",
  sakit: "Sakit",
  dispensasi: "Dispensasi",
};

export const LEAVE_STATUSES = ["pending", "approved", "rejected", "cancelled"] as const;
export const LeaveStatusSchema = z.enum(LEAVE_STATUSES);
export type LeaveStatus = z.infer<typeof LeaveStatusSchema>;

export const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = {
  pending: "Menunggu verifikasi",
  approved: "Disetujui",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
};

export const LEAVE_GROUP_SCOPES = ["students", "class", "grade"] as const;
export const LeaveGroupScopeSchema = z.enum(LEAVE_GROUP_SCOPES);
export type LeaveGroupScope = z.infer<typeof LeaveGroupScopeSchema>;

export const LEAVE_GROUP_SCOPE_LABELS: Record<LeaveGroupScope, string> = {
  students: "Siswa tertentu",
  class: "Satu kelas",
  grade: "Satu tingkat",
};

export const LEAVE_HISTORY_ACTIONS = [
  "created",
  "approved",
  "rejected",
  "cancelled",
  "shortened",
  "overturned_approved",
  "attachment_added",
  "attachment_deleted",
] as const;
export const LeaveHistoryActionSchema = z.enum(LEAVE_HISTORY_ACTIONS);
export type LeaveHistoryAction = z.infer<typeof LeaveHistoryActionSchema>;

export const LEAVE_HISTORY_ACTION_LABELS: Record<LeaveHistoryAction, string> = {
  created: "Dicatat",
  approved: "Disetujui",
  rejected: "Ditolak",
  cancelled: "Dibatalkan",
  shortened: "Tanggal dipersingkat",
  overturned_approved: "Ubah menjadi disetujui",
  attachment_added: "Lampiran ditambahkan",
  attachment_deleted: "Lampiran dihapus",
};

export const LEAVE_MAX_ATTACHMENTS = 3;
export const LEAVE_ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024;
export const LEAVE_ATTACHMENT_MAX_PIXELS = 24_000_000;
export const LEAVE_ATTACHMENT_ALLOWED_MIMES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;
export const LeaveAttachmentMimeSchema = z.enum(LEAVE_ATTACHMENT_ALLOWED_MIMES);
export type LeaveAttachmentMime = z.infer<typeof LeaveAttachmentMimeSchema>;

export const LEAVE_BULK_MAX_STUDENTS = 200;
export const LEAVE_VIEW_DEDUP_WINDOW_MS = 10 * 60_000;

export function leaveTypeToAttendanceStatus(type: LeaveType): "excused" | "sick" | "dispensasi" {
  if (type === "izin") {
    return "excused";
  }
  if (type === "sakit") {
    return "sick";
  }
  return "dispensasi";
}

export function dateRangesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function isLeaveActiveStatus(status: LeaveStatus): boolean {
  return status === "pending" || status === "approved";
}

export function sanitizeAttachmentFilename(raw: string): string {
  const baseName = raw.replace(/\\/g, "/").split("/").pop() ?? "";
  // biome-ignore lint/suspicious/noControlCharactersInRegex: strip ASCII control characters from uploaded filenames
  const withoutControls = baseName.replace(/[\u0000-\u001f\u007f]/g, "_");
  const cleaned = withoutControls
    .replace(/["';/\\<>:|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return "lampiran";
  }
  return cleaned;
}

export const LeaveAttachmentSchema = z.object({
  id: z.string().min(1),
  r2Key: z.string().min(1),
  originalName: z.string().min(1),
  mimeType: LeaveAttachmentMimeSchema,
  sizeBytes: z.number().int().nonnegative(),
  uploadedBy: z.string().min(1),
  uploadedByName: z.string().min(1),
  uploadedAt: z.string().min(1),
});
export type LeaveAttachment = z.infer<typeof LeaveAttachmentSchema>;

export const LeaveHistoryEventSchema = z.object({
  id: z.string().min(1),
  action: LeaveHistoryActionSchema,
  actorUid: z.string().min(1),
  actorName: z.string().min(1),
  note: z.string().nullable(),
  at: z.string().min(1),
  previousEndDate: DateKeySchema.nullable().optional(),
  newEndDate: DateKeySchema.nullable().optional(),
});
export type LeaveHistoryEvent = z.infer<typeof LeaveHistoryEventSchema>;

export const LeaveRequestRecordSchema = z.object({
  id: z.string().min(1),
  studentId: z.string().min(1),
  nisn: z.string().min(1),
  studentName: z.string().min(1),
  classId: z.string().min(1),
  className: z.string().min(1),
  academicYear: AcademicYearSchema,
  type: LeaveTypeSchema,
  startDate: DateKeySchema,
  endDate: DateKeySchema,
  description: z.string().min(1),
  status: LeaveStatusSchema,
  groupId: z.string().nullable(),
  attachments: z.array(LeaveAttachmentSchema),
  groupAttachments: z.array(LeaveAttachmentSchema).optional(),
  createdBy: z.string().min(1),
  createdByName: z.string().min(1),
  createdAt: z.string().min(1),
  verifiedBy: z.string().nullable(),
  verifiedByName: z.string().nullable(),
  verifiedAt: z.string().nullable(),
  decisionNote: z.string().nullable(),
  updatedAt: z.string().min(1),
  history: z.array(LeaveHistoryEventSchema),
});
export type LeaveRequestRecord = z.infer<typeof LeaveRequestRecordSchema>;

export const LeaveGroupSkippedStudentSchema = z.object({
  studentId: z.string().min(1),
  nisn: z.string().min(1),
  studentName: z.string().min(1),
  className: z.string().min(1),
  reason: z.string().min(1),
});
export type LeaveGroupSkippedStudent = z.infer<typeof LeaveGroupSkippedStudentSchema>;

export const LeaveGroupRecordSchema = z.object({
  id: z.string().min(1),
  type: z.literal("dispensasi"),
  scope: LeaveGroupScopeSchema,
  classId: z.string().nullable(),
  className: z.string().nullable(),
  grade: SchoolGradeSchema.nullable(),
  academicYear: AcademicYearSchema,
  startDate: DateKeySchema,
  endDate: DateKeySchema,
  description: z.string().min(1),
  studentCount: z.number().int().nonnegative(),
  skippedStudentIds: z.array(z.string()),
  skippedDetails: z.array(LeaveGroupSkippedStudentSchema),
  sharedAttachments: z.array(LeaveAttachmentSchema),
  createdBy: z.string().min(1),
  createdByName: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
});
export type LeaveGroupRecord = z.infer<typeof LeaveGroupRecordSchema>;

export const AttachmentAccessLogSchema = z.object({
  id: z.string().min(1),
  attachmentId: z.string().min(1),
  leaveId: z.string().nullable(),
  groupId: z.string().nullable(),
  studentId: z.string().nullable(),
  actorUid: z.string().min(1),
  actorName: z.string().min(1),
  ipAddress: z.string().min(1),
  isDownload: z.boolean(),
  createdAt: z.string().min(1),
});
export type AttachmentAccessLog = z.infer<typeof AttachmentAccessLogSchema>;

const LeaveDescriptionSchema = z
  .string()
  .trim()
  .min(5, "Keterangan minimal 5 karakter.")
  .max(500, "Keterangan maksimal 500 karakter.");

const LeaveNoteSchema = z
  .string()
  .trim()
  .min(5, "Alasan minimal 5 karakter.")
  .max(500, "Alasan maksimal 500 karakter.");

export const CreateLeaveInputSchema = z
  .object({
    studentId: z.string().trim().min(1, "Pilih siswa terlebih dahulu."),
    type: LeaveTypeSchema,
    startDate: DateKeySchema,
    endDate: DateKeySchema,
    description: LeaveDescriptionSchema,
    initialStatus: z.enum(["approved", "pending"]).default("approved"),
  })
  .superRefine((value, ctx) => {
    if (value.startDate > value.endDate) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "Tanggal selesai harus sama atau setelah tanggal mulai.",
      });
    }
  });
export type CreateLeaveInput = z.infer<typeof CreateLeaveInputSchema>;

export const BulkDispensasiInputSchema = z
  .object({
    scope: LeaveGroupScopeSchema,
    studentIds: z.array(z.string().trim().min(1)).max(LEAVE_BULK_MAX_STUDENTS).optional(),
    classId: z.string().trim().min(1).optional(),
    grade: SchoolGradeSchema.optional(),
    startDate: DateKeySchema,
    endDate: DateKeySchema,
    description: LeaveDescriptionSchema,
    initialStatus: z.enum(["approved", "pending"]).default("approved"),
  })
  .superRefine((value, ctx) => {
    if (value.startDate > value.endDate) {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "Tanggal selesai harus sama atau setelah tanggal mulai.",
      });
    }
    if (value.scope === "students") {
      const count = value.studentIds?.length ?? 0;
      if (count < 1) {
        ctx.addIssue({
          code: "custom",
          path: ["studentIds"],
          message: "Pilih minimal satu siswa.",
        });
      }
    } else if (value.scope === "class") {
      if (!value.classId) {
        ctx.addIssue({
          code: "custom",
          path: ["classId"],
          message: "Pilih kelas terlebih dahulu.",
        });
      }
    } else if (value.scope === "grade") {
      if (value.grade === undefined) {
        ctx.addIssue({
          code: "custom",
          path: ["grade"],
          message: "Pilih tingkat kelas terlebih dahulu.",
        });
      }
    }
  });
export type BulkDispensasiInput = z.infer<typeof BulkDispensasiInputSchema>;

export const VerifyLeaveInputSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    decisionNote: z.string().trim().max(500).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.decision === "rejected") {
      const note = value.decisionNote?.trim() ?? "";
      if (note.length < 5) {
        ctx.addIssue({
          code: "custom",
          path: ["decisionNote"],
          message: "Alasan penolakan minimal 5 karakter.",
        });
      }
    }
  });
export type VerifyLeaveInput = z.infer<typeof VerifyLeaveInputSchema>;

export const UpdateLeaveDecisionInputSchema = z
  .object({
    action: z.enum(["cancel", "shorten", "approve"]),
    reason: LeaveNoteSchema,
    newEndDate: DateKeySchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.action === "shorten" && !value.newEndDate) {
      ctx.addIssue({
        code: "custom",
        path: ["newEndDate"],
        message: "Pilih tanggal selesai baru.",
      });
    }
  });
export type UpdateLeaveDecisionInput = z.infer<typeof UpdateLeaveDecisionInputSchema>;

export const UpdateLeaveGroupDecisionInputSchema = z
  .object({
    action: z.enum(["cancel", "shorten"]),
    reason: LeaveNoteSchema,
    newEndDate: DateKeySchema.optional(),
  })
  .superRefine((value, ctx) => {
    if (value.action === "shorten" && !value.newEndDate) {
      ctx.addIssue({
        code: "custom",
        path: ["newEndDate"],
        message: "Pilih tanggal selesai baru.",
      });
    }
  });
export type UpdateLeaveGroupDecisionInput = z.infer<typeof UpdateLeaveGroupDecisionInputSchema>;

export const LeaveListQuerySchema = z.object({
  status: z.union([z.literal("all"), LeaveStatusSchema]).optional(),
  type: z.union([z.literal("all"), LeaveTypeSchema]).optional(),
  classId: z.string().trim().max(120).optional(),
  studentId: z.string().trim().max(120).optional(),
  from: DateKeySchema.optional(),
  to: DateKeySchema.optional(),
  cursor: z.string().trim().max(512).optional(),
  limit: ListLimitQuerySchema,
});
export type LeaveListQuery = z.infer<typeof LeaveListQuerySchema>;

export const LeaveListResponseSchema = z.object({
  leaves: z.array(LeaveRequestRecordSchema),
  nextCursor: z.string().nullable(),
  totalCount: z.number().int().nonnegative(),
  pendingCount: z.number().int().nonnegative(),
  visibleClasses: z.array(LeaveVisibleClassSchema),
  canManage: z.boolean(),
});
export type LeaveListResponse = z.infer<typeof LeaveListResponseSchema>;

export const LeavePickerStudentSchema = z.object({
  id: z.string().min(1),
  nisn: z.string().min(1),
  name: z.string().min(1),
  classId: z.string().min(1),
  className: z.string().min(1),
  grade: SchoolGradeSchema.nullable(),
});
export type LeavePickerStudent = z.infer<typeof LeavePickerStudentSchema>;

export const LeaveOptionsClassSchema = z.object({
  classId: z.string().min(1),
  className: z.string().min(1),
  grade: SchoolGradeSchema.nullable(),
});
export type LeaveOptionsClass = z.infer<typeof LeaveOptionsClassSchema>;

export const LeaveOptionsResponseSchema = z.object({
  todayDateKey: DateKeySchema,
  academicYear: AcademicYearSchema,
  visibleClasses: z.array(LeaveOptionsClassSchema),
  students: z.array(LeavePickerStudentSchema),
  canManage: z.boolean(),
  canBulkAllClasses: z.boolean(),
  schoolYearBounds: z
    .object({
      startDate: DateKeySchema,
      endDate: DateKeySchema,
      name: z.string().min(1),
    })
    .nullable(),
});
export type LeaveOptionsResponse = z.infer<typeof LeaveOptionsResponseSchema>;

export const BulkDispensasiResultSchema = z.object({
  group: LeaveGroupRecordSchema,
  createdCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
  skippedDetails: z.array(LeaveGroupSkippedStudentSchema),
});
export type BulkDispensasiResult = z.infer<typeof BulkDispensasiResultSchema>;

export const LeaveAttachmentUploadResponseSchema = z.object({
  attachments: z.array(LeaveAttachmentSchema),
});
export type LeaveAttachmentUploadResponse = z.infer<typeof LeaveAttachmentUploadResponseSchema>;
