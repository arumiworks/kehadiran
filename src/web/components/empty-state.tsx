import type { ReactNode } from "react";

interface EmptyStateProps {
  image?: string;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
}

/** Keadaan kosong: apa yang terjadi, lalu langkah berikutnya. Gambarnya hanya pelengkap. */
export function EmptyState({ image, title, children, actions }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-start gap-4 py-8">
      {image ? <img src={image} alt="" className="h-auto w-full max-w-64" /> : null}
      <div className="space-y-2">
        <h2 className="type-section">{title}</h2>
        {children ? (
          <p className="type-body max-w-[65ch] text-muted-foreground">{children}</p>
        ) : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
