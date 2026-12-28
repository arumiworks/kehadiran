import DocumentPdf from "@carbon/icons-react/es/DocumentPdf";
import Image from "@carbon/icons-react/es/Image";
import TableIcon from "@carbon/icons-react/es/Table";
import { Button } from "@carbon/react";
import type { ClosedDaySummary } from "@shared/calendar";
import { canExportFlyerAllClasses, canExportKind } from "@shared/exports";
import type { AttendanceReportSortField } from "@shared/reports";
import type { SortDirection } from "@shared/students";
import { useState } from "react";
import { toast } from "@/components/toast";
import type { MePayload } from "@/lib/auth";
import { formatClosedDayFlyerReason } from "./format";
import {
  downloadFlyerJpg,
  downloadRecapPdf,
  downloadRecapXlsx,
  type ReportExportFilters,
  type ReportExportKind,
} from "./run-report-exports";

const BUSY_LABELS: Record<ReportExportKind, string> = {
  xlsx: "Menyusun Excel…",
  pdf: "Menyusun PDF…",
  flyer: "Menyusun flyer…",
};

interface ReportExportPanelProps {
  session: MePayload;
  periodMode: "single" | "range";
  dateKey: string;
  fromDate: string;
  toDate: string;
  classFilter: string;
  classLabel: string;
  sortField: AttendanceReportSortField;
  sortDir: SortDirection;
  filterError: string | null;
  exportReady: boolean;
  closedDay?: ClosedDaySummary | null;
}

export function ReportExportPanel({
  session,
  periodMode,
  dateKey,
  fromDate,
  toDate,
  classFilter,
  classLabel,
  sortField,
  sortDir,
  filterError,
  exportReady,
  closedDay = null,
}: ReportExportPanelProps) {
  const [busyKind, setBusyKind] = useState<ReportExportKind | null>(null);
  const roles = session.user.roles;
  const canRecapXlsx = canExportKind(roles, "recap_xlsx");
  const canRecapPdf = canExportKind(roles, "recap_pdf");
  const canFlyer = canExportKind(roles, "flyer_jpg");
  const flyerAllClasses = canExportFlyerAllClasses(roles);
  const flyerNeedsClass = classFilter === "all" && !flyerAllClasses;
  const flyerBlockedByRange = periodMode !== "single";
  const flyerBlockedByClosedDay = periodMode === "single" && Boolean(closedDay);
  const flyerDisabled =
    Boolean(filterError) ||
    !exportReady ||
    busyKind !== null ||
    flyerBlockedByRange ||
    flyerBlockedByClosedDay ||
    flyerNeedsClass;
  const recapDisabled = Boolean(filterError) || !exportReady || busyKind !== null;

  const filters: ReportExportFilters = {
    periodMode,
    dateKey,
    fromDate,
    toDate,
    classId: classFilter === "all" ? null : classFilter,
    classLabel,
    sort: sortField,
    dir: sortDir,
  };

  const runExport = async (kind: ReportExportKind) => {
    if (filterError) {
      toast.error(filterError);
      return;
    }
    setBusyKind(kind);
    try {
      if (kind === "xlsx") {
        await downloadRecapXlsx({ session, filters });
      } else if (kind === "pdf") {
        await downloadRecapPdf({ session, filters });
      } else {
        await downloadFlyerJpg({ session, filters });
      }
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Berkas gagal disusun. Periksa filter, lalu coba lagi.",
      );
    } finally {
      setBusyKind(null);
    }
  };

  if (!canRecapXlsx && !canRecapPdf && !canFlyer) {
    return null;
  }

  const flyerHint = !canFlyer
    ? null
    : flyerBlockedByRange
      ? "Flyer hanya bisa dibuat untuk satu tanggal."
      : flyerBlockedByClosedDay && closedDay
        ? formatClosedDayFlyerReason(closedDay)
        : flyerNeedsClass
          ? "Pilih satu kelas untuk mengunduh flyer."
          : null;

  const buttons = [
    {
      kind: "xlsx",
      show: canRecapXlsx,
      disabled: recapDisabled,
      label: "Unduh Excel",
      icon: TableIcon,
    },
    {
      kind: "pdf",
      show: canRecapPdf,
      disabled: recapDisabled,
      label: "Unduh PDF",
      icon: DocumentPdf,
    },
    { kind: "flyer", show: canFlyer, disabled: flyerDisabled, label: "Unduh flyer", icon: Image },
  ] as const;

  return (
    <section aria-label="Unduh rekap" className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {buttons
          .filter((button) => button.show)
          .map((button) => (
            <Button
              key={button.kind}
              kind="tertiary"
              renderIcon={button.icon}
              disabled={button.disabled}
              onClick={() => void runExport(button.kind)}
            >
              {busyKind === button.kind ? BUSY_LABELS[button.kind] : button.label}
            </Button>
          ))}
      </div>
      {flyerHint ? <p className="type-body text-muted-foreground">{flyerHint}</p> : null}
    </section>
  );
}
