import { type ReactNode, useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

interface AppModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  size?: "xs" | "sm" | "md" | "lg";
  danger?: boolean;
  /** Menahan panel tetap terbuka selama proses yang tidak boleh terputus. */
  locked?: boolean;
  /** Tombol tindakan di bagian bawah dialog. */
  footer?: ReactNode;
  children: ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<AppModalProps["size"]>, string> = {
  xs: "max-w-sm",
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-3xl",
};

/** Dialog shadcn/studio berbasis Radix Dialog. Isinya dibuat hanya saat dibuka. */
export function AppModal({ open, ...props }: AppModalProps) {
  return open ? <OpenModal {...props} /> : null;
}

function OpenModal({
  title,
  onClose,
  size = "sm",
  danger = false,
  locked = false,
  footer,
  children,
}: Omit<AppModalProps, "open">) {
  const [launcher] = useState(() => document.activeElement);

  useEffect(() => {
    return () => {
      if (launcher instanceof HTMLElement && launcher.isConnected) {
        launcher.focus();
      }
    };
  }, [launcher]);

  const handleRequestClose = () => {
    if (locked) {
      return;
    }
    onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          handleRequestClose();
        }
      }}
    >
      <DialogContent
        data-modal-dialog="true"
        data-danger={danger ? "true" : undefined}
        aria-label={title}
        closeLabel="Tutup"
        closeDisabled={locked}
        onCloseClick={handleRequestClose}
        onEscapeKeyDown={(event) => {
          if (locked) {
            event.preventDefault();
          }
        }}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        className={cn(SIZE_CLASSES[size])}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription className="sr-only">{title}</DialogDescription>
        </DialogHeader>
        <div className="app-scroller flex-1 overflow-y-auto px-6 py-5">
          <div className="space-y-6">{children}</div>
        </div>
        {footer ? <DialogFooter>{footer}</DialogFooter> : null}
      </DialogContent>
    </Dialog>
  );
}
