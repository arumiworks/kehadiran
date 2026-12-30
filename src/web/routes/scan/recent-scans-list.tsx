import { ATTENDANCE_SOURCE_LABELS, type AttendanceEntryRecord } from "@shared/attendance";
import { useId, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { AttendanceStatus } from "@/components/attendance-status";
import { TextareaField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { cancelManualArrival } from "../attendance/api";
import { formatSchoolTime } from "./types";

interface RecentScansListProps {
  entries: readonly AttendanceEntryRecord[];
  todayDateKey?: string;
  currentStaffUid?: string;
  isAdmin?: boolean;
  isDutyTeacher?: boolean;
  onManualCancelled?: (entry: AttendanceEntryRecord) => void;
  className?: string;
}

function canCancelManualEntry(
  entry: AttendanceEntryRecord,
  options: {
    todayDateKey?: string;
    currentStaffUid?: string;
    isAdmin?: boolean;
    isDutyTeacher?: boolean;
  },
): boolean {
  const activeManual =
    entry.manualEvent && !entry.manualEvent.cancelledAt
      ? entry.manualEvent
      : entry.source === "manual"
        ? { actorUid: entry.recordedBy }
        : null;
  if (!activeManual) {
    return false;
  }
  if (options.isAdmin) {
    return true;
  }
  return Boolean(
    options.isDutyTeacher &&
      options.todayDateKey &&
      entry.dateKey === options.todayDateKey &&
      options.currentStaffUid &&
      activeManual.actorUid === options.currentStaffUid,
  );
}

export function RecentScansList({
  entries,
  todayDateKey,
  currentStaffUid,
  isAdmin,
  isDutyTeacher,
  onManualCancelled,
  className,
}: RecentScansListProps) {
  const headingId = useId();
  const reasonId = useId();
  const [cancelTarget, setCancelTarget] = useState<AttendanceEntryRecord | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);

  const openCancel = (entry: AttendanceEntryRecord) => {
    setCancelTarget(entry);
    setCancelReason("");
    setCancelError(null);
  };

  const closeCancel = () => {
    if (cancelBusy) {
      return;
    }
    setCancelTarget(null);
    setCancelReason("");
    setCancelError(null);
  };

  const handleConfirmCancel = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!cancelTarget) {
      return;
    }
    const trimmed = cancelReason.trim();
    if (trimmed.length < 5) {
      setCancelError("Alasan pembatalan wajib diisi minimal 5 karakter.");
      return;
    }
    setCancelBusy(true);
    setCancelError(null);
    try {
      await cancelManualArrival({
        dateKey: cancelTarget.dateKey,
        studentId: cancelTarget.studentId,
        reason: trimmed,
      });
      toast.success(`Input manual ${cancelTarget.studentName} dibatalkan.`);
      const cancelled = cancelTarget;
      setCancelTarget(null);
      setCancelReason("");
      onManualCancelled?.(cancelled);
    } catch (error) {
      setCancelError(
        error instanceof Error ? error.message : "Input manual gagal dibatalkan. Coba lagi.",
      );
    } finally {
      setCancelBusy(false);
    }
  };

  return (
    <section aria-labelledby={headingId} className={cn("space-y-4", className)}>
      <h2 id={headingId} className="type-section">
        Kedatangan terbaru
      </h2>

      {entries.length === 0 ? (
        <p className="type-body text-muted-foreground">Belum ada kedatangan hari ini.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {entries.map((entry) => {
            const cancellable = canCancelManualEntry(entry, {
              todayDateKey,
              currentStaffUid,
              isAdmin,
              isDutyTeacher,
            });
            return (
              <li key={entry.id} className="flex items-start justify-between gap-4 py-3">
                <div className="min-w-0 space-y-1">
                  <p className="type-item truncate">{entry.studentName}</p>
                  <p className="type-body text-muted-foreground">Kelas {entry.className}</p>
                  {entry.source !== "qr_scan" && entry.reason ? (
                    <p className="type-help line-clamp-2 text-muted-foreground">
                      {ATTENDANCE_SOURCE_LABELS[entry.source]}: {entry.reason}
                    </p>
                  ) : null}
                  {entry.hasLeaveScanConflict ? (
                    <p className="type-help text-status-late">
                      Perlu diperiksa: ada izin dan scan masuk
                    </p>
                  ) : null}
                </div>
                <div className="type-body flex shrink-0 flex-col items-end gap-2">
                  <AttendanceStatus status={entry.status} />
                  {entry.arrivalTime ? (
                    <span className="tabular-nums">{formatSchoolTime(entry.arrivalTime)}</span>
                  ) : null}
                  {cancellable ? (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Batalkan input manual ${entry.studentName}`}
                      onClick={() => openCancel(entry)}
                    >
                      Batalkan
                    </Button>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <AppModal
        open={cancelTarget !== null}
        title="Batalkan input manual"
        locked={cancelBusy}
        onClose={closeCancel}
        footer={
          <>
            <Button variant="outline" disabled={cancelBusy} onClick={closeCancel}>
              Kembali
            </Button>
            <Button type="submit" form={`${reasonId}-form`} disabled={cancelBusy}>
              {cancelBusy ? "Membatalkan…" : "Konfirmasi batal"}
            </Button>
          </>
        }
      >
        {cancelTarget ? (
          <form
            id={`${reasonId}-form`}
            className="space-y-4"
            noValidate
            onSubmit={(event) => void handleConfirmCancel(event)}
          >
            <p className="type-body">
              Anda akan membatalkan input manual untuk{" "}
              <span className="font-semibold">{cancelTarget.studentName}</span> (kelas{" "}
              {cancelTarget.className}). Riwayat pembatalan tetap tersimpan.
            </p>
            {cancelError ? <Notice kind="error" title={cancelError} /> : null}
            <TextareaField
              id={reasonId}
              label="Alasan pembatalan"
              helperText="Wajib diisi minimal 5 karakter (maksimal 255 karakter)"
              rows={3}
              maxLength={255}
              disabled={cancelBusy}
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
            />
          </form>
        ) : null}
      </AppModal>
    </section>
  );
}
