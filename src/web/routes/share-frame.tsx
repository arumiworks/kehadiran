import type { ReactNode } from "react";
import { useEffect } from "react";

interface ShareFrameProps {
  documentTitle: string;
  children: ReactNode;
}

/** Bingkai 1200×630 untuk gambar bagikan dan sampul catatan rilis. Alamatnya tidak diindeks. */
export function ShareFrame({ documentTitle, children }: ShareFrameProps) {
  useEffect(() => {
    document.title = documentTitle;
    const robots = document.createElement("meta");
    robots.name = "robots";
    robots.content = "noindex";
    document.head.appendChild(robots);
    return () => {
      robots.remove();
    };
  }, [documentTitle]);

  return (
    <div className="flex min-h-dvh items-start justify-start">
      <div data-og-frame className="cds--layout--size-lg relative h-157.5 w-300 overflow-hidden">
        {children}
      </div>
    </div>
  );
}
