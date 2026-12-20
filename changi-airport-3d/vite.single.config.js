import { defineConfig } from 'vite';

/**
 * Single-file build (step 1 of 2 — see tools/inline-single.mjs).
 *
 * Emits ONE JS chunk (app + three together) so the post-build inliner can fold
 * it into index.html, producing a fully self-contained page with no external
 * module fetches, no `crossorigin` tags and no CORS requirement. That is what
 * lets the app load inside restricted hosts (preview WebViews, `file://`,
 * kiosks) where cross-origin `<script type="module">` requests are blocked and
 * the page shows up blank.
 *
 * Run with:  npm run build:single   (runs this, then the inliner)
 */
export default defineConfig({
  base: './',
  build: {
    target: 'es2020',
    cssTarget: 'safari15',
    sourcemap: false,
    chunkSizeWarningLimit: 4000,
    rollupOptions: {
      output: {
        inlineDynamicImports: true,
        manualChunks: undefined,
      },
    },
  },
});
