import { type ActivityLogActorOption, getActivityActionLabel } from "@shared/logs";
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
import { fetchActivityLogs } from "./logs-api";

const METADATA_LABELS: Record<string, string> = {
  kind: "Jenis",
  filename: "Berkas",
  fromDate: "Mulai",
  toDate: "Akhir",
  dateKey: "Tanggal",
  classId: "Kelas",
  studentId: "Siswa",
  rowCount: "Baris",
  reason: "Alasan",
  status: "Status",
};

const SECRET_KEY_PATTERN =
  /token|secret|password|credential|authorization|cookie|privatekey|apikey/i;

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

function formatMetadata(metadata: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(metadata)) {
    if (SECRET_KEY_PATTERN.test(key) || value === null || value === undefined || value === "") {
      continue;
    }
    const label = METADATA_LABELS[key] ?? key;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
      parts.push(`${label}: ${String(value)}`);
    }
    if (parts.length >= 6) {
      break;
    }
  }
  return parts.length > 0 ? parts.join(", ") : "-";
}

interface ActivityLogsTabProps {
  timeZone: string;
}

export function ActivityLogsTab({ timeZone }: ActivityLogsTabProps) {
  const baseId = useId();
  const [action, setAction] = useState("all");
  const [actorUid, setActorUid] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [knownActions, setKnownActions] = useState<string[]>([]);
  const [knownActors, setKnownActors] = useState<ActivityLogActorOption[]>([]);

  const currentCursor = cursorStack[cursorStack.length - 1];
  const hasInvalidRange = Boolean(fromDate && toDate && fromDate > toDate);

  const logsQuery = useQuery({
    queryKey: [
      "admin",
      "logs",
      "activity",
      {
        action,
        actorUid,
        fromDate,
        toDate,
        cursor: currentCursor ?? null,
      },
    ],
    enabled: !hasInvalidRange,
    queryFn: () =>
      fetchActivityLogs({
        ...(action !== "all" ? { action } : {}),
        ...(actorUid !== "all" ? { actorUid } : {}),
        ...(fromDate ? { fromDate } : {}),
        ...(toDate ? { toDate } : {}),
        ...(currentCursor ? { cursor: currentCursor } : {}),
        limit: "25",
      }),
  });

  useEffect(() => {
    if (logsQuery.data) {
      setKnownActions(logsQuery.data.availableActions);
      setKnownActors(logsQuery.data.availableActors);
    }
  }, [logsQuery.data]);

  const items = logsQuery.data?.items ?? [];
  const nextCursor = logsQuery.data?.nextCursor ?? null;
  const hasActiveFilters =
    action !== "all" || actorUid !== "all" || Boolean(fromDate) || Boolean(toDate);

  const resetFilters = () => {
    setAction("all");
    setActorUid("all");
    setFromDate("");
    setToDate("");
    setCursorStack([]);
  };

  return (
    <div className="space-y-6">
      <search
        aria-label="Filter log aktivitas"
        className="grid grid-cols-2 items-end gap-4 lg:grid-cols-5"
      >
        <SelectField
          id={`${baseId}-action`}
          name="action"
          label="Aktivitas"
          value={action}
          onChange={(event) => {
            setAction(event.target.value);
            setCursorStack([]);
          }}
        >
          <option value="all">Semua aktivitas</option>
          {knownActions.map((item) => (
            <option key={item} value={item}>
              {getActivityActionLabel(item)}
            </option>
          ))}
        </SelectField>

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
        <TableSkeleton columnCount={5} rowCount={6} aria-label="Memuat log aktivitas" />
      ) : null}

      {logsQuery.isError ? (
        <Notice
          kind="error"
          title="Log aktivitas gagal dimuat"
          retry={{ busy: logsQuery.isFetching, onClick: () => void logsQuery.refetch() }}
        >
          {logsQuery.error.message}
        </Notice>
      ) : null}

      {logsQuery.isSuccess ? (
        items.length === 0 ? (
          <EmptyState title="Belum ada log aktivitas">
            {hasActiveFilters
              ? "Tidak ada catatan yang cocok. Ubah atau hapus filter."
              : "Perubahan pengaturan, izin, koreksi, dan ekspor laporan akan tercatat di sini."}
          </EmptyState>
        ) : (
          <section aria-label="Daftar log aktivitas" className="space-y-4">
            <p className="type-help text-muted-foreground tabular-nums">
              {logsQuery.data.totalCount} catatan ditemukan.
            </p>

            <ul className="divide-y divide-border border-y border-border md:hidden">
              {items.map((item) => (
                <li key={item.id} className="space-y-1.5 py-4">
                  <div className="flex items-start justify-between gap-4">
                    <p className="type-item">{item.actionLabel}</p>
                    <p className="type-help shrink-0 text-muted-foreground tabular-nums">
                      {formatTimestamp(item.createdAt, timeZone)}
                    </p>
                  </div>
                  <p className="type-body text-foreground">{item.actorName}</p>
                  <p className="type-help text-muted-foreground">
                    Target: {item.targetType} ({item.targetId})
                  </p>
                  <p className="type-help text-muted-foreground">{formatMetadata(item.metadata)}</p>
                </li>
              ))}
            </ul>

            <div className="hidden md:block">
              <Table aria-label="Log aktivitas" className="tabular-nums">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Waktu</TableHead>
                    <TableHead>Aktivitas</TableHead>
                    <TableHead>Pelaku</TableHead>
                    <TableHead>Target</TableHead>
                    <TableHead>Rincian</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell className="whitespace-nowrap">
                        {formatTimestamp(item.createdAt, timeZone)}
                      </TableCell>
                      <TableCell>{item.actionLabel}</TableCell>
                      <TableCell>{item.actorName}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        {item.targetType}: {item.targetId}
                      </TableCell>
                      <TableCell>{formatMetadata(item.metadata)}</TableCell>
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
