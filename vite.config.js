import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  define: { __BUILD_DATE__: JSON.stringify(new Date().toISOString()) },
  server: { port: 1420, strictPort: true },
  worker: { format: "es" },
  build: {
    target: "es2022", outDir: "dist", chunkSizeWarningLimit: 3000,
    // deux pages : l'interface, et la partie invisible utilisée par les IA externes (MCP)
    rollupOptions: { input: { main: "index.html", mcp: "mcp.html" } },
  },
});
