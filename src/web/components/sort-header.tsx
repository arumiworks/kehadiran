import { TableHeader } from "@carbon/react";
import type { SortDirection } from "@shared/students";
import type { ReactNode } from "react";

interface SortHeaderProps {
  label: string;
  active: boolean;
  direction: SortDirection;
  onToggle: () => void;
  children: ReactNode;
}

/** Judul kolom Carbon yang mengurutkan lewat TanStack Table atau server. */
export function SortHeader({ label, active, direction, onToggle, children }: SortHeaderProps) {
  const next = active && direction === "asc" ? "menurun" : "menaik";

  return (
    <TableHeader
      isSortable
      isSortHeader={active}
      sortDirection={active ? (direction === "asc" ? "ASC" : "DESC") : "NONE"}
      translateWithId={() => `Urutkan ${label} ${next}`}
      onClick={onToggle}
    >
      {children}
    </TableHeader>
  );
}
