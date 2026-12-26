import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  // `pnpm dev` runs the Worker, and this passes API calls on to it.
  server: { proxy: { "/api": "http://localhost:8787", "/mcp": "http://localhost:8787" } },
});
