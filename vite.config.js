import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    // three.js lives in its own lazily-imported chunk (~130 kB gzip), never in the initial bundle.
    chunkSizeWarningLimit: 600,
  },
});
