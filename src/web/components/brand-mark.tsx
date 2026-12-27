import { useState } from "react";
import { DEFAULT_LANDSCAPE_LOGO_SRC, DEFAULT_SQUARE_LOGO_SRC } from "@/lib/brand-assets";
import { cn } from "@/lib/utils";

interface BrandMarkProps {
  schoolName: string;
  logoSquareKey?: string | null;
  logoLandscapeKey?: string | null;
  variant?: "compact" | "landscape";
  className?: string;
}

function getAssetUrl(key: string | null | undefined): string | null {
  if (!key) {
    return null;
  }
  const filename = key.startsWith("school-assets/") ? key.slice("school-assets/".length) : key;
  return `/api/assets/school/${encodeURIComponent(filename)}`;
}

/**
 * Menampilkan logo R2 bila Admin sudah mengunggahnya.
 * Jika belum, memakai berkas resmi di repo: landscape PRIMA atau lambang persegi.
 */
export function BrandMark({
  schoolName,
  logoSquareKey,
  logoLandscapeKey,
  variant = "compact",
  className,
}: BrandMarkProps) {
  const [uploadFailed, setUploadFailed] = useState(false);
  const landscape = variant === "landscape";
  const fallbackSrc = landscape ? DEFAULT_LANDSCAPE_LOGO_SRC : DEFAULT_SQUARE_LOGO_SRC;
  const uploadedUrl = getAssetUrl(landscape ? logoLandscapeKey : logoSquareKey);
  const src = !uploadFailed && uploadedUrl ? uploadedUrl : fallbackSrc;

  return (
    <img
      src={src}
      alt={landscape ? `PRIMA ${schoolName}` : ""}
      {...(landscape ? {} : { width: 32, height: 32 })}
      className={cn(
        "object-contain",
        landscape ? "h-auto w-full max-w-72" : "size-8 shrink-0",
        className,
      )}
      onError={() => {
        if (src !== fallbackSrc) {
          setUploadFailed(true);
        }
      }}
    />
  );
}
