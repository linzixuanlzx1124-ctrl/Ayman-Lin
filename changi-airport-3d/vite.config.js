import { defineConfig } from 'vite';

// Deployment note: `base: './'` produces relative asset URLs so the built
// `dist/` folder can be served from any sub-path (S3, Nginx, GitHub Pages,
// or an internal airport kiosk). No server-side rewrite rules are required.
export default defineConfig({
  base: './',
  server: {
    host: '0.0.0.0',
    port: 5173,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
  },
  build: {
    target: 'es2020',
    cssTarget: 'safari15',
    sourcemap: false,
    chunkSizeWarningLimit: 3000,
    rollupOptions: {
      output: {
        // Keep the heavy 3D engine in its own long-cache chunk.
        manualChunks(id) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('rapier')) return 'rapier';
          return undefined;
        },
      },
    },
  },
});
