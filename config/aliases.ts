import { fileURLToPath } from "node:url";

export const sharedAliases = {
  "@": fileURLToPath(new URL("../src/web", import.meta.url)),
  "@worker": fileURLToPath(new URL("../src/worker", import.meta.url)),
  "@shared": fileURLToPath(new URL("../src/shared", import.meta.url)),
} as const;
