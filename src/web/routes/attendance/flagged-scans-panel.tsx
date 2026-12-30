import type { FlaggedScanRecord } from "@shared/attendance";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { AppModal } from "@/components/app-modal";
import { TextareaField } from "@/components/form-fields";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import { resolveFlaggedScan } from "./api";
import { formatAttendanceTime } from "./format";

interface FlaggedScansPanelProps {
  items: readonly FlaggedScanRecord[];
}

function formatOffsetMinutes(offsetMs: number | null): string {
  if (offsetMs === null || !Number.isFinite(offsetMs)) {
    return "Selisih jam perangkat melebihi 2 menit";
  }
  const minutes = Math.max(1, Math.round(Math.abs(offsetMs) / 60_000));
  const direction = offsetMs > 0 ? "lebih lambat" : "lebih cepat";
  return `Jam perangkat ${minutes} menit ${direction} dari server`;
}

export function FlaggedScansPanel({ items }: FlaggedScansPanelProps) {
  const queryClient = useQueryClient();
  const headingId = useId();
  const noteId = useId();
  const [rejectTarget, setRejectTarget] = useState<FlaggedScanRecord | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [rejectError, setRejectError] = useState<string | null>(null);

  const resolveMutation = useMutation({
    mutationFn: async (input: { scanId: string; decision: "accept" | "reject"; note?: string }) =>
      resolveFlaggedScan({
        scanId: input.scanId,
        body: {
          decision: input.decision,
          ...(input.note ? { note: input.note } : {}),
        },
      }),
    onSuccess: async (resolved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["attendance", "flagged-scans"] }),
        queryClient.invalidateQueries({ queryKey: ["attendance", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["reports"] }),
        queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
      ]);
      if (resolved.status === "accepted") {
        toast.success(`Pindai ${resolved.studentName} diterima.`);
      } else {
        toast.success(`Pindai ${resolved.studentName} ditolak dan status dihitung ulang.`);
      }
      setRejectTarget(null);
      setRejectNote("");
      setRejectError(null);
    },
    onError: (error) => {
      if (rejectTarget) {
        setRejectError(error.message);
      } else {
        toast.error(error.message);
      }
    },
  });

  if (items.length === 0) {
    return null;
  }

  const handleRejectSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!rejectTarget) {
      return;
    }
    const trimmed = rejectNote.trim();
    if (trimmed.length < 5) {
      setRejectError("Alasan penolakan wajib diisi minimal 5 karakter.");
      return;
    }
    setRejectError(null);
    resolveMutation.mutate({
      scanId: rejectTarget.id,
      decision: "reject",
      note: trimmed,
    });
  };

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-4 rounded-lg border border-border bg-surface p-4"
    >
      <div className="space-y-1">
        <h2 id={headingId} className="type-section">
          Perlu diperiksa: selisih jam perangkat
        </h2>
        <p className="type-body text-muted-foreground">
          Pindai berikut disimpan sementara karena jam perangkat berbeda lebih dari 2 menit dari
          server.
        </p>
      </div>

      <ul className="divide-y divide-border border-y border-border">
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-4 py-3">
            <div className="min-w-0 space-y-1">
              <p className="type-item">
                {item.studentName}{" "}
                <span className="text-muted-foreground">(Kelas {item.className})</span>
              </p>
              <p className="type-help text-muted-foreground tabular-nums">
                Tiba {formatAttendanceTime(item.arrivalTime)}.{" "}
                {formatOffsetMinutes(item.deviceClockOffsetMs)}.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={resolveMutation.isPending}
                aria-label={`Terima pindai ${item.studentName}`}
                onClick={() => resolveMutation.mutate({ scanId: item.id, decision: "accept" })}
              >
                Terima
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={resolveMutation.isPending}
                aria-label={`Tolak pindai ${item.studentName}`}
                onClick={() => {
                  setRejectTarget(item);
                  setRejectNote("");
                  setRejectError(null);
                }}
              >
                Tolak
              </Button>
            </div>
          </li>
        ))}
      </ul>

      <AppModal
        open={rejectTarget !== null}
        title="Tolak pindai selisih jam"
        locked={resolveMutation.isPending}
        onClose={() => {
          if (resolveMutation.isPending) {
            return;
          }
          setRejectTarget(null);
          setRejectNote("");
          setRejectError(null);
        }}
        footer={
          <>
            <Button
              variant="outline"
              disabled={resolveMutation.isPending}
              onClick={() => {
                setRejectTarget(null);
                setRejectNote("");
                setRejectError(null);
              }}
            >
              Batal
            </Button>
            <Button type="submit" form={`${noteId}-form`} disabled={resolveMutation.isPending}>
              {resolveMutation.isPending ? "Menyimpan…" : "Konfirmasi tolak"}
            </Button>
          </>
        }
      >
        {rejectTarget ? (
          <form
            id={`${noteId}-form`}
            className="space-y-4"
            noValidate
            onSubmit={handleRejectSubmit}
          >
            <p className="type-body">
              Pindai untuk <span className="font-semibold">{rejectTarget.studentName}</span> (kelas{" "}
              {rejectTarget.className}) akan dibatalkan dan status kehadiran dihitung ulang.
            </p>
            {rejectError ? <Notice kind="error" title={rejectError} /> : null}
            <TextareaField
              id={noteId}
              label="Alasan penolakan"
              helperText="Wajib diisi minimal 5 karakter (maksimal 255 karakter)"
              rows={3}
              maxLength={255}
              disabled={resolveMutation.isPending}
              value={rejectNote}
              onChange={(event) => setRejectNote(event.target.value)}
            />
          </form>
        ) : null}
      </AppModal>
    </section>
  );
}
