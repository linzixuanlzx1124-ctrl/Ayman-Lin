/**
 * waves.js — 海洋波浪核心
 *
 * 设计要点：
 *  1) 一份「波谱定义」同时驱动 GPU 顶点位移与 CPU 浮力采样，保证船与水面严格吻合。
 *  2) GPU 使用 Gerstner 波（含水平位移），在顶点着色器里解析计算切线/副切线，
 *     可得到解析法线以及 Jacobian（水平压缩量）——这是物理正确的波峰泡沫来源。
 *  3) CPU 侧用不动点迭代反解 Gerstner 的水平位移，从而在任意世界坐标 (x,z) 上
 *     求出真正的水面高度与法线，供四点浮力使用。
 */

import * as THREE from 'three';

/* ------------------------------------------------------------------ *
 *  波谱定义（单位：米 / 秒）
 *  方向为 XZ 平面方向，steepness 之和需 < 1，否则波会自交翻卷
 * ------------------------------------------------------------------ */
export const WAVES = [
  { dx: 1.00, dy: 0.28, steep: 0.200, len: 120 },
  { dx: 0.86, dy: -0.50, steep: 0.160, len: 84 },
  { dx: 0.78, dy: 0.62, steep: 0.120, len: 56 },
  { dx: 0.62, dy: -0.78, steep: 0.090, len: 38 },
  { dx: 0.55, dy: 0.83, steep: 0.070, len: 26 },
  { dx: 0.96, dy: -0.28, steep: 0.050, len: 19 },
];

const G = 9.8;

/** 海况预设：steep 全局倍率 + 环境参数 */
export const SEA_STATES = [
  { key: 'calm', name: '微风细浪', factor: 0.30, wind: 7.0, fog: 0.00120, rain: 0, cloud: 0.25, tint: 0.00 },
  { key: 'moderate', name: '中浪航行', factor: 0.55, wind: 13.5, fog: 0.00175, rain: 0, cloud: 0.42, tint: 0.05 },
  { key: 'rough', name: '大风浪', factor: 0.85, wind: 21.0, fog: 0.00235, rain: 0, cloud: 0.66, tint: 0.14 },
  { key: 'storm', name: '风暴', factor: 1.25, wind: 31.0, fog: 0.00320, rain: 1, cloud: 0.92, tint: 0.26 },
];

export const PI = Math.PI;
export const TWO_PI = Math.PI * 2;

/* ------------------------------------------------------------------ *
 *  GLSL：把波谱内联成常量调用（避免 uniform 数组 + 动态索引的兼容问题）
 * ------------------------------------------------------------------ */
export function gerstnerGLSL() {
  const calls = WAVES.map(
    (w) =>
      `  disp += gerstnerWave(vec2(${w.dx.toFixed(4)}, ${w.dy.toFixed(4)}), ${w.steep.toFixed(4)}, ${w.len.toFixed(3)}, p, t, sea, tangent, binormal);`
  ).join('\n');

  return /* glsl */ `
#define NB_G 6.28318530718

// 单个 Gerstner 波：返回位移，并把 ∂p/∂x、∂p/∂z 累加到 tangent / binormal
vec3 gerstnerWave(vec2 dir, float steepness, float wavelength, vec3 p, float t, float sea,
                  inout vec3 tangent, inout vec3 binormal) {
  float s = steepness * sea;
  float k = NB_G / wavelength;
  float c = sqrt(9.8 / k);
  vec2  d = normalize(dir);
  float f = k * (dot(d, p.xz) - c * t);
  float a = s / k;
  float sf = sin(f), cf = cos(f);
  tangent  += vec3(-d.x * d.x * (s * sf),  d.x * (s * cf), -d.x * d.y * (s * sf));
  binormal += vec3(-d.x * d.y * (s * sf),  d.y * (s * cf), -d.y * d.y * (s * sf));
  return vec3(d.x * (a * cf), a * sf, d.y * (a * cf));
}

// 完整海面：输出位移后世界坐标，nrm = 解析法线，jac = 雅可比（<1 表示水平压缩 → 起白沫）
vec3 gerstner(vec3 p, float t, float sea, out vec3 nrm, out float jac) {
  vec3 tangent  = vec3(1.0, 0.0, 0.0);
  vec3 binormal = vec3(0.0, 0.0, 1.0);
  vec3 disp = vec3(0.0);
${calls}
  nrm = normalize(cross(binormal, tangent));
  jac = tangent.x * binormal.z - binormal.x * tangent.z;
  return p + disp;
}
`;
}

/* ------------------------------------------------------------------ *
 *  CPU 采样器：与 GLSL 完全等价，供船体浮力使用
 * ------------------------------------------------------------------ */
export class OceanSampler {
  constructor(waves = WAVES) {
    this.waves = waves.map((w) => {
      const d = new THREE.Vector2(w.dx, w.dy).normalize();
      const k = TWO_PI / w.len;
      return { dx: d.x, dy: d.y, steep: w.steep, k, c: Math.sqrt(G / k) };
    });
  }

  /**
   * 求世界坐标 (x, z) 处的水面高度与法线。
   * Gerstner 波会把点水平推移，因此需要反解：base = target - disp_xz(base)
   */
  sample(x, z, t, sea, out = { y: 0, nx: 0, ny: 1, nz: 0 }) {
    // --- 反解基础坐标（不动点迭代，收敛很快） ---
    let px = x, pz = z;
    for (let it = 0; it < 4; it++) {
      let dx = 0, dz = 0;
      for (const w of this.waves) {
        const s = w.steep * sea;
        const f = w.k * (w.dx * px + w.dy * pz - w.c * t);
        const a = s / w.k;
        dx += w.dx * a * Math.cos(f);
        dz += w.dy * a * Math.cos(f);
      }
      px = x - dx;
      pz = z - dz;
    }

    // --- 在基础坐标上求高度与导数 ---
    let y = 0;
    let tx = 1, ty = 0, tz = 0; // ∂p/∂x
    let bx = 0, by = 0, bz = 1; // ∂p/∂z
    for (const w of this.waves) {
      const s = w.steep * sea;
      const f = w.k * (w.dx * px + w.dy * pz - w.c * t);
      const sf = Math.sin(f), cf = Math.cos(f);
      const a = s / w.k;
      y += a * sf;
      tx += -w.dx * w.dx * (s * sf); ty += w.dx * (s * cf); tz += -w.dx * w.dy * (s * sf);
      bx += -w.dx * w.dy * (s * sf); by += w.dy * (s * cf); bz += -w.dy * w.dy * (s * sf);
    }
    // cross(binormal, tangent)
    let nx = by * tz - bz * ty;
    let ny = bz * tx - bx * tz;
    let nz = bx * ty - by * tx;
    const inv = 1 / (Math.hypot(nx, ny, nz) || 1);

    out.y = y;
    out.nx = nx * inv; out.ny = ny * inv; out.nz = nz * inv;
    return out;
  }

  /**
   * 水粒子的轨道速度（Gerstner 位移对时间的解析导数）。
   * 船体与水的相对速度决定了阻力方向，因此才有"被浪推着走"的效果。
   */
  sampleVelocity(x, z, t, sea, out = { x: 0, y: 0, z: 0 }) {
    let px = x, pz = z;
    for (let it = 0; it < 4; it++) {
      let dx = 0, dz = 0;
      for (const w of this.waves) {
        const s = w.steep * sea;
        const f = w.k * (w.dx * px + w.dy * pz - w.c * t);
        const a = s / w.k;
        dx += w.dx * a * Math.cos(f);
        dz += w.dy * a * Math.cos(f);
      }
      px = x - dx;
      pz = z - dz;
    }
    let vx = 0, vy = 0, vz = 0;
    for (const w of this.waves) {
      const s = w.steep * sea;
      const f = w.k * (w.dx * px + w.dy * pz - w.c * t);
      const sc = s * w.c;
      const sf = Math.sin(f);
      vx += w.dx * sc * sf;
      vy += sc * Math.cos(f);
      vz += w.dy * sc * sf;
    }
    out.x = vx; out.y = vy; out.z = vz;
    return out;
  }

  /** 当前海况下的显著波高（用于 HUD 显示，粗略 4σ 近似） */
  significantHeight(sea) {
    let m0 = 0;
    for (const w of this.waves) {
      const a = (w.steep * sea) / w.k;
      m0 += 0.5 * a * a;
    }
    return 4 * Math.sqrt(m0);
  }
}

/* ------------------------------------------------------------------ *
 *  程序化贴图（无需外部资源）
 * ------------------------------------------------------------------ */

// 可平铺的 value noise
function vnoise(x, y, period, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = (n, p) => ((n % p) + p) % p;
  const h = (a, b) => {
    let s = Math.sin(a * 127.1 + b * 311.7 + seed * 74.7) * 43758.5453123;
    return s - Math.floor(s);
  };
  const x0 = w(xi, period), x1 = w(xi + 1, period);
  const y0 = w(yi, period), y1 = w(yi + 1, period);
  const a = h(x0, y0), b = h(x1, y0), c = h(x0, y1), d = h(x1, y1);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x, y, baseFreq, octaves, seed) {
  let amp = 0.5, sum = 0, norm = 0, freq = baseFreq, period = Math.max(2, Math.round(baseFreq));
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(x * freq, y * freq, period, seed + o);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
    period *= 2;
  }
  return sum / norm;
}

/**
 * 生成可平铺的法线贴图：多倍频 FBM 高度场 → 中心差分求法线
 * 返回 THREE.DataTexture（线性数据贴图）
 */
export function generateNormalMap(size = 512, octaves = 6) {
  const h = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      h[y * size + x] = fbm(x / size, y / size, 4, octaves, 11.7);
    }
  }
  const data = new Uint8Array(size * size * 4);
  const S = 2.4; // 法线强度
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const l = h[y * size + ((x - 1 + size) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const u = h[((y - 1 + size) % size) * size + x];
      const d = h[((y + 1) % size) * size + x];
      let nx = (l - r) * S, ny = (u - d) * S, nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      const i = (y * size + x) * 4;
      data[i] = (nx * inv * 0.5 + 0.5) * 255;
      data[i + 1] = (ny * inv * 0.5 + 0.5) * 255;
      data[i + 2] = (nz * inv * 0.5 + 0.5) * 255;
      data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

/** 生成可平铺的泡沫噪声（灰度） */
export function generateFoamMap(size = 256, octaves = 5) {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let n = fbm(x / size, y / size, 6, octaves, 3.1);
      // 拉伸对比：让泡沫呈丝絮状
      n = Math.min(1, Math.max(0, (n - 0.35) * 1.9));
      const v = n * 255;
      const i = (y * size + x) * 4;
      data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 非均匀（径向加密）海面网格：靠近相机处网格密、远处稀疏，
 * 用极少的顶点覆盖极大的范围，同时保证近处细节。
 */
export function createWarpedOceanGeometry(halfSize, segments, warp = 2.0) {
  const geo = new THREE.BufferGeometry();
  const n = segments + 1;
  const pos = new Float32Array(n * n * 3);
  const uv = new Float32Array(n * n * 2);
  const warp1 = (s) => Math.sign(s) * Math.pow(Math.abs(s), warp) * halfSize;

  for (let j = 0; j < n; j++) {
    const v = (j / segments) * 2 - 1;
    const z = warp1(v);
    for (let i = 0; i < n; i++) {
      const u = (i / segments) * 2 - 1;
      const k = (j * n + i) * 3;
      pos[k] = warp1(u);
      pos[k + 1] = 0;
      pos[k + 2] = z;
      const m = (j * n + i) * 2;
      uv[m] = i / segments;
      uv[m + 1] = j / segments;
    }
  }
  const idx = new Uint32Array(segments * segments * 6);
  let p = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx[p++] = a; idx[p++] = c; idx[p++] = b;
      idx[p++] = b; idx[p++] = c; idx[p++] = d;
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), halfSize * 1.8);
  return geo;
}
