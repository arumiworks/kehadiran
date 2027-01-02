import { ArrowLeft01RoundIcon, ArrowRight01RoundIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";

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
        <Button variant="ghost" disabled={page === 1 || busy} onClick={onPrevious}>
          <ArrowLeft01RoundIcon aria-hidden="true" />
          Sebelumnya
        </Button>
        <Button variant="ghost" disabled={!hasNext || busy} onClick={onNext}>
          Berikutnya
          <ArrowRight01RoundIcon aria-hidden="true" />
        </Button>
      </div>
    </nav>
  );
}
