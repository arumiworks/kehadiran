import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export function InlineSpinner({
  description,
  className,
}: {
  description: string;
  className?: string;
}) {
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn("inline-flex items-center gap-2 text-sm text-muted-foreground", className)}
    >
      <Loader2 className="size-4 shrink-0 animate-spin text-foreground" aria-hidden="true" />
      <span>{description}</span>
    </span>
  );
}
