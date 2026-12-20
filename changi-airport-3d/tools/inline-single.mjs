/**
 * inline-single.mjs — post-build step for the self-contained build.
 *
 * Folds every JS chunk emitted by `vite build --config vite.single.config.js`
 * into `dist/index.html` as an inline module, strips the modulepreload /
 * crossorigin hints, and removes the now-redundant `assets/` files.
 *
 * Why a separate script instead of a Vite plugin: Vite's own html plugin
 * injects the `<script>` tags *after* user `generateBundle` hooks run, so a
 * plugin rewrites the HTML too early and leaves a dangling reference. Doing it
 * on the finished `dist/` is deterministic.
 *
 * Usage: node tools/inline-single.mjs     (or `npm run build:single`)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, '..', 'dist');
const INDEX = path.join(DIST, 'index.html');

if (!fs.existsSync(INDEX)) {
  console.error(`[inline] ${INDEX} not found — run "vite build --config vite.single.config.js" first.`);
  process.exit(1);
}

let html = fs.readFileSync(INDEX, 'utf8');
const inlined = [];

// Inline every <script ... src="./assets/x.js"></script>.
html = html.replace(
  /<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/g,
  (tag, src) => {
    const rel = src.replace(/^\.?\//, '');
    const file = path.join(DIST, rel);
    if (!fs.existsSync(file)) return tag; // leave external URLs untouched
    // A literal "</script>" inside the bundle would terminate the inline tag early.
    const code = fs.readFileSync(file, 'utf8').replace(/<\/script>/gi, '<\\/script>');
    inlined.push(rel);
    return `<script type="module">\n${code}\n</script>`;
  }
);

// Chunks are inline now, so preload hints would just 404.
html = html.replace(/\s*<link\b[^>]*rel="modulepreload"[^>]*>/g, '');
// Drop crossorigin from any remaining script/link tags (not needed inline).
html = html.replace(/\s+crossorigin(?:="[^"]*")?/g, '');

fs.writeFileSync(INDEX, html);

// Remove the JS files we just inlined (and the assets dir if it emptied out).
for (const rel of inlined) {
  const file = path.join(DIST, rel);
  if (fs.existsSync(file)) fs.rmSync(file);
}
const assetsDir = path.join(DIST, 'assets');
if (fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).length === 0) {
  fs.rmdirSync(assetsDir);
}

const size = (fs.statSync(INDEX).size / 1024).toFixed(1);
console.log(`[inline] self-contained dist/index.html — ${size} kB (inlined ${inlined.length} chunk(s): ${inlined.join(', ') || 'none'})`);
if (inlined.length === 0) {
  console.error('[inline] warning: no local script chunks were inlined — the page may still need external requests.');
  process.exit(1);
}
