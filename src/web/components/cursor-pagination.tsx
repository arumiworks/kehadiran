import ChevronLeft from "@carbon/icons-react/es/ChevronLeft";
import ChevronRight from "@carbon/icons-react/es/ChevronRight";
import { Button } from "@carbon/react";

interface CursorPaginationProps {
  page: number;
  hasNext: boolean;
  busy: boolean;
  onPrevious: () => void;
  onNext: () => void;
}

/** Server hanya memberi penanda halaman berikutnya, jadi jumlah halaman tidak diketahui. */
export function CursorPagination({
  page,
  hasNext,
  busy,
  onPrevious,
  onNext,
}: CursorPaginationProps) {
  if (page === 1 && !hasNext) {
    return null;
  }

  return (
    <nav aria-label="Halaman daftar" className="flex items-center justify-between gap-2">
      <p className="type-body text-muted-foreground">Halaman {page}</p>
      <div className="flex gap-2">
        <Button kind="ghost" disabled={page === 1 || busy} onClick={onPrevious}>
          <span className="flex items-center gap-2">
            <ChevronLeft aria-hidden="true" />
            Sebelumnya
          </span>
        </Button>
        <Button kind="ghost" renderIcon={ChevronRight} disabled={!hasNext || busy} onClick={onNext}>
          Berikutnya
        </Button>
      </div>
    </nav>
  );
}
