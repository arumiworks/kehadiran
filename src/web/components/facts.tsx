import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

interface FactsProps {
  items: readonly { label: string; value: ReactNode }[];
  className?: string;
}

/** Pasangan keterangan dan nilai yang hanya dibaca. */
export function Facts({ items, className }: FactsProps) {
  return (
    <dl className={cn("flex flex-wrap gap-x-8 gap-y-4", className)}>
      {items.map((item) => (
        <div key={item.label}>
          <dt className="type-help text-muted-foreground">{item.label}</dt>
          <dd className="type-body tabular-nums">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
