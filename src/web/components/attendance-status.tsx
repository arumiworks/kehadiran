import CheckmarkFilled from "@carbon/icons-react/es/CheckmarkFilled";
import CircleDash from "@carbon/icons-react/es/CircleDash";
import Document from "@carbon/icons-react/es/Document";
import ErrorFilled from "@carbon/icons-react/es/ErrorFilled";
import HealthCross from "@carbon/icons-react/es/HealthCross";
import TimeFilled from "@carbon/icons-react/es/TimeFilled";
import { ATTENDANCE_STATUS_LABELS } from "@shared/attendance";
import type { AttendanceStatus as Status } from "@shared/domain";
import { cn } from "@/lib/utils";

const STATUS_LOOK = {
  present: { icon: CheckmarkFilled, colour: "text-status-present" },
  late: { icon: TimeFilled, colour: "text-status-late" },
  excused: { icon: Document, colour: "text-status-excused" },
  sick: { icon: HealthCross, colour: "text-status-sick" },
  absent: { icon: ErrorFilled, colour: "text-status-reject" },
} as const satisfies Record<Status, { icon: typeof CheckmarkFilled; colour: string }>;

interface AttendanceStatusProps {
  /** `null` berarti siswa belum punya catatan pada tanggal itu. */
  status: Status | null;
  className?: string;
}

/** Ikon dan teks bersama-sama, supaya status tidak dibedakan oleh warna saja. */
export function AttendanceStatus({ status, className }: AttendanceStatusProps) {
  const look = status ? STATUS_LOOK[status] : { icon: CircleDash, colour: "text-muted-foreground" };
  const Icon = look.icon;

  return (
    <span className={cn("inline-flex items-center gap-2 text-foreground", className)}>
      <Icon size={16} aria-hidden="true" className={cn("shrink-0", look.colour)} />
      {status ? ATTENDANCE_STATUS_LABELS[status] : "Belum ada catatan"}
    </span>
  );
}
