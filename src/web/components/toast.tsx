import { ToastNotification } from "@carbon/react";
import { toast as sonner } from "sonner";
import { NOTICE_KIND_LABELS } from "./notice";

type ToastKind = "success" | "warning" | "error";

const TOAST_MS: Record<ToastKind, number> = {
  success: 5_000,
  warning: 8_000,
  error: 8_000,
};

function show(kind: ToastKind, message: string) {
  sonner.custom(
    (id) => (
      <ToastNotification
        kind={kind}
        lowContrast
        role={kind === "error" ? "alert" : "status"}
        title={message}
        statusIconDescription={NOTICE_KIND_LABELS[kind]}
        aria-label="Tutup pemberitahuan"
        className="m-0"
        onClose={() => {
          sonner.dismiss(id);
          return false;
        }}
      />
    ),
    { duration: TOAST_MS[kind] },
  );
}

/** Pemberitahuan singkat dengan tampilan Carbon. Antreannya diatur sonner. */
export const toast = {
  success: (message: string) => show("success", message),
  warning: (message: string) => show("warning", message),
  error: (message: string) => show("error", message),
};
