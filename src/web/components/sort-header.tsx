import type { SortDirection } from "@shared/students";
import type { ReactNode } from "react";
import { ArrowDown02RoundIcon, ArrowUp02RoundIcon, ArrowUpDownRoundIcon } from "@/components/icons";
import { TableHead } from "@/components/ui/table";

interface SortHeaderProps {
  label: string;
  active: boolean;
  direction: SortDirection;
  onToggle: () => void;
  children: ReactNode;
}

/** Judul kolom tabel yang mengurutkan lewat TanStack Table atau server. */
export function SortHeader({ label, active, direction, onToggle, children }: SortHeaderProps) {
  const next = active && direction === "asc" ? "menurun" : "menaik";
  const Icon = active
    ? direction === "asc"
      ? ArrowUp02RoundIcon
      : ArrowDown02RoundIcon
    : ArrowUpDownRoundIcon;

  return (
    <TableHead
      aria-sort={active ? (direction === "asc" ? "ascending" : "descending") : "none"}
      className="px-0"
    >
      <button
        type="button"
        aria-label={`Urutkan ${label} ${next}`}
        onClick={onToggle}
        className="flex h-11 w-full cursor-pointer items-center gap-1.5 px-4 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring"
      >
        <span>{children}</span>
        <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      </button>
    </TableHead>
  );
}
