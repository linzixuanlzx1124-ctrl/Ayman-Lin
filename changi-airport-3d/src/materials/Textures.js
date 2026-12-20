/**
 * Textures.js — procedural texture factory.
 *
 * Every texture in the project is generated at runtime on a 2D canvas. This is
 * a deliberate architectural decision:
 *   - Zero network fetches, so there is no "model/texture failed to load" state
 *     on a locked-down airport network, offline, or on slow mobile data.
 *   - No large binary assets to ship, which keeps the iPhone download small.
 *   - Full control over PBR channel consistency (albedo / normal / roughness
 *     are derived from the same height field, so they always line up).
 *
 * All noise is *tileable*: lattices wrap at their period, so tiled floors,
 * runways and facades show no visible seams.
 */

import * as THREE from 'three';

const MAX_ANISO_FALLBACK = 4;

let qualitySize = 1.0; // preset-driven multiplier
let anisotropy = 4;
let canvasSupported = true;

/** @type {Map<string, any>} */
const cache = new Map();

export function setTextureQuality({ size, aniso }) {
  qualitySize = size || 1.0;
  anisotropy = aniso || 4;
}

export function disposeAllTextures() {
  for (const tex of cache.values()) {
    const list = tex && tex.isTexture ? [tex] : Object.values(tex || {});
    for (const t of list) if (t && t.dispose) t.dispose();
  }
  cache.clear();
}

/* ------------------------------------------------------------------ */
/* helpers                                                             */
/* ------------------------------------------------------------------ */

function makeCanvas(w, h = w) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function ctx2d(canvas) {
  return canvas.getContext('2d', { willReadFrequently: true });
}

const smooth = (t) => t * t * (3 - 2 * t);
const lerp = (a, b, t) => a + (b - a) * t;

function lattice(n) {
  const a = new Float32Array(n * n);
  for (let i = 0; i < a.length; i++) a[i] = Math.random();
  return a;
}

function sampleLattice(a, n, x, y) {
  // x, y in [0,1) with wrap-around bilinear + smoothstep.
  const fx = x * n;
  const fy = y * n;
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const tx = smooth(fx - x0);
  const ty = smooth(fy - y0);
  const xi0 = ((x0 % n) + n) % n;
  const yi0 = ((y0 % n) + n) % n;
  const xi1 = (xi0 + 1) % n;
  const yi1 = (yi0 + 1) % n;
  const v00 = a[yi0 * n + xi0];
  const v10 = a[yi0 * n + xi1];
  const v01 = a[yi1 * n + xi0];
  const v11 = a[yi1 * n + xi1];
  return lerp(lerp(v00, v10, tx), lerp(v01, v11, tx), ty);
}

/** Tileable fBm height field, values roughly in [0,1]. */
function fbm(size, { octaves = 5, basePeriod = 4, gain = 0.5, ridged = false } = {}) {
  const out = new Float32Array(size * size);
  let amp = 1;
  let norm = 0;
  let period = basePeriod;
  const layers = [];
  for (let o = 0; o < octaves; o++) {
    layers.push({ a: lattice(period), n: period, amp });
    norm += amp;
    amp *= gain;
    period = Math.min(period * 2, 512);
  }
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      let sum = 0;
      for (let i = 0; i < layers.length; i++) {
        const L = layers[i];
        let s = sampleLattice(L.a, L.n, u, v);
        if (ridged) s = 1 - Math.abs(s * 2 - 1);
        sum += s * L.amp;
      }
      out[y * size + x] = sum / norm;
    }
  }
  return out;
}

/** Sobel-style normal map from a height field. */
function normalFromHeight(height, size, strength = 2.0) {
  const canvas = makeCanvas(size);
  const ctx = ctx2d(canvas);
  const img = ctx.createImageData(size, size);
  const at = (x, y) => height[(((y % size) + size) % size) * size + (((x % size) + size) % size)];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      // Normalise (-dx, -dy, 1)
      const len = Math.hypot(dx, dy, 1);
      const i = (y * size + x) * 4;
      img.data[i] = (((-dx / len) * 0.5 + 0.5) * 255) | 0;
      img.data[i + 1] = (((-dy / len) * 0.5 + 0.5) * 255) | 0;
      img.data[i + 2] = ((1 / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function heightToCanvas(height, size, colorFn) {
  const canvas = makeCanvas(size);
  const ctx = ctx2d(canvas);
  const img = ctx.createImageData(size, size);
  const c = new THREE.Color();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const h = height[y * size + x];
      colorFn(h, x / size, y / size, c);
      const i = (y * size + x) * 4;
      img.data[i] = Math.min(255, Math.max(0, c.r * 255)) | 0;
      img.data[i + 1] = Math.min(255, Math.max(0, c.g * 255)) | 0;
      img.data[i + 2] = Math.min(255, Math.max(0, c.b * 255)) | 0;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function grayCanvas(height, size, lo = 0.4, hi = 1.0) {
  const canvas = makeCanvas(size);
  const ctx = ctx2d(canvas);
  const img = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i++) {
    const v = (lo + (hi - lo) * height[i]) * 255;
    img.data[i * 4] = v | 0;
    img.data[i * 4 + 1] = v | 0;
    img.data[i * 4 + 2] = v | 0;
    img.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}

function toTexture(canvas, { repeat = 1, srgb = false, aniso = true } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = aniso ? anisotropy : 1;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function qsize(base) {
  const s = Math.round((base * qualitySize) / 32) * 32;
  return Math.max(64, Math.min(1024, s));
}

function cached(key, factory) {
  if (cache.has(key)) return cache.get(key);
  let value;
  try {
    value = factory();
  } catch (err) {
    console.error(`[textures] failed to build "${key}"`, err);
    value = null;
  }
  cache.set(key, value);
  return value;
}

/* ------------------------------------------------------------------ */
/* texture builders                                                    */
/* ------------------------------------------------------------------ */

/** Weathered cast concrete: the primary Changi structural finish. */
export function concrete() {
  return cached('concrete', () => {
    const s = qsize(512);
    const h = fbm(s, { octaves: 5, basePeriod: 4, gain: 0.55 });
    const fine = fbm(s, { octaves: 3, basePeriod: 32, gain: 0.5 });
    for (let i = 0; i < h.length; i++) h[i] = h[i] * 0.72 + fine[i] * 0.28;

    const map = toTexture(
      heightToCanvas(h, s, (v, u, w2, c) => {
        const base = 0.62 + v * 0.2;
        // subtle horizontal formwork banding every ~1/6 of the tile
        const band = 0.985 + 0.015 * Math.sin(w2 * Math.PI * 12);
        c.setRGB(base * band * 1.0, base * band * 0.985, base * band * 0.95);
        // faint water staining near the top of the tile
        const stain = Math.max(0, 1 - w2 * 6) * (v - 0.5) * 0.06;
        c.r += stain; c.g += stain; c.b += stain;
      }),
      { repeat: 1, srgb: true }
    );
    const normalMap = toTexture(normalFromHeight(h, s, 2.4), { repeat: 1 });
    const roughnessMap = toTexture(grayCanvas(h, s, 0.62, 0.98), { repeat: 1 });
    return { map, normalMap, roughnessMap };
  });
}

/** Airfield runway: dark asphalt, rubber deposits, faded centreline paint. */
export function runway() {
  return cached('runway', () => {
    const s = qsize(512);
    const h = fbm(s, { octaves: 5, basePeriod: 6, gain: 0.5 });
    const speck = fbm(s, { octaves: 2, basePeriod: 128, gain: 0.5 });
    const map = toTexture(
      heightToCanvas(h, s, (v, u, w2, c) => {
        const base = 0.12 + v * 0.075 + (speck[Math.floor(w2 * s) * s + Math.floor(u * s)] || 0) * 0.03;
        c.setRGB(base, base * 1.01, base * 1.06);
      }),
      { repeat: 1, srgb: true }
    );
    const normalMap = toTexture(normalFromHeight(h, s, 1.5), { repeat: 1 });
    const roughnessMap = toTexture(grayCanvas(h, s, 0.7, 1.0), { repeat: 1 });
    return { map, normalMap, roughnessMap };
  });
}

/** Access-road asphalt with lane-wear streaks. */
export function roadAsphalt() {
  return cached('road', () => {
    const s = qsize(512);
    const h = fbm(s, { octaves: 4, basePeriod: 8, gain: 0.5 });
    const map = toTexture(
      heightToCanvas(h, s, (v, u, w2, c) => {
        const wear = 0.5 + 0.5 * Math.sin(u * Math.PI * 4);
        const base = 0.15 + v * 0.07 + wear * 0.02;
        c.setRGB(base * 1.05, base * 1.05, base * 1.08);
      }),
      { repeat: 1, srgb: true }
    );
    const normalMap = toTexture(normalFromHeight(h, s, 1.2), { repeat: 1 });
    return { map, normalMap };
  });
}

/** Apron concrete slabs (the airside hardstanding around the piers). */
export function apronSlab() {
  return cached('apron', () => {
    const s = qsize(512);
    const h = fbm(s, { octaves: 4, basePeriod: 8, gain: 0.5 });
    const canvas = makeCanvas(s);
    const ctx = ctx2d(canvas);
    const img = ctx.createImageData(s, s);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const i = (y * s + x) * 4;
        const v = h[y * s + x];
        // 4x4 slab grid with darker joint lines
        const gx = Math.abs(((x / s) * 4) % 1 - 0.5);
        const gy = Math.abs(((y / s) * 4) % 1 - 0.5);
        const joint = Math.min(gx, gy) < 0.035 ? 0.72 : 1.0;
        const base = (0.44 + v * 0.16) * joint;
        img.data[i] = base * 255;
        img.data[i + 1] = base * 250;
        img.data[i + 2] = base * 242;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return { map: toTexture(canvas, { repeat: 1, srgb: true }), normalMap: toTexture(normalFromHeight(h, s, 1.8), { repeat: 1 }) };
  });
}

/** Tropical turf. */
export function grass() {
  return cached('grass', () => {
    const s = qsize(256);
    const h = fbm(s, { octaves: 4, basePeriod: 8, gain: 0.55 });
    const map = toTexture(
      heightToCanvas(h, s, (v, u, w2, c) => {
        c.setRGB(0.14 + v * 0.16, 0.24 + v * 0.2, 0.09 + v * 0.12);
      }),
      { repeat: 1, srgb: true }
    );
    const normalMap = toTexture(normalFromHeight(h, s, 2.6), { repeat: 1 });
    return { map, normalMap };
  });
}

/**
 * Tileable water normal map. Two crossed sine trains plus noise give a
 * plausible wind-chopped surface that scrolls in the shader.
 */
export function waterNormal() {
  return cached('waterNormal', () => {
    const s = qsize(256);
    const h = new Float32Array(s * s);
    const noise = fbm(s, { octaves: 4, basePeriod: 6, gain: 0.5 });
    for (let y = 0; y < s; y++) {
      const v = (y / s) * Math.PI * 2;
      for (let x = 0; x < s; x++) {
        const u = (x / s) * Math.PI * 2;
        const wave =
          Math.sin(u * 3 + v * 1) * 0.5 +
          Math.sin(u * 1 + v * 5 + 1.3) * 0.32 +
          Math.sin(u * 7 - v * 2 + 2.1) * 0.18;
        h[y * s + x] = wave * 0.5 + 0.5 + noise[y * s + x] * 0.45;
      }
    }
    return toTexture(normalFromHeight(h, s, 3.4), { repeat: 1 });
  });
}

/** Brushed / slatted metal, used for the Jewel structure and terminal roofs. */
export function metalPanels() {
  return cached('metal', () => {
    const s = qsize(256);
    const h = fbm(s, { octaves: 3, basePeriod: 4, gain: 0.5 });
    const canvas = makeCanvas(s);
    const ctx = ctx2d(canvas);
    const img = ctx.createImageData(s, s);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const i = (y * s + x) * 4;
        const v = h[y * s + x];
        const slat = 0.9 + 0.1 * Math.sin((y / s) * Math.PI * 64);
        const base = (0.55 + v * 0.28) * slat;
        img.data[i] = base * 255;
        img.data[i + 1] = base * 255;
        img.data[i + 2] = base * 256;
        img.data[i + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return { map: toTexture(canvas, { srgb: true }), normalMap: toTexture(normalFromHeight(h, s, 0.8), {}) };
  });
}

/** Glass: faint deposit streaking + micro-scratches so reflections read real. */
export function glassSurface() {
  return cached('glass', () => {
    const s = qsize(256);
    const h = fbm(s, { octaves: 4, basePeriod: 24, gain: 0.55 });
    const rough = new Float32Array(s * s);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        // Vertical run-off streaks concentrate near mullions.
        const mullion = Math.pow(Math.abs(Math.sin((x / s) * Math.PI * 16)), 6);
        rough[y * s + x] = THREE.MathUtils.clamp(0.04 + h[y * s + x] * 0.1 + mullion * 0.22, 0.02, 0.45);
      }
    }
    return { roughnessMap: toTexture(grayCanvas(rough, s, 0.0, 1.0), {}) };
  });
}

/**
 * Foliage canopy card: a cluster of leaves with an alpha cut-out. Used on
 * crossed quads / billboards so a tree costs 2 draw-call-friendly triangles
 * instead of thousands.
 */
export function foliageCard() {
  return cached('foliage', () => {
    const s = qsize(256);
    const canvas = makeCanvas(s);
    const ctx = ctx2d(canvas);
    ctx.clearRect(0, 0, s, s);

    const cx = s / 2;
    const cy = s * 0.56;
    // Draw a clumped canopy silhouette from many overlapping elliptical leaves.
    for (let i = 0; i < 320; i++) {
      const t = Math.random() * Math.PI * 2;
      const r = Math.pow(Math.random(), 0.55);
      // Bias the cluster into a broad rounded crown.
      const px = cx + Math.cos(t) * r * s * 0.42;
      const py = cy + Math.sin(t) * r * s * 0.36 - (1 - r) * s * 0.04;
      const rot = Math.random() * Math.PI;
      const w = s * (0.035 + Math.random() * 0.03);
      const hgt = w * (1.8 + Math.random() * 1.1);
      const shade = 0.34 + Math.random() * 0.5;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(rot);
      ctx.fillStyle = `rgba(${(40 + shade * 70) | 0},${(88 + shade * 110) | 0},${(34 + shade * 52) | 0},1)`;
      ctx.beginPath();
      ctx.ellipse(0, 0, w, hgt, 0, 0, Math.PI * 2);
      ctx.fill();
      // leaf midrib highlight
      ctx.strokeStyle = `rgba(${(90 + shade * 90) | 0},${(140 + shade * 90) | 0},${(60 + shade * 60) | 0},0.5)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, -hgt);
      ctx.lineTo(0, hgt);
      ctx.stroke();
      ctx.restore();
    }
    // Clear the corners so the card reads as a canopy, not a square.
    const img = ctx.getImageData(0, 0, s, s);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const dx = (x - cx) / (s * 0.5);
        const dy = (y - cy) / (s * 0.48);
        const d = Math.sqrt(dx * dx + dy * dy);
        const i = (y * s + x) * 4;
        // Opaque at the centre, feathered to zero at the rim. NOTE: the
        // argument must be `d` (not -d) with an inverted result — passing a
        // negative value to smoothstep makes it return 0 everywhere, which
        // silently made every tree fully transparent.
        const edge = THREE.MathUtils.smoothstep(d, 0.82, 1.05);
        const fade = 1 - edge;
        if (fade <= 0) img.data[i + 3] = 0;
        else img.data[i + 3] = Math.min(img.data[i + 3], 255 * fade);
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = toTexture(canvas, { srgb: true });
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.premultiplyAlpha = false;
    return tex;
  });
}

/** Palm frond card — a single pinnate frond for the tropical landscaping. */
export function palmFrond() {
  return cached('palmFrond', () => {
    const w = qsize(128);
    const hgt = Math.round(w * 2);
    const canvas = makeCanvas(w, hgt);
    const ctx = ctx2d(canvas);
    ctx.clearRect(0, 0, w, hgt);
    ctx.strokeStyle = 'rgba(96,124,54,1)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(w / 2, hgt);
    ctx.lineTo(w / 2, 4);
    ctx.stroke();
    for (let i = 0; i < 26; i++) {
      const t = i / 25;
      const y = hgt - t * (hgt - 6);
      const len = (w * 0.46) * Math.sin(Math.PI * Math.pow(t, 0.7));
      const shade = 0.45 + t * 0.5;
      ctx.strokeStyle = `rgba(${(58 + shade * 60) | 0},${(104 + shade * 80) | 0},${(38 + shade * 44) | 0},1)`;
      ctx.lineWidth = 1.6;
      for (const sgn of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(w / 2, y);
        ctx.quadraticCurveTo(w / 2 + sgn * len * 0.6, y - 6, w / 2 + sgn * len, y - 14);
        ctx.stroke();
      }
    }
    const tex = toTexture(canvas, { srgb: true });
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  });
}

/** Soft radial sprite used by mist, spray and light glows. */
export function softDisc() {
  return cached('softDisc', () => {
    const s = qsize(128);
    const canvas = makeCanvas(s);
    const ctx = ctx2d(canvas);
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.35, 'rgba(255,255,255,0.62)');
    g.addColorStop(0.72, 'rgba(255,255,255,0.16)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
    const tex = toTexture(canvas, {});
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  });
}

/** Elongated droplet streak sprite for falling water particles. */
export function dropletSprite() {
  return cached('droplet', () => {
    const w = qsize(64);
    const hgt = w * 4;
    const canvas = makeCanvas(w, hgt);
    const ctx = ctx2d(canvas);
    const g = ctx.createLinearGradient(0, 0, 0, hgt);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.25, 'rgba(255,255,255,0.85)');
    g.addColorStop(0.7, 'rgba(255,255,255,0.75)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    // narrow vertical streak
    ctx.beginPath();
    ctx.ellipse(w / 2, hgt / 2, w * 0.16, hgt * 0.46, 0, 0, Math.PI * 2);
    ctx.fill();
    const tex = toTexture(canvas, {});
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  });
}

/** A flat white 1px texture, used for LUT-free grade / fade work. */
export function white() {
  return cached('white', () => {
    const canvas = makeCanvas(4);
    const ctx = ctx2d(canvas);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 4, 4);
    return toTexture(canvas, { repeat: 1, srgb: true });
  });
}

/** Aggregate export used by Materials.js. */
export const Textures = {
  concrete,
  runway,
  roadAsphalt,
  apronSlab,
  grass,
  waterNormal,
  metalPanels,
  glassSurface,
  foliageCard,
  palmFrond,
  softDisc,
  dropletSprite,
  white,
  setTextureQuality,
  disposeAllTextures,
  get anisotropy() {
    return anisotropy;
  },
  get canvasSupported() {
    return canvasSupported;
  },
  fallbackAniso: MAX_ANISO_FALLBACK,
};
