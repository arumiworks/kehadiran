import { ATTENDANCE_SOURCE_LABELS, type AttendanceEntryRecord } from "@shared/attendance";
import { useId } from "react";
import { AttendanceStatus } from "@/components/attendance-status";
import { cn } from "@/lib/utils";
import { formatSchoolTime } from "./types";

interface RecentScansListProps {
  entries: readonly AttendanceEntryRecord[];
  className?: string;
}

export function RecentScansList({ entries, className }: RecentScansListProps) {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId} className={cn("space-y-4", className)}>
      <h2 id={headingId} className="type-section">
        Kedatangan terbaru
      </h2>

      {entries.length === 0 ? (
        <p className="type-body text-muted-foreground">Belum ada kedatangan hari ini.</p>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-start justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="type-item truncate">{entry.studentName}</p>
                <p className="type-body text-muted-foreground">Kelas {entry.className}</p>
                {entry.source !== "qr_scan" && entry.reason ? (
                  <p className="type-help line-clamp-2 text-muted-foreground">
                    {ATTENDANCE_SOURCE_LABELS[entry.source]}: {entry.reason}
                  </p>
                ) : null}
              </div>
              <div className="type-body flex shrink-0 flex-col items-end">
                <AttendanceStatus status={entry.status} />
                {entry.arrivalTime ? (
                  <span className="tabular-nums">{formatSchoolTime(entry.arrivalTime)}</span>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
