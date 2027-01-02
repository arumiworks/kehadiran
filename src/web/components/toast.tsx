import { toast as sonner } from "sonner";
import {
  Alert02Icon,
  AlertCircleIcon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
} from "@/components/icons";
import { cn } from "@/lib/utils";
import { NOTICE_KIND_LABELS } from "./notice";

type ToastKind = "success" | "warning" | "error";

const TOAST_MS: Record<ToastKind, number> = {
  success: 5_000,
  warning: 8_000,
  error: 8_000,
};

const TOAST_META = {
  success: { icon: CheckmarkCircle02Icon, color: "text-status-present" },
  warning: { icon: Alert02Icon, color: "text-status-late" },
  error: { icon: AlertCircleIcon, color: "text-status-reject" },
} as const;

function show(kind: ToastKind, message: string) {
  const { icon: Icon, color } = TOAST_META[kind];

  sonner.custom(
    (id) => (
      <div
        role={kind === "error" ? "alert" : "status"}
        className="flex w-full max-w-sm items-start gap-3 rounded-md border border-border bg-popover p-3.5 text-sm text-popover-foreground"
      >
        <Icon
          aria-label={NOTICE_KIND_LABELS[kind]}
          className={cn("mt-0.5 size-4 shrink-0", color)}
        />
        <p className="min-w-0 flex-1 leading-snug text-foreground">{message}</p>
        <button
          type="button"
          aria-label="Tutup pemberitahuan"
          onClick={() => sonner.dismiss(id)}
          className="-mt-1 -mr-1 inline-flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <Cancel01Icon className="size-4" aria-hidden="true" />
        </button>
      </div>
    ),
    { duration: TOAST_MS[kind] },
  );
}

/** Pemberitahuan singkat dengan tampilan shadcn/studio. Antreannya diatur sonner. */
export const toast = {
  success: (message: string) => show("success", message),
  warning: (message: string) => show("warning", message),
  error: (message: string) => show("error", message),
};
