import { Button } from "@carbon/react";
import { useId } from "react";
import { Notice } from "@/components/notice";
import type { LocalScanQueueItem } from "@/lib/scan-offline-db";
import type { ScanSyncStatus } from "@/lib/scan-sync";
import { formatSchoolTime } from "./types";

export interface ColleaguePendingSummary {
  staffUid: string;
  staffName: string;
  count: number;
}

interface QueueStatusPanelProps {
  pendingCount: number;
  syncStatus: ScanSyncStatus;
  isSyncing: boolean;
  colleaguePending: readonly ColleaguePendingSummary[];
  reviewItems: readonly LocalScanQueueItem[];
  onSyncNow: () => void;
  onDismissReviewItem: (clientId: string) => void;
}

export function QueueStatusPanel({
  pendingCount,
  syncStatus,
  isSyncing,
  colleaguePending,
  reviewItems,
  onSyncNow,
  onDismissReviewItem,
}: QueueStatusPanelProps) {
  const reviewHeadingId = useId();

  const showRestoreNotice = syncStatus === "restore_in_progress";
  const showAuthNotice = syncStatus === "auth_required";
  const hasContent =
    pendingCount > 0 ||
    showRestoreNotice ||
    showAuthNotice ||
    colleaguePending.length > 0 ||
    reviewItems.length > 0;

  if (!hasContent) {
    return null;
  }

  return (
    <div className="space-y-4">
      {showRestoreNotice ? (
        <Notice kind="warning" title="Pemulihan data sedang berjalan">
          Pemulihan data sedang berjalan. Catatan disimpan di perangkat dan dikirim setelah selesai.
        </Notice>
      ) : null}

      {showAuthNotice ? (
        <Notice kind="warning" title="Sesi Anda sudah berakhir">
          Sesi Anda sudah berakhir. Masuk lagi untuk mengirim catatan yang menunggu.
        </Notice>
      ) : null}

      {colleaguePending.map((item) => (
        <Notice key={item.staffUid} kind="info" title="Catatan rekan menunggu dikirim">
          Ada {item.count} catatan dari {item.staffName} yang belum terkirim di perangkat ini. Hanya{" "}
          {item.staffName} yang dapat mengirimnya.
        </Notice>
      ))}

      {pendingCount > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-4 border-y border-border py-3">
          <p className="type-item tabular-nums">{pendingCount} menunggu dikirim</p>
          <Button kind="tertiary" size="md" disabled={isSyncing} onClick={onSyncNow}>
            {isSyncing ? "Mengirim…" : "Kirim sekarang"}
          </Button>
        </div>
      ) : null}

      {reviewItems.length > 0 ? (
        <section aria-labelledby={reviewHeadingId} className="space-y-3">
          <h2 id={reviewHeadingId} className="type-section">
            Perlu diperiksa
          </h2>
          <ul className="divide-y divide-border border-y border-border">
            {reviewItems.map((item) => (
              <li
                key={item.clientId}
                className="flex flex-wrap items-start justify-between gap-4 py-3"
              >
                <div className="min-w-0 space-y-1">
                  <p className="type-item wrap-break-word">{item.studentName}</p>
                  <p className="type-body text-muted-foreground">
                    Kelas {item.className}, NISN <span className="tabular-nums">{item.nisn}</span>,
                    pukul{" "}
                    <span className="tabular-nums">{formatSchoolTime(item.localArrivalTime)}</span>
                  </p>
                  {item.reviewReason ? <p className="type-help">{item.reviewReason}</p> : null}
                </div>
                <Button kind="ghost" size="md" onClick={() => onDismissReviewItem(item.clientId)}>
                  Tandai selesai
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
