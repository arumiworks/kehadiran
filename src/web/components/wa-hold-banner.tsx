import { TZDate } from "@date-fns/tz";
import { canManageWaHoldsByRole } from "@shared/domain";
import { formatWaDateIndonesian, formatWaTimeIndonesian } from "@shared/whatsapp";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { useState } from "react";
import { AppModal } from "@/components/app-modal";
import { Notice } from "@/components/notice";
import { toast } from "@/components/toast";
import { Button } from "@/components/ui/button";
import type { MePayload } from "@/lib/auth";
import { cancelWaHoldRequest, fetchTodayWaHold, releaseWaHoldRequest } from "@/routes/admin/wa-api";

interface WaHoldBannerProps {
  session: MePayload;
}

function formatLastSyncTime(iso: string, timeZone: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return formatWaTimeIndonesian(format(new TZDate(date, timeZone), "HH:mm"));
}

export function WaHoldBanner({ session }: WaHoldBannerProps) {
  const queryClient = useQueryClient();
  const canManage = canManageWaHoldsByRole(session.user.roles);
  const [actionDialog, setActionDialog] = useState<"release" | "cancel" | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const holdQuery = useQuery({
    queryKey: ["wa", "holds", "today"],
    queryFn: fetchTodayWaHold,
    enabled: canManage,
    staleTime: 30_000,
    retry: false,
  });

  const hold = holdQuery.data?.hold ?? null;

  const releaseMutation = useMutation({
    mutationFn: (dateKey: string) => releaseWaHoldRequest(dateKey),
    onSuccess: async (result) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["wa", "holds", "today"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "wa", "outbox"] }),
      ]);
      const skippedText =
        result.skippedNoPhoneCount > 0
          ? ` ${result.skippedNoPhoneCount} siswa dilewati karena nomor WhatsApp belum diisi.`
          : "";
      if (result.queuedCount > 0) {
        toast.success(`${result.queuedCount} pesan tidak hadir sudah masuk antrean.${skippedText}`);
      } else {
        toast.success(
          `Tahanan pesan hari ini sudah dilepas. Tidak ada siswa berstatus Alfa yang perlu dikirimi pesan.${skippedText}`,
        );
      }
      setActionError(null);
      setActionDialog(null);
    },
    onError: (error) => {
      setActionError(error.message);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (dateKey: string) => cancelWaHoldRequest(dateKey),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["wa", "holds", "today"] }),
        queryClient.invalidateQueries({ queryKey: ["admin", "wa", "outbox"] }),
      ]);
      toast.success("Pesan tidak hadir hari ini sudah dibatalkan.");
      setActionError(null);
      setActionDialog(null);
    },
    onError: (error) => {
      setActionError(error.message);
    },
  });

  if (!canManage || !hold || hold.status !== "held") {
    return null;
  }

  const formattedDate = formatWaDateIndonesian(hold.dateKey);
  const offlineScannerSummary = (hold.offlineScanners ?? [])
    .map(
      (item) =>
        `${item.staffName} (laporan terakhir pukul ${formatLastSyncTime(item.lastSyncAt, session.school.timezone)})`,
    )
    .join(", ");
  const reasonMessage =
    hold.reason === "unsynced_scanner"
      ? `Masih ada ${hold.unsyncedSessions} perangkat pemindai yang belum selesai sinkron. Periksa perangkat pemindai di gerbang, lalu lepas atau batalkan pesan hari ini.`
      : hold.reason === "offline_scanner"
        ? offlineScannerSummary
          ? `Ada perangkat pemindai yang masih terbuka tetapi belum melapor lebih dari 10 menit: ${offlineScannerSummary}. Periksa perangkat tersebut, lalu lepas atau batalkan pesan hari ini.`
          : "Ada perangkat pemindai yang masih terbuka tetapi belum melapor lebih dari 10 menit. Periksa perangkat pemindai di gerbang, lalu lepas atau batalkan pesan hari ini."
        : `Baru ${hold.recordedPercent}% siswa wajib hadir yang tercatat (${hold.recordedArrivals} dari ${hold.requiredStudents} siswa), di bawah batas minimal ${hold.floorPercent}%. Periksa perangkat pemindai di gerbang, lalu lepas atau batalkan pesan hari ini.`;

  const isBusy = releaseMutation.isPending || cancelMutation.isPending;

  return (
    <>
      <section aria-label="Pemberitahuan tahanan pesan WhatsApp" className="space-y-2">
        <Notice kind="warning" title="Pesan tidak hadir hari ini sedang ditahan">
          {reasonMessage}
        </Notice>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            onClick={() => {
              setActionError(null);
              setActionDialog("release");
            }}
          >
            Lepas dan kirim sekarang
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setActionError(null);
              setActionDialog("cancel");
            }}
          >
            Batalkan hari ini
          </Button>
        </div>
      </section>

      <AppModal
        open={actionDialog === "release"}
        title="Lepas dan kirim pesan tidak hadir?"
        locked={releaseMutation.isPending}
        onClose={() => {
          if (!isBusy) {
            setActionError(null);
            setActionDialog(null);
          }
        }}
        footer={
          <>
            <Button
              variant="outline"
              disabled={releaseMutation.isPending}
              onClick={() => {
                setActionError(null);
                setActionDialog(null);
              }}
            >
              Batal
            </Button>
            <Button
              disabled={releaseMutation.isPending}
              onClick={() => {
                setActionError(null);
                releaseMutation.mutate(hold.dateKey);
              }}
            >
              {releaseMutation.isPending ? "Memproses..." : "Lepas dan kirim sekarang"}
            </Button>
          </>
        }
      >
        {actionError ? <Notice kind="error" title={actionError} /> : null}
        <p className="type-body text-foreground">
          Pesan tidak hadir untuk {formattedDate} hanya dikirim kepada siswa yang saat ini masih
          berstatus Alfa.
        </p>
        <p className="type-body text-muted-foreground">
          Siswa yang sudah hadir, terlambat, izin, sakit, atau Dispensasi tidak akan menerima pesan
          ini.
        </p>
      </AppModal>

      <AppModal
        open={actionDialog === "cancel"}
        danger
        title="Batalkan pesan tidak hadir hari ini?"
        locked={cancelMutation.isPending}
        onClose={() => {
          if (!isBusy) {
            setActionError(null);
            setActionDialog(null);
          }
        }}
        footer={
          <>
            <Button
              variant="outline"
              disabled={cancelMutation.isPending}
              onClick={() => {
                setActionError(null);
                setActionDialog(null);
              }}
            >
              Kembali
            </Button>
            <Button
              variant="destructive"
              disabled={cancelMutation.isPending}
              onClick={() => {
                setActionError(null);
                cancelMutation.mutate(hold.dateKey);
              }}
            >
              {cancelMutation.isPending ? "Membatalkan..." : "Batalkan hari ini"}
            </Button>
          </>
        }
      >
        {actionError ? <Notice kind="error" title={actionError} /> : null}
        <p className="type-body text-foreground">
          Pesan tidak hadir untuk {formattedDate} tidak akan dikirim kepada orang tua atau wali
          siswa.
        </p>
        <p className="type-body text-muted-foreground">
          Catatan kehadiran siswa di aplikasi tetap tersimpan seperti biasa.
        </p>
      </AppModal>
    </>
  );
}
