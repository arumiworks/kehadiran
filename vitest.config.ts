import { defineConfig } from "vitest/config";
import { sharedAliases } from "./config/aliases.ts";

export default defineConfig({
  resolve: {
    alias: sharedAliases,
  },
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    environment: "node",
    clearMocks: true,
  },
});
