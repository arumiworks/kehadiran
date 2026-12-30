import type { ActivityLogActorOption } from "@shared/logs";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { CursorPagination } from "@/components/cursor-pagination";
import { EmptyState } from "@/components/empty-state";
import { SelectField, TextField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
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
import { fetchAttachmentAccessLogs } from "./logs-api";

function formatTimestamp(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat("id-ID", {
    timeZone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

interface AttachmentLogsTabProps {
  timeZone: string;
}

export function AttachmentLogsTab({ timeZone }: AttachmentLogsTabProps) {
  const baseId = useId();
  const [actorUid, setActorUid] = useState("all");
  const [isDownload, setIsDownload] = useState<"all" | "true" | "false">("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [knownActors, setKnownActors] = useState<ActivityLogActorOption[]>([]);

  const currentCursor = cursorStack[cursorStack.length - 1];
  const hasInvalidRange = Boolean(fromDate && toDate && fromDate > toDate);

  const logsQuery = useQuery({
    queryKey: [
      "admin",
      "logs",
      "attachments",
      {
        actorUid,
        isDownload,
        fromDate,
        toDate,
        cursor: currentCursor ?? null,
      },
    ],
    enabled: !hasInvalidRange,
    queryFn: () =>
      fetchAttachmentAccessLogs({
        ...(actorUid !== "all" ? { actorUid } : {}),
        ...(isDownload !== "all" ? { isDownload } : {}),
        ...(fromDate ? { fromDate } : {}),
        ...(toDate ? { toDate } : {}),
        ...(currentCursor ? { cursor: currentCursor } : {}),
        limit: "25",
      }),
  });

  useEffect(() => {
    if (logsQuery.data) {
      setKnownActors(logsQuery.data.availableActors);
    }
  }, [logsQuery.data]);

  const items = logsQuery.data?.items ?? [];
  const nextCursor = logsQuery.data?.nextCursor ?? null;
  const hasActiveFilters =
    actorUid !== "all" || isDownload !== "all" || Boolean(fromDate) || Boolean(toDate);

  const resetFilters = () => {
    setActorUid("all");
    setIsDownload("all");
    setFromDate("");
    setToDate("");
    setCursorStack([]);
  };

  return (
    <div className="space-y-6">
      <search
        aria-label="Filter log akses lampiran"
        className="grid grid-cols-2 items-end gap-4 lg:grid-cols-5"
      >
        <SelectField
          id={`${baseId}-actor`}
          name="actorUid"
          label="Pelaku"
          value={actorUid}
          onChange={(event) => {
            setActorUid(event.target.value);
            setCursorStack([]);
          }}
        >
          <option value="all">Semua pelaku</option>
          {knownActors.map((actor) => (
            <option key={actor.uid} value={actor.uid}>
              {actor.name}
            </option>
          ))}
        </SelectField>

        <SelectField
          id={`${baseId}-download`}
          name="isDownload"
          label="Tindakan"
          value={isDownload}
          onChange={(event) => {
            setIsDownload(event.target.value as "all" | "true" | "false");
            setCursorStack([]);
          }}
        >
          <option value="all">Semua tindakan</option>
          <option value="false">Pratinjau</option>
          <option value="true">Unduh</option>
        </SelectField>

        <TextField
          id={`${baseId}-from`}
          name="fromDate"
          type="date"
          label="Tanggal mulai"
          value={fromDate}
          onChange={(event) => {
            setFromDate(event.target.value);
            setCursorStack([]);
          }}
        />

        <TextField
          id={`${baseId}-to`}
          name="toDate"
          type="date"
          label="Tanggal akhir"
          value={toDate}
          onChange={(event) => {
            setToDate(event.target.value);
            setCursorStack([]);
          }}
        />

        {hasActiveFilters ? (
          <Button variant="ghost" className="justify-self-start" onClick={resetFilters}>
            Hapus filter
          </Button>
        ) : null}
      </search>

      {hasInvalidRange ? (
        <Notice
          kind="error"
          title="Tanggal mulai harus sama atau lebih awal daripada tanggal akhir."
        />
      ) : null}

      {logsQuery.isPending && !hasInvalidRange ? (
        <TableSkeleton columnCount={6} rowCount={6} aria-label="Memuat log akses lampiran" />
      ) : null}

      {logsQuery.isError ? (
        <Notice
          kind="error"
          title="Log akses lampiran gagal dimuat"
          retry={{ busy: logsQuery.isFetching, onClick: () => void logsQuery.refetch() }}
        >
          {logsQuery.error.message}
        </Notice>
      ) : null}

      {logsQuery.isSuccess ? (
        items.length === 0 ? (
          <EmptyState title="Belum ada log akses lampiran">
            {hasActiveFilters
              ? "Tidak ada catatan yang cocok. Ubah atau hapus filter."
              : "Setiap staf yang melihat atau mengunduh lampiran izin akan tercatat di sini."}
          </EmptyState>
        ) : (
          <section aria-label="Daftar log akses lampiran" className="space-y-4">
            <p className="type-help text-muted-foreground tabular-nums">
              {logsQuery.data.totalCount} catatan ditemukan.
            </p>

            <ul className="divide-y divide-border border-y border-border md:hidden">
              {items.map((item) => (
                <li key={item.id} className="space-y-1.5 py-4">
                  <div className="flex items-start justify-between gap-4">
                    <p className="type-item">{item.isDownload ? "Unduh" : "Pratinjau"}</p>
                    <p className="type-help shrink-0 text-muted-foreground tabular-nums">
                      {formatTimestamp(item.createdAt, timeZone)}
                    </p>
                  </div>
                  <p className="type-body text-foreground">{item.actorName}</p>
                  <p className="type-help text-muted-foreground">
                    Siswa: {item.studentName ?? item.studentId ?? "-"}
                  </p>
                  <p className="type-help text-muted-foreground tabular-nums">
                    Lampiran: {item.attachmentId}, IP: {item.ipAddress}
                  </p>
                </li>
              ))}
            </ul>

            <div className="hidden md:block">
              <Table aria-label="Log akses lampiran" className="tabular-nums">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Waktu</TableHead>
                    <TableHead>Pelaku</TableHead>
                    <TableHead>Tindakan</TableHead>
                    <TableHead>Siswa</TableHead>
                    <TableHead>ID lampiran</TableHead>
                    <TableHead>Alamat IP</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="whitespace-nowrap">
                        {formatTimestamp(item.createdAt, timeZone)}
                      </TableCell>
                      <TableCell>{item.actorName}</TableCell>
                      <TableCell>{item.isDownload ? "Unduh" : "Pratinjau"}</TableCell>
                      <TableCell>{item.studentName ?? item.studentId ?? "-"}</TableCell>
                      <TableCell className="whitespace-nowrap">{item.attachmentId}</TableCell>
                      <TableCell className="whitespace-nowrap">{item.ipAddress}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>

            <CursorPagination
              page={cursorStack.length + 1}
              hasNext={nextCursor !== null}
              busy={logsQuery.isFetching}
              onPrevious={() => setCursorStack((prev) => prev.slice(0, -1))}
              onNext={() => {
                if (nextCursor) {
                  setCursorStack((prev) => [...prev, nextCursor]);
                }
              }}
            />
          </section>
        )
      ) : null}
    </div>
  );
}
