import {
  LEAVE_STATUS_LABELS,
  LEAVE_STATUSES,
  LEAVE_TYPE_LABELS,
  LEAVE_TYPES,
  type LeaveAttachment,
  type LeaveRequestRecord,
  type LeaveStatus,
  type LeaveType,
} from "@shared/leaves";
import { rowNumberForIndex } from "@shared/row-numbers";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { CursorPagination } from "@/components/cursor-pagination";
import { EmptyState } from "@/components/empty-state";
import { SelectField, TextField } from "@/components/form-fields";
import { Add01Icon } from "@/components/icons";
import { Notice } from "@/components/notice";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TableSkeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { MePayload } from "@/lib/auth";
import { formatAttendanceDate } from "./attendance/format";
import { fetchLeaveOptions, fetchLeaves } from "./leaves/api";
import { AttachmentViewerModal } from "./leaves/attachment-viewer-modal";
import { BulkDispensasiTab } from "./leaves/bulk-dispensasi-tab";
import { CreateLeaveDialog } from "./leaves/create-leave-dialog";
import { LeaveDetailDialog } from "./leaves/leave-detail-dialog";

type LeavesTab = "all" | "pending" | "bulk";

type ActiveModalState =
  | { kind: "none" }
  | { kind: "create" }
  | { kind: "detail"; leave: LeaveRequestRecord }
  | { kind: "attachment"; attachment: LeaveAttachment; returnToLeave: LeaveRequestRecord };

function formatLeaveRange(startDate: string, endDate: string): string {
  if (startDate === endDate) {
    return formatAttendanceDate(startDate);
  }
  return `${formatAttendanceDate(startDate)} sampai ${formatAttendanceDate(endDate)}`;
}

export function LeavesPage({ session: _session }: { session: MePayload }) {
  const baseId = useId();
  const [tab, setTab] = useState<LeavesTab>("all");
  const [typeFilter, setTypeFilter] = useState<"all" | LeaveType>("all");
  const [statusFilter, setStatusFilter] = useState<"all" | LeaveStatus>("all");
  const [classFilter, setClassFilter] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [activeModal, setActiveModal] = useState<ActiveModalState>({ kind: "none" });

  const currentCursor = cursorStack[cursorStack.length - 1];
  const effectiveStatus: "all" | LeaveStatus = tab === "pending" ? "pending" : statusFilter;

  const optionsQuery = useQuery({
    queryKey: ["leaves", "options"],
    queryFn: fetchLeaveOptions,
  });

  const leavesQuery = useQuery({
    queryKey: [
      "leaves",
      "list",
      {
        status: effectiveStatus,
        type: typeFilter,
        classId: classFilter,
        from: fromDate,
        to: toDate,
        cursor: currentCursor ?? null,
      },
    ],
    queryFn: () =>
      fetchLeaves({
        status: effectiveStatus,
        type: typeFilter,
        ...(classFilter !== "all" ? { classId: classFilter } : {}),
        ...(fromDate ? { from: fromDate } : {}),
        ...(toDate ? { to: toDate } : {}),
        ...(currentCursor ? { cursor: currentCursor } : {}),
        limit: "25",
      }),
    enabled: tab !== "bulk",
  });

  const canManage = leavesQuery.data?.canManage ?? optionsQuery.data?.canManage ?? false;
  const visibleClasses =
    leavesQuery.data?.visibleClasses ??
    optionsQuery.data?.visibleClasses.map((cls) => ({
      classId: cls.classId,
      className: cls.className,
    })) ??
    [];
  const leaves = leavesQuery.data?.leaves ?? [];
  const pendingCount = leavesQuery.data?.pendingCount ?? 0;
  const nextCursor = leavesQuery.data?.nextCursor ?? null;
  const currentPage = cursorStack.length + 1;

  const hasFilters =
    typeFilter !== "all" ||
    (tab === "all" && statusFilter !== "all") ||
    classFilter !== "all" ||
    fromDate.length > 0 ||
    toDate.length > 0;

  const resetFilters = () => {
    setTypeFilter("all");
    setStatusFilter("all");
    setClassFilter("all");
    setFromDate("");
    setToDate("");
    setCursorStack([]);
  };

  const renderListContent = (scopeTab: "all" | "pending") => (
    <div className="space-y-6">
      <search
        aria-label="Filter daftar izin"
        className="grid grid-cols-2 items-end gap-4 lg:grid-cols-6"
      >
        <SelectField
          id={`${baseId}-${scopeTab}-type`}
          label="Jenis"
          value={typeFilter}
          onChange={(event) => {
            setTypeFilter(event.target.value as "all" | LeaveType);
            setCursorStack([]);
          }}
        >
          <option value="all">Semua jenis</option>
          {LEAVE_TYPES.map((type) => (
            <option key={type} value={type}>
              {LEAVE_TYPE_LABELS[type]}
            </option>
          ))}
        </SelectField>
        {scopeTab === "all" ? (
          <SelectField
            id={`${baseId}-${scopeTab}-status`}
            label="Status"
            value={statusFilter}
            onChange={(event) => {
              setStatusFilter(event.target.value as "all" | LeaveStatus);
              setCursorStack([]);
            }}
          >
            <option value="all">Semua status</option>
            {LEAVE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {LEAVE_STATUS_LABELS[status]}
              </option>
            ))}
          </SelectField>
        ) : null}
        <SelectField
          id={`${baseId}-${scopeTab}-class`}
          label="Kelas"
          value={classFilter}
          onChange={(event) => {
            setClassFilter(event.target.value);
            setCursorStack([]);
          }}
        >
          <option value="all">Semua kelas</option>
          {visibleClasses.map((cls) => (
            <option key={cls.classId} value={cls.classId}>
              {cls.className}
            </option>
          ))}
        </SelectField>
        <TextField
          id={`${baseId}-${scopeTab}-from`}
          label="Dari tanggal"
          type="date"
          value={fromDate}
          onChange={(event) => {
            setFromDate(event.target.value);
            setCursorStack([]);
          }}
        />
        <TextField
          id={`${baseId}-${scopeTab}-to`}
          label="Sampai tanggal"
          type="date"
          value={toDate}
          onChange={(event) => {
            setToDate(event.target.value);
            setCursorStack([]);
          }}
        />
        {hasFilters ? (
          <Button variant="ghost" className="justify-self-start" onClick={resetFilters}>
            Hapus filter
          </Button>
        ) : null}
      </search>

      {leavesQuery.isPending ? (
        <TableSkeleton columnCount={6} rowCount={6} aria-label="Memuat daftar izin" />
      ) : null}

      {leavesQuery.isError ? (
        <Notice
          kind="error"
          title="Daftar izin gagal dimuat"
          retry={{ busy: leavesQuery.isFetching, onClick: () => void leavesQuery.refetch() }}
        >
          {leavesQuery.error.message}
        </Notice>
      ) : null}

      {leavesQuery.isSuccess && leaves.length === 0 ? (
        <EmptyState
          title={
            scopeTab === "pending"
              ? "Tidak ada izin yang menunggu verifikasi"
              : "Belum ada catatan izin"
          }
          actions={
            canManage && scopeTab !== "pending" ? (
              <Button variant="outline" onClick={() => setActiveModal({ kind: "create" })}>
                <Add01Icon aria-hidden="true" />
                Catat izin
              </Button>
            ) : undefined
          }
        >
          {hasFilters
            ? "Ubah atau hapus filter untuk melihat catatan lainnya."
            : "Catat izin, sakit, atau Dispensasi siswa agar arsip sekolah tetap rapi."}
        </EmptyState>
      ) : null}

      {leavesQuery.isSuccess && leaves.length > 0 ? (
        <section aria-label="Daftar catatan izin" className="space-y-4">
          <div className="space-y-3 md:hidden">
            <ul className="divide-y divide-border border-y border-border">
              {leaves.map((leave, index) => (
                <li key={leave.id} className="space-y-2 py-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="type-item tabular-nums">
                        {rowNumberForIndex(index, currentPage, 25)}. {leave.studentName}
                      </p>
                      <p className="type-body text-muted-foreground">
                        Kelas {leave.className}, {LEAVE_TYPE_LABELS[leave.type]}
                      </p>
                    </div>
                    <Badge variant={leave.status === "pending" ? "secondary" : "outline"}>
                      {LEAVE_STATUS_LABELS[leave.status]}
                    </Badge>
                  </div>
                  <p className="type-help text-muted-foreground">
                    {formatLeaveRange(leave.startDate, leave.endDate)}
                  </p>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveModal({ kind: "detail", leave })}
                  >
                    Lihat detail
                  </Button>
                </li>
              ))}
            </ul>
          </div>

          <div className="hidden md:block">
            <Table aria-label="Daftar catatan izin" wrapperClassName="border-y border-border">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12 text-right">No.</TableHead>
                  <TableHead>Siswa</TableHead>
                  <TableHead>Kelas</TableHead>
                  <TableHead>Jenis</TableHead>
                  <TableHead>Tanggal</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Tindakan</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {leaves.map((leave, index) => (
                  <TableRow key={leave.id}>
                    <TableCell className="w-12 text-right tabular-nums">
                      {rowNumberForIndex(index, currentPage, 25)}
                    </TableCell>
                    <TableCell>
                      <p className="text-foreground">{leave.studentName}</p>
                      <p className="type-help text-muted-foreground tabular-nums">
                        NISN {leave.nisn}
                      </p>
                    </TableCell>
                    <TableCell>{leave.className}</TableCell>
                    <TableCell>{LEAVE_TYPE_LABELS[leave.type]}</TableCell>
                    <TableCell>{formatLeaveRange(leave.startDate, leave.endDate)}</TableCell>
                    <TableCell>{LEAVE_STATUS_LABELS[leave.status]}</TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Lihat detail izin ${leave.studentName}`}
                        onClick={() => setActiveModal({ kind: "detail", leave })}
                      >
                        Lihat detail
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <CursorPagination
            page={currentPage}
            hasNext={nextCursor !== null}
            busy={leavesQuery.isFetching}
            onPrevious={() => setCursorStack((prev) => prev.slice(0, -1))}
            onNext={() => {
              if (nextCursor) {
                setCursorStack((prev) => [...prev, nextCursor]);
              }
            }}
          />
        </section>
      ) : null}
    </div>
  );

  return (
    <>
      <PageHeader
        title="Izin dan Dispensasi"
        actions={
          canManage ? (
            <Button onClick={() => setActiveModal({ kind: "create" })}>
              <Add01Icon aria-hidden="true" />
              Catat izin
            </Button>
          ) : null
        }
      >
        Catatan izin, sakit, Dispensasi, dan lampiran surat siswa.
      </PageHeader>

      <Tabs
        value={tab}
        onValueChange={(value) => {
          setTab(value as LeavesTab);
          setCursorStack([]);
        }}
        className="space-y-6"
      >
        <TabsList>
          <TabsTrigger value="all">Daftar izin</TabsTrigger>
          <TabsTrigger value="pending">
            Menunggu verifikasi{pendingCount > 0 ? ` (${pendingCount})` : ""}
          </TabsTrigger>
          {canManage ? <TabsTrigger value="bulk">Dispensasi massal</TabsTrigger> : null}
        </TabsList>

        <TabsContent value="all">{tab === "all" ? renderListContent("all") : null}</TabsContent>

        <TabsContent value="pending">
          {tab === "pending" ? renderListContent("pending") : null}
        </TabsContent>

        {canManage ? (
          <TabsContent value="bulk">
            <BulkDispensasiTab options={optionsQuery.data} />
          </TabsContent>
        ) : null}
      </Tabs>

      <CreateLeaveDialog
        open={activeModal.kind === "create"}
        options={optionsQuery.data}
        onClose={() => setActiveModal({ kind: "none" })}
      />
      <LeaveDetailDialog
        leave={activeModal.kind === "detail" ? activeModal.leave : null}
        canManage={canManage}
        onPreviewAttachment={(attachment, leave) =>
          setActiveModal({ kind: "attachment", attachment, returnToLeave: leave })
        }
        onClose={() => setActiveModal({ kind: "none" })}
      />
      <AttachmentViewerModal
        attachment={activeModal.kind === "attachment" ? activeModal.attachment : null}
        onBack={
          activeModal.kind === "attachment"
            ? () => setActiveModal({ kind: "detail", leave: activeModal.returnToLeave })
            : undefined
        }
        onClose={() => setActiveModal({ kind: "none" })}
      />
    </>
  );
}
