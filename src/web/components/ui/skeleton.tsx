import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("animate-pulse rounded-md bg-muted", className)}
      {...props}
    />
  );
}

export function FieldSkeleton({ className }: { className?: string }) {
  return (
    <div className={cn("space-y-2", className)} aria-hidden="true">
      <Skeleton className="h-4 w-28" />
      <Skeleton className="h-11 w-full" />
    </div>
  );
}

export function TableSkeleton({
  columnCount,
  rowCount = 6,
  "aria-label": ariaLabel = "Memuat data",
}: {
  columnCount: number;
  rowCount?: number;
  "aria-label"?: string;
}) {
  const columns = Array.from({ length: Math.max(1, columnCount) }, (_, idx) => idx);
  const rows = Array.from({ length: Math.max(1, rowCount) }, (_, idx) => idx);

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={ariaLabel}
      className="w-full overflow-x-auto border-y border-border"
    >
      <div className="min-w-full divide-y divide-border">
        <div
          className="grid gap-4 bg-muted/60 px-4 py-3"
          style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
        >
          {columns.map((col) => (
            <Skeleton key={col} className="h-4 w-3/4" />
          ))}
        </div>
        {rows.map((row) => (
          <div
            key={row}
            className="grid gap-4 px-4 py-3.5"
            style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
          >
            {columns.map((col) => (
              <Skeleton key={col} className="h-4 w-full" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
