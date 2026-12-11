import { defineConfig } from "vite";

export default defineConfig({
  build: {
    // hls.js dominates the production bundle and is intentionally shipped whole.
    chunkSizeWarningLimit: 700,
  },
});
