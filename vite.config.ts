import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { sharedAliases } from "./config/aliases.ts";

export default defineConfig({
  plugins: [tailwindcss(), react(), cloudflare()],
  define: {
    __APP_COMMIT__: JSON.stringify(process.env.GITHUB_SHA?.trim() || "dev"),
  },
  resolve: {
    alias: sharedAliases,
  },
});
