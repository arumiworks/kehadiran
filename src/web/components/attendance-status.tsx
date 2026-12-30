import { ATTENDANCE_STATUS_LABELS } from "@shared/attendance";
import type { AttendanceStatus as Status } from "@shared/domain";
import {
  Award,
  CheckCircle2,
  CircleDashed,
  Clock,
  FileText,
  HeartPulse,
  type LucideIcon,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";

const STATUS_LOOK = {
  present: { icon: CheckCircle2, colour: "text-status-present" },
  late: { icon: Clock, colour: "text-status-late" },
  excused: { icon: FileText, colour: "text-status-excused" },
  sick: { icon: HeartPulse, colour: "text-status-sick" },
  dispensasi: { icon: Award, colour: "text-status-dispensasi" },
  absent: { icon: XCircle, colour: "text-status-reject" },
} as const satisfies Record<Status, { icon: LucideIcon; colour: string }>;

interface AttendanceStatusProps {
  /** `null` berarti siswa belum punya catatan pada tanggal itu. */
  status: Status | null;
  pendingLabel?: string;
  className?: string;
}

/** Ikon dan teks bersama-sama, supaya status tidak dibedakan oleh warna saja. */
export function AttendanceStatus({ status, pendingLabel, className }: AttendanceStatusProps) {
  const look = status
    ? STATUS_LOOK[status]
    : { icon: CircleDashed, colour: "text-muted-foreground" };
  const Icon = look.icon;

  return (
    <span className={cn("inline-flex items-center gap-2 text-foreground", className)}>
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", look.colour)} />
      {status ? ATTENDANCE_STATUS_LABELS[status] : (pendingLabel ?? "Belum ada catatan")}
    </span>
  );
}
