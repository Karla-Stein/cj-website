import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    // three.js lives in its own lazily-imported chunk (~130 kB gzip), never in the initial bundle.
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        privacy: resolve(import.meta.dirname, 'privacy.html'),
        thanks: resolve(import.meta.dirname, 'thanks.html'),
        manage: resolve(import.meta.dirname, 'manage.html'),
        bookingPolicy: resolve(import.meta.dirname, 'booking-policy.html'),
      },
    },
  },
});
