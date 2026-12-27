import { Button, InlineNotification } from "@carbon/react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

type NoticeKind = "error" | "warning" | "info" | "success";

export const NOTICE_KIND_LABELS: Record<NoticeKind, string> = {
  error: "Galat",
  warning: "Peringatan",
  info: "Keterangan",
  success: "Berhasil",
};

interface NoticeProps {
  kind: NoticeKind;
  title: string;
  /** Teks saja. Carbon menolak tombol atau tautan di dalam pemberitahuan. */
  children?: ReactNode;
  retry?: { label?: string; busy?: boolean; onClick: () => void };
  className?: string;
}

export function Notice({ kind, title, children, retry, className }: NoticeProps) {
  return (
    <div className={cn("space-y-2", className)}>
      <InlineNotification
        kind={kind}
        lowContrast
        hideCloseButton
        role={kind === "error" ? "alert" : "status"}
        title={title}
        statusIconDescription={NOTICE_KIND_LABELS[kind]}
        className="min-w-0 max-w-none"
      >
        {children ? <div className="type-body w-full">{children}</div> : null}
      </InlineNotification>
      {retry ? (
        <Button kind="tertiary" size="md" disabled={retry.busy} onClick={retry.onClick}>
          {retry.label ?? "Coba lagi"}
        </Button>
      ) : null}
    </div>
  );
}
