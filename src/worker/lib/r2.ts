import { R2_PREFIXES, type R2PrefixKey } from "../../shared/domain.ts";

const SAFE_SEGMENT_PATTERN = /^[a-zA-Z0-9._-]+$/;

/**
 * Menyusun object key R2 yang aman di bawah prefix terstruktur tanpa celah path traversal.
 */
export function buildR2Key(prefixKey: R2PrefixKey, ...segments: string[]): string {
  const prefix = R2_PREFIXES[prefixKey];
  const normalizedSegments = segments
    .flatMap((segment) => segment.split("/"))
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (normalizedSegments.length === 0) {
    throw new Error("Path objek R2 tidak boleh kosong.");
  }

  for (const segment of normalizedSegments) {
    if (segment === "." || segment === ".." || !SAFE_SEGMENT_PATTERN.test(segment)) {
      throw new Error(`Segmen path R2 tidak valid: ${segment}`);
    }
  }

  return `${prefix}/${normalizedSegments.join("/")}`;
}

export function getCacheControlForPrefix(prefixKey: R2PrefixKey): string {
  if (prefixKey === "schoolAssets") {
    return "public, max-age=3600, stale-while-revalidate=86400";
  }

  return "private, no-store";
}

export type R2ListStorage = {
  list?: R2Bucket["list"];
};

export type R2DeleteStorage = {
  delete?: R2Bucket["delete"];
};

export async function listR2Keys(storage: R2ListStorage, prefix: string): Promise<string[]> {
  if (typeof storage.list !== "function") {
    return [];
  }

  const keys: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await storage.list({ prefix, cursor, limit: 1000 });
    for (const object of page.objects) {
      keys.push(object.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  return keys;
}

export async function deleteR2Keys(
  storage: R2DeleteStorage,
  keys: readonly string[],
): Promise<void> {
  if (typeof storage.delete !== "function" || keys.length === 0) {
    return;
  }
  await storage.delete([...keys]);
}
