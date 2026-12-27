import { ComposedModal, ModalBody, ModalFooter, ModalHeader } from "@carbon/react";
import { type ReactNode, useEffect, useState } from "react";
import { createPortal } from "react-dom";

interface AppModalProps {
  open: boolean;
  title: string;
  onClose: () => void;
  size?: "xs" | "sm" | "md" | "lg";
  danger?: boolean;
  /** Menahan panel tetap terbuka selama proses yang tidak boleh terputus. */
  locked?: boolean;
  /** Dua tombol: batal di kiri, tindakan utama di kanan. */
  footer?: ReactNode;
  children: ReactNode;
}

/** Panel Carbon. Isinya baru dibuat saat panel dibuka, lalu dibuang saat ditutup. */
export function AppModal({ open, ...props }: AppModalProps) {
  return open ? createPortal(<OpenModal {...props} />, document.body) : null;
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

  return (
    <ComposedModal
      open
      size={size}
      danger={danger}
      aria-label={title}
      preventCloseOnClickOutside
      className="cds--layout--size-lg"
      onClose={() => {
        if (locked) {
          return false;
        }
        onClose();
      }}
    >
      <ModalHeader title={title} iconDescription="Tutup" />
      <ModalBody hasForm aria-label={title}>
        <div className="space-y-6">{children}</div>
      </ModalBody>
      {footer ? <ModalFooter>{footer}</ModalFooter> : null}
    </ComposedModal>
  );
}
