import type { LeaveAttachment } from "@shared/leaves";
import { AppModal } from "@/components/app-modal";
import { Download04Icon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { formatFileSize } from "@/lib/leave-attachment-upload";
import { leaveAttachmentUrl } from "./api";

interface AttachmentViewerModalProps {
  attachment: LeaveAttachment | null;
  onBack?: () => void;
  onClose: () => void;
}

export function AttachmentViewerModal({ attachment, onBack, onClose }: AttachmentViewerModalProps) {
  const isPdf = attachment?.mimeType === "application/pdf";

  return (
    <AppModal
      open={attachment !== null}
      title={attachment ? `Lampiran: ${attachment.originalName}` : "Pratinjau lampiran"}
      onClose={onClose}
      footer={
        <>
          {onBack ? (
            <Button variant="outline" onClick={onBack}>
              Kembali ke detail
            </Button>
          ) : null}
          {attachment ? (
            <Button asChild variant="default">
              <a href={leaveAttachmentUrl(attachment.id, true)} download={attachment.originalName}>
                <Download04Icon aria-hidden="true" />
                Unduh berkas
              </a>
            </Button>
          ) : null}
        </>
      }
    >
      {attachment ? (
        <div className="space-y-4">
          <p className="type-help text-muted-foreground">
            Ukuran {formatFileSize(attachment.sizeBytes)}, diunggah oleh {attachment.uploadedByName}
            .
          </p>
          {isPdf ? (
            <iframe
              title={`Pratinjau dokumen ${attachment.originalName}`}
              src={leaveAttachmentUrl(attachment.id, false)}
              className="h-[65vh] w-full rounded-md border border-border bg-surface"
            />
          ) : (
            <div className="overflow-auto rounded-md border border-border bg-surface p-2">
              <img
                src={leaveAttachmentUrl(attachment.id, false)}
                alt={`Pratinjau ${attachment.originalName}`}
                className="mx-auto max-h-[65vh] w-auto max-w-full object-contain"
              />
            </div>
          )}
        </div>
      ) : null}
    </AppModal>
  );
}
