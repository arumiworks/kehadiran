import {
  LEAVE_HISTORY_ACTION_LABELS,
  LEAVE_MAX_ATTACHMENTS,
  LEAVE_STATUS_LABELS,
  LEAVE_TYPE_LABELS,
  type LeaveAttachment,
  type LeaveRequestRecord,
} from "@shared/leaves";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { AppModal } from "@/components/app-modal";
import {
  CheckboxField,
  FilePickerButton,
  SelectField,
  TextareaField,
  TextField,
} from "@/components/form-fields";
import { Delete02Icon, Download04Icon, ViewIcon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import {
  formatFileSize,
  LEAVE_ATTACHMENT_ACCEPT,
  prepareLeaveAttachmentFile,
  validateAttachmentSelectionCount,
} from "@/lib/leave-attachment-upload";
import { formatAttendanceDate } from "../attendance/format";
import {
  deleteLeaveAttachmentApi,
  leaveAttachmentUrl,
  updateLeaveDecisionApi,
  updateLeaveGroupDecisionApi,
  uploadLeaveAttachmentsApi,
  verifyLeaveApi,
} from "./api";

interface LeaveDetailDialogProps {
  leave: LeaveRequestRecord | null;
  canManage: boolean;
  onPreviewAttachment: (attachment: LeaveAttachment, leave: LeaveRequestRecord) => void;
  onClose: () => void;
}

export function LeaveDetailDialog({
  leave,
  canManage,
  onPreviewAttachment,
  onClose,
}: LeaveDetailDialogProps) {
  const queryClient = useQueryClient();
  const baseId = useId();

  const [verifyNote, setVerifyNote] = useState("");
  const [decisionAction, setDecisionAction] = useState<"cancel" | "shorten" | "approve">("cancel");
  const [decisionReason, setDecisionReason] = useState("");
  const [newEndDate, setNewEndDate] = useState("");
  const [applyToGroup, setApplyToGroup] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  useEffect(() => {
    if (!leave) {
      return;
    }
    setVerifyNote("");
    setDecisionReason("");
    setNewEndDate(leave.startDate);
    setApplyToGroup(false);
    setErrorMsg(null);
    if (leave.status === "rejected") {
      setDecisionAction("approve");
    } else {
      setDecisionAction("cancel");
    }
  }, [leave]);

  const invalidateAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["leaves"] }),
      queryClient.invalidateQueries({ queryKey: ["attendance"] }),
      queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
    ]);
  };

  const verifyMutation = useMutation({
    mutationFn: async (decision: "approved" | "rejected") => {
      if (!leave) {
        throw new Error("Catatan izin tidak ditemukan.");
      }
      if (decision === "rejected" && verifyNote.trim().length < 5) {
        throw new Error("Alasan penolakan minimal 5 karakter.");
      }
      return verifyLeaveApi(leave.id, {
        decision,
        ...(verifyNote.trim() ? { decisionNote: verifyNote.trim() } : {}),
      });
    },
    onSuccess: async (updated) => {
      await invalidateAll();
      toast.success(
        `Status izin ${updated.studentName} menjadi ${LEAVE_STATUS_LABELS[updated.status]}.`,
      );
      onClose();
    },
    onError: (error) => setErrorMsg(error.message),
  });

  const decisionMutation = useMutation({
    mutationFn: async () => {
      if (!leave) {
        throw new Error("Catatan izin tidak ditemukan.");
      }
      if (decisionReason.trim().length < 5) {
        throw new Error("Alasan perubahan minimal 5 karakter.");
      }
      if (applyToGroup && leave.groupId && decisionAction !== "approve") {
        const res = await updateLeaveGroupDecisionApi(leave.groupId, {
          action: decisionAction,
          reason: decisionReason.trim(),
          ...(decisionAction === "shorten" ? { newEndDate } : {}),
        });
        return { kind: "group" as const, updatedCount: res.updatedCount };
      }
      const updated = await updateLeaveDecisionApi(leave.id, {
        action: decisionAction,
        reason: decisionReason.trim(),
        ...(decisionAction === "shorten" ? { newEndDate } : {}),
      });
      return { kind: "single" as const, updated };
    },
    onSuccess: async (outcome) => {
      await invalidateAll();
      if (outcome.kind === "group") {
        toast.success(`Keputusan kelompok diperbarui untuk ${outcome.updatedCount} siswa.`);
      } else {
        toast.success(
          `Status izin ${outcome.updated.studentName} menjadi ${LEAVE_STATUS_LABELS[outcome.updated.status]}.`,
        );
      }
      onClose();
    },
    onError: (error) => setErrorMsg(error.message),
  });

  const deleteAttachmentMutation = useMutation({
    mutationFn: (attachmentId: string) => deleteLeaveAttachmentApi(attachmentId),
    onSuccess: async () => {
      await invalidateAll();
      toast.success("Lampiran sudah dihapus.");
      onClose();
    },
    onError: (error) => setErrorMsg(error.message),
  });

  const handleUploadMore = async (fileList: FileList | null) => {
    if (!leave || !fileList || fileList.length === 0) {
      return;
    }
    const incoming = Array.from(fileList);
    const countError = validateAttachmentSelectionCount(leave.attachments.length, incoming.length);
    if (countError) {
      setErrorMsg(countError);
      return;
    }
    setErrorMsg(null);
    setUploading(true);
    try {
      const prepared: File[] = [];
      for (const file of incoming) {
        prepared.push(await prepareLeaveAttachmentFile(file));
      }
      await uploadLeaveAttachmentsApi({ kind: "leave", id: leave.id }, prepared);
      await invalidateAll();
      toast.success("Lampiran sudah ditambahkan.");
      onClose();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "Lampiran gagal diunggah.");
    } finally {
      setUploading(false);
    }
  };

  const busy =
    verifyMutation.isPending ||
    decisionMutation.isPending ||
    deleteAttachmentMutation.isPending ||
    uploading;

  const allAttachments = leave
    ? [
        ...leave.attachments.map((att) => ({ ...att, isShared: false })),
        ...(leave.groupAttachments ?? []).map((att) => ({ ...att, isShared: true })),
      ]
    : [];

  return (
    <AppModal
      open={leave !== null}
      title={leave ? `${LEAVE_TYPE_LABELS[leave.type]}: ${leave.studentName}` : "Detail izin"}
      locked={busy}
      onClose={onClose}
      footer={
        <Button variant="outline" disabled={busy} onClick={onClose}>
          Tutup
        </Button>
      }
    >
      {leave ? (
        <div className="space-y-6">
          {errorMsg ? <Notice kind="error" title={errorMsg} /> : null}

          <div className="type-body space-y-1">
            <p className="type-item">
              Kelas {leave.className}, NISN {leave.nisn}
            </p>
            <p>
              {leave.startDate === leave.endDate
                ? formatAttendanceDate(leave.startDate)
                : `${formatAttendanceDate(leave.startDate)} sampai ${formatAttendanceDate(leave.endDate)}`}
            </p>
            <p className="text-muted-foreground">Status: {LEAVE_STATUS_LABELS[leave.status]}</p>
            <p>{leave.description}</p>
            {leave.decisionNote ? (
              <p className="type-help text-muted-foreground">
                Catatan keputusan: {leave.decisionNote}
              </p>
            ) : null}
          </div>

          <section aria-labelledby={`${baseId}-att-heading`} className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 id={`${baseId}-att-heading`} className="type-item">
                Lampiran ({allAttachments.length})
              </h3>
              {canManage && leave.attachments.length < LEAVE_MAX_ATTACHMENTS ? (
                <FilePickerButton
                  id={`${baseId}-add-att`}
                  label={uploading ? "Mengunggah…" : "Tambah lampiran"}
                  accept={LEAVE_ATTACHMENT_ACCEPT}
                  multiple
                  disabled={busy}
                  onFiles={(files) => void handleUploadMore(files)}
                />
              ) : null}
            </div>
            {allAttachments.length === 0 ? (
              <p className="type-help text-muted-foreground">Belum ada lampiran surat.</p>
            ) : (
              <ul className="divide-y divide-border border-y border-border">
                {allAttachments.map((att) => (
                  <li
                    key={att.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <div className="min-w-0">
                      <p className="type-body truncate">{att.originalName}</p>
                      <p className="type-help text-muted-foreground">
                        {formatFileSize(att.sizeBytes)}
                        {att.isShared ? ", lampiran bersama" : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => onPreviewAttachment(att, leave)}
                      >
                        <ViewIcon aria-hidden="true" />
                        Lihat
                      </Button>
                      <Button asChild variant="ghost" size="sm">
                        <a href={leaveAttachmentUrl(att.id, true)} download={att.originalName}>
                          <Download04Icon aria-hidden="true" />
                          Unduh
                        </a>
                      </Button>
                      {canManage ? (
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busy}
                          aria-label={`Hapus lampiran ${att.originalName}`}
                          onClick={() => deleteAttachmentMutation.mutate(att.id)}
                        >
                          <Delete02Icon aria-hidden="true" />
                          Hapus
                        </Button>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {canManage && leave.status === "pending" ? (
            <section
              aria-labelledby={`${baseId}-verify-heading`}
              className="space-y-4 border-t border-border pt-4"
            >
              <h3 id={`${baseId}-verify-heading`} className="type-item">
                Verifikasi catatan izin
              </h3>
              <TextareaField
                id={`${baseId}-verify-note`}
                label="Catatan verifikasi"
                helperText="Wajib 5 hingga 500 karakter jika menolak."
                rows={2}
                maxLength={500}
                value={verifyNote}
                disabled={busy}
                onChange={(event) => setVerifyNote(event.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="default"
                  disabled={busy}
                  onClick={() => {
                    setErrorMsg(null);
                    verifyMutation.mutate("approved");
                  }}
                >
                  Setujui
                </Button>
                <Button
                  variant="destructive"
                  disabled={busy}
                  onClick={() => {
                    setErrorMsg(null);
                    verifyMutation.mutate("rejected");
                  }}
                >
                  Tolak
                </Button>
              </div>
            </section>
          ) : null}

          {canManage && (leave.status === "approved" || leave.status === "rejected") ? (
            <form
              className="space-y-4 border-t border-border pt-4"
              onSubmit={(event) => {
                event.preventDefault();
                setErrorMsg(null);
                decisionMutation.mutate();
              }}
            >
              <h3 className="type-item">Ubah keputusan</h3>
              <SelectField
                id={`${baseId}-decision-action`}
                label="Tindakan"
                value={decisionAction}
                disabled={busy}
                onChange={(event) =>
                  setDecisionAction(event.target.value as "cancel" | "shorten" | "approve")
                }
              >
                {leave.status === "approved" ? (
                  <>
                    <option value="cancel">Batalkan izin</option>
                    {leave.startDate < leave.endDate ? (
                      <option value="shorten">Persingkat tanggal</option>
                    ) : null}
                  </>
                ) : (
                  <option value="approve">Ubah menjadi disetujui</option>
                )}
              </SelectField>

              {decisionAction === "shorten" ? (
                <TextField
                  id={`${baseId}-new-end`}
                  label="Tanggal selesai baru"
                  type="date"
                  min={leave.startDate}
                  max={leave.endDate}
                  value={newEndDate}
                  disabled={busy}
                  onChange={(event) => setNewEndDate(event.target.value)}
                />
              ) : null}

              {leave.groupId && decisionAction !== "approve" ? (
                <CheckboxField
                  id={`${baseId}-apply-group`}
                  label="Terapkan ke seluruh kelompok Dispensasi ini"
                  checked={applyToGroup}
                  disabled={busy}
                  onCheckedChange={setApplyToGroup}
                />
              ) : null}

              <TextareaField
                id={`${baseId}-decision-reason`}
                label="Alasan perubahan"
                helperText="5 hingga 500 karakter"
                rows={2}
                maxLength={500}
                value={decisionReason}
                disabled={busy}
                onChange={(event) => setDecisionReason(event.target.value)}
              />
              <Button
                type="submit"
                variant={decisionAction === "cancel" ? "destructive" : "default"}
                disabled={busy}
              >
                {decisionMutation.isPending ? "Menyimpan…" : "Simpan keputusan"}
              </Button>
            </form>
          ) : null}

          <section
            aria-labelledby={`${baseId}-history-heading`}
            className="space-y-2 border-t border-border pt-4"
          >
            <h3 id={`${baseId}-history-heading`} className="type-item">
              Riwayat perubahan
            </h3>
            <ul className="space-y-2">
              {leave.history.map((event) => (
                <li key={event.id} className="type-help text-muted-foreground">
                  <span className="text-foreground">
                    {LEAVE_HISTORY_ACTION_LABELS[event.action]}
                  </span>{" "}
                  oleh {event.actorName}
                  {event.note ? `: ${event.note}` : ""}
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}
    </AppModal>
  );
}
