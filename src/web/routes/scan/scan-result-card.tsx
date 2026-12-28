import ErrorFilled from "@carbon/icons-react/es/ErrorFilled";
import Renew from "@carbon/icons-react/es/Renew";
import WarningAltFilled from "@carbon/icons-react/es/WarningAltFilled";
import { Button, InlineLoading } from "@carbon/react";
import type { AttendanceEntryRecord } from "@shared/attendance";
import type { ReactNode } from "react";
import { AttendanceStatus } from "@/components/attendance-status";
import { StudentPhoto } from "@/components/student-photo";
import { cn } from "@/lib/utils";
import {
  formatSchoolTime,
  type PendingAttendanceSubmission,
  type ScanFeedbackState,
} from "./types";

interface ScanResultCardProps {
  feedback: ScanFeedbackState;
  isRetrying: boolean;
  onRetry: (submission: PendingAttendanceSubmission) => void;
}

function tintClassName(feedback: ScanFeedbackState): string {
  switch (feedback.kind) {
    case "recorded":
      return feedback.entry.status === "late" ? "bg-status-late-tint" : "bg-status-present-tint";
    case "rejected":
      return "bg-status-reject-tint";
    case "unconfirmed_network":
      return "bg-status-late-tint";
    default:
      return "bg-surface";
  }
}

/** Nama, kelas, dan status selalu paling besar, supaya terbaca dari antrean (D-43). */
function StudentResult({ entry, children }: { entry: AttendanceEntryRecord; children: ReactNode }) {
  return (
    <>
      <div className="flex items-start gap-4">
        <StudentPhoto
          studentId={entry.studentId}
          name={entry.studentName}
          size="scan"
          loadWithoutStamp
          hideWhenMissing
        />
        <div className="min-w-0 space-y-2">
          <h2 className="type-student wrap-break-word">{entry.studentName}</h2>
          <p className="type-section">Kelas {entry.className}</p>
        </div>
      </div>
      <div className="type-section flex flex-wrap items-center gap-x-6 gap-y-2">
        <AttendanceStatus status={entry.status} className="font-semibold" />
        <span className="tabular-nums">{formatSchoolTime(entry.arrivalTime)}</span>
      </div>
      {children}
    </>
  );
}

export function ScanResultCard({ feedback, isRetrying, onRetry }: ScanResultCardProps) {
  return (
    <section
      aria-label="Hasil pencatatan terakhir"
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={cn("space-y-4 p-4 lg:p-6", tintClassName(feedback))}
    >
      {feedback.kind === "idle" ? (
        <>
          <h2 className="type-section">Siap memindai</h2>
          <p className="type-body text-muted-foreground">
            Nama, kelas, dan status siswa tampil di sini.
          </p>
        </>
      ) : null}

      {feedback.kind === "submitting" ? (
        <>
          <h2 className="type-section tabular-nums">NISN {feedback.submission.nisn}</h2>
          <InlineLoading description="Menyimpan kedatangan…" iconDescription="Memuat" />
        </>
      ) : null}

      {feedback.kind === "recorded" ? (
        <StudentResult entry={feedback.entry}>
          {feedback.entry.reason ? (
            <p className="type-body">Alasan: {feedback.entry.reason}</p>
          ) : null}
          {feedback.localSaved ? (
            <p className="type-help text-muted-foreground">
              {feedback.localSaved === "queued"
                ? "Tersimpan di perangkat. Menunggu koneksi internet."
                : "Tersimpan di perangkat, sedang dikirim."}
            </p>
          ) : null}
        </StudentResult>
      ) : null}

      {feedback.kind === "already_recorded" ? (
        <StudentResult entry={feedback.entry}>
          <p className="type-body">
            Siswa ini sudah tercatat hari ini. Catatan pertama tidak berubah.
          </p>
        </StudentResult>
      ) : null}

      {feedback.kind === "rejected" ? (
        <>
          <p className="type-item flex items-center gap-2">
            <ErrorFilled size={20} aria-hidden="true" className="shrink-0 text-status-reject" />
            Tidak tercatat
          </p>
          <h2 className="type-section">{feedback.message}</h2>
          {feedback.rawValue.length > 0 ? (
            <p className="type-body break-all tabular-nums">
              Data terbaca: {feedback.rawValue.slice(0, 64)}
            </p>
          ) : null}
        </>
      ) : null}

      {feedback.kind === "unconfirmed_network" ? (
        <>
          <p className="type-item flex items-center gap-2">
            <WarningAltFilled size={20} aria-hidden="true" className="shrink-0 text-status-late" />
            Belum pasti tersimpan
          </p>
          <h2 className="type-section tabular-nums">NISN {feedback.submission.nisn}</h2>
          <p className="type-body">{feedback.detail}</p>
          <Button
            kind="tertiary"
            renderIcon={Renew}
            disabled={isRetrying}
            onClick={() => onRetry(feedback.submission)}
          >
            {isRetrying ? "Mengirim ulang…" : "Coba lagi"}
          </Button>
        </>
      ) : null}
    </section>
  );
}
