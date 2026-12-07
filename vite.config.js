import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Same as the Netlify rule in netlify.toml: /b/<code> serves the manage page, in dev and preview.
const shortManageLinks = {
  name: 'short-manage-links',
  configureServer(server) {
    server.middlewares.use(rewrite);
  },
  configurePreviewServer(server) {
    server.middlewares.use(rewrite);
  },
};
function rewrite(req, _res, next) {
  if (/^\/b\/[A-Za-z0-9]{6,20}\/?(\?.*)?$/.test(req.url)) req.url = '/manage.html';
  next();
}

export default defineConfig({
  plugins: [shortManageLinks],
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
