import type { ReactNode } from "react";
import {
  Alert02Icon,
  AlertCircleIcon,
  type AppIcon,
  CheckmarkCircle02Icon,
  InformationCircleIcon,
} from "@/components/icons";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

type NoticeKind = "error" | "warning" | "info" | "success";

export const NOTICE_KIND_LABELS: Record<NoticeKind, string> = {
  error: "Galat",
  warning: "Peringatan",
  info: "Keterangan",
  success: "Berhasil",
};

const NOTICE_STYLES: Record<
  NoticeKind,
  {
    variant: "destructive" | "warning" | "info" | "success";
    icon: AppIcon;
  }
> = {
  error: { variant: "destructive", icon: AlertCircleIcon },
  warning: { variant: "warning", icon: Alert02Icon },
  info: { variant: "info", icon: InformationCircleIcon },
  success: { variant: "success", icon: CheckmarkCircle02Icon },
};

interface NoticeProps {
  kind: NoticeKind;
  title: string;
  children?: ReactNode;
  retry?: { label?: string; busy?: boolean; onClick: () => void };
  className?: string;
}

export function Notice({ kind, title, children, retry, className }: NoticeProps) {
  const { variant, icon: Icon } = NOTICE_STYLES[kind];

  return (
    <div className={cn("space-y-2", className)}>
      <Alert variant={variant} role={kind === "error" ? "alert" : "status"}>
        <Icon aria-label={NOTICE_KIND_LABELS[kind]} />
        <AlertTitle>{title}</AlertTitle>
        {children ? <AlertDescription>{children}</AlertDescription> : null}
      </Alert>
      {retry ? (
        <Button variant="outline" size="sm" disabled={retry.busy} onClick={retry.onClick}>
          {retry.label ?? "Coba lagi"}
        </Button>
      ) : null}
    </div>
  );
}
