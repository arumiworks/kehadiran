import { ATTENDANCE_STATUS_LABELS } from "@shared/attendance";
import type { AttendanceStatus as Status } from "@shared/domain";
import {
  type AppIcon,
  Award01Icon,
  CancelCircleIcon,
  Cardiogram02Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  File02Icon,
  MoreHorizontalCircle02Icon,
} from "@/components/icons";
import { cn } from "@/lib/utils";

const STATUS_LOOK = {
  present: { icon: CheckmarkCircle02Icon, colour: "text-status-present" },
  late: { icon: Clock01Icon, colour: "text-status-late" },
  excused: { icon: File02Icon, colour: "text-status-excused" },
  sick: { icon: Cardiogram02Icon, colour: "text-status-sick" },
  dispensasi: { icon: Award01Icon, colour: "text-status-dispensasi" },
  absent: { icon: CancelCircleIcon, colour: "text-status-reject" },
} as const satisfies Record<Status, { icon: AppIcon; colour: string }>;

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
    : { icon: MoreHorizontalCircle02Icon, colour: "text-muted-foreground" };
  const Icon = look.icon;

  return (
    <span className={cn("inline-flex items-center gap-2 text-foreground", className)}>
      <Icon aria-hidden="true" className={cn("size-4 shrink-0", look.colour)} />
      {status ? ATTENDANCE_STATUS_LABELS[status] : (pendingLabel ?? "Belum ada catatan")}
    </span>
  );
}
