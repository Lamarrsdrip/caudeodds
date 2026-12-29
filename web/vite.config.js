import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
// Two bundles: "main" is the signed-in app, "site" is the small one for public pages, which the server writes as plain HTML.
export default defineConfig({
  plugins: [react()],
  build: { outDir: "../server/public", emptyOutDir: true, manifest: "manifest.build.json", rollupOptions: { input: { main: "index.html", site: "src/site.js" } } },
  server: { proxy: { "/api": "http://127.0.0.1:8000" } },
});
