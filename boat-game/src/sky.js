/**
 * sky.js — 昼夜天穹 + 共享天空求值
 *
 * 关键：SKY_GLSL 里的 skyColor() 同时被「天穹球」和「水面反射」调用，
 *       因此水面的反射与真实天空严格一致（无需反射 RenderTarget）。
 *
 * 同时导出 POST_GLSL（ACES 色调映射 + sRGB），因为自定义 ShaderMaterial
 * 不参与 three 的后处理管线，需要手动做输出变换。
 */

import * as THREE from 'three';

const TWO_PI = Math.PI * 2;

/* ------------------------------------------------------------------ *
 *  后处理：ACES 色调映射 + sRGB 编码
 * ------------------------------------------------------------------ */
export const POST_GLSL = /* glsl */ `
vec3 nb_aces(vec3 x){
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 nb_srgb(vec3 col){
  vec3 lo = col * 12.92;
  vec3 hi = 1.055 * pow(max(col, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), col));
}
vec3 nb_output(vec3 col, float exposure){
  return nb_srgb(nb_aces(col * exposure));
}
`;

/* ------------------------------------------------------------------ *
 *  共享天空求值 GLSL
 * ------------------------------------------------------------------ */
export const SKY_GLSL = /* glsl */ `
#define NB_PI 3.14159265359

float nb_h31(vec3 p){
  return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453123);
}
float nb_h21(vec2 p){
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float nb_vnoise2(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = nb_h21(i);
  float b = nb_h21(i + vec2(1.0, 0.0));
  float c = nb_h21(i + vec2(0.0, 1.0));
  float d = nb_h21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float nb_fbm2(vec2 p){
  float s = 0.0, amp = 0.5;
  for (int i = 0; i < 5; i++){ s += amp * nb_vnoise2(p); p *= 2.03; amp *= 0.5; }
  return s;
}

// 程序化星空
float nb_stars(vec3 dir, float time){
  vec3 p = dir * 300.0;
  vec3 c = floor(p);
  float h = nb_h31(c);
  if (h < 0.9940) return 0.0;
  vec3 off = vec3(nb_h31(c + 11.0), nb_h31(c + 23.0), nb_h31(c + 37.0));
  float d = length(fract(p) - off);
  float tw = 0.65 + 0.35 * sin(time * 3.0 + h * 60.0);
  return smoothstep(0.30, 0.0, d) * tw * clamp((h - 0.9940) / 0.006, 0.0, 1.0);
}

// 程序化云层
float nb_clouds(vec3 dir, float time, float cover){
  if (dir.y < 0.015) return 0.0;
  vec2 uv = dir.xz / max(dir.y, 0.06);
  uv = uv * 0.32 + vec2(time * 0.006, time * 0.010);
  float n = nb_fbm2(uv);
  float c = smoothstep(1.0 - cover, 1.0 - cover + 0.45, n);
  c *= smoothstep(0.0, 0.22, dir.y);
  return clamp(c, 0.0, 1.0);
}

// 主函数：给定方向与天时光照，返回线性 HDR 天空色
vec3 skyColor(vec3 dir, vec3 sunDir, vec3 moonDir, float day, float time, float cloudCover){
  dir = normalize(dir);
  float h = clamp(dir.y, -1.0, 1.0);

  // 天空底色：地平线 → 天顶
  vec3 zenDay = vec3(0.10, 0.30, 0.68);
  vec3 horDay = vec3(0.58, 0.74, 0.90);
  vec3 zenNgt = vec3(0.008, 0.014, 0.040);
  vec3 horNgt = vec3(0.020, 0.035, 0.075);
  vec3 zen = mix(zenNgt, zenDay, day);
  vec3 hor = mix(horNgt, horDay, day);
  float g = pow(clamp(1.0 - max(h, 0.0), 0.0, 1.0), 2.4);
  vec3 col = mix(zen, hor, g);

  float sunEl = sunDir.y;

  // 黄昏 / 黎明暖色带：只在太阳贴近地平线时出现，白天与深夜都衰减为 0
  float duskLo = clamp((0.30 - sunEl) / 0.30, 0.0, 1.0);
  float duskHi = clamp((sunEl + 0.40) / 0.35, 0.0, 1.0);
  float dusk = duskLo * duskHi;
  vec2 sd2 = normalize(vec2(sunDir.x, sunDir.z) + 1e-4);
  float align = max(dot(normalize(vec2(dir.x, dir.z) + 1e-4), sd2), 0.0);
  float band = pow(align, 2.2) * pow(clamp(1.0 - max(h, 0.0), 0.0, 1.0), 1.4);
  col = mix(col, vec3(1.0, 0.42, 0.16), dusk * band * 0.85);
  col += vec3(1.0, 0.50, 0.22) * dusk * pow(clamp(1.0 - max(h, 0.0), 0.0, 1.0), 6.0) * 0.35;

  // 太阳盘 + 光晕
  float sdot = max(dot(dir, sunDir), 0.0);
  float sunUp = smoothstep(-0.08, 0.06, sunEl);
  col += vec3(1.0, 0.96, 0.88) * pow(sdot, 1400.0) * 12.0 * sunUp;
  col += vec3(1.0, 0.72, 0.42) * pow(sdot, 8.0) * 0.30 * sunUp;
  col += vec3(1.0, 0.55, 0.25) * pow(sdot, 2.0) * 0.06 * sunUp * (1.0 - day);

  // 月亮 + 光晕
  float mdot = max(dot(dir, moonDir), 0.0);
  float night = 1.0 - day;
  col += vec3(0.90, 0.93, 1.0) * pow(mdot, 2200.0) * 8.0 * night;
  col += vec3(0.55, 0.62, 0.85) * pow(mdot, 24.0) * 0.05 * night;

  // 星空
  if (night > 0.02 && h > -0.02){
    col += vec3(0.90, 0.94, 1.0) * nb_stars(dir, time) * night * smoothstep(-0.02, 0.15, h);
  }

  // 云
  float c = nb_clouds(dir, time, cloudCover);
  if (c > 0.001){
    float lit = clamp((sunEl + 0.12) / 0.40, 0.0, 1.0);
    vec3 cloudLit = mix(vec3(0.06, 0.08, 0.12), vec3(1.0, 0.98, 0.95), lit);
    cloudLit = mix(cloudLit, vec3(1.0, 0.60, 0.40), dusk * 0.7);
    float shade = 0.70 + 0.30 * pow(clamp(dir.y, 0.0, 1.0), 0.5);
    col = mix(col, cloudLit * shade, c * 0.92);
  }

  return col;
}
`;

/* ------------------------------------------------------------------ *
 *  JS 侧：天时计算
 * ------------------------------------------------------------------ */
export function celestial(timeOfDay) {
  const a = timeOfDay * TWO_PI - Math.PI / 2;
  const sunDir = new THREE.Vector3(Math.cos(a), Math.sin(a), Math.cos(a) * 0.32).normalize();
  const moonDir = sunDir.clone().multiplyScalar(-1);
  const day = THREE.MathUtils.smoothstep(sunDir.y, -0.06, 0.20);
  return { sunDir, moonDir, day };
}

/** 地平线颜色（供雾使用），与天穹地平线一致 */
export function horizonColorJS(timeOfDay, out = new THREE.Color()) {
  const { sunDir, day } = celestial(timeOfDay);
  out.setRGB(
    0.020 + (0.58 - 0.020) * day,
    0.035 + (0.74 - 0.035) * day,
    0.075 + (0.90 - 0.075) * day
  );
  const duskLo = THREE.MathUtils.clamp((0.30 - sunDir.y) / 0.30, 0.0, 1.0);
  const duskHi = THREE.MathUtils.clamp((sunDir.y + 0.40) / 0.35, 0.0, 1.0);
  const dusk = duskLo * duskHi;
  out.r += 0.42 * dusk;
  out.g += 0.16 * dusk;
  out.b += 0.02 * dusk;
  return out;
}

/* ------------------------------------------------------------------ *
 *  天穹网格
 * ------------------------------------------------------------------ */
export function createSky() {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uDay: { value: 1.0 },
    uCloud: { value: 0.42 },
    uExposure: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main(){
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader:
      POST_GLSL +
      SKY_GLSL +
      /* glsl */ `
      uniform float uTime, uDay, uCloud, uExposure;
      uniform vec3  uSunDir, uMoonDir;
      varying vec3  vDir;
      void main(){
        vec3 col = skyColor(normalize(vDir), uSunDir, uMoonDir, uDay, uTime, uCloud);
        gl_FragColor = vec4(nb_output(col, uExposure), 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 32), material);
  mesh.renderOrder = -1000;
  mesh.frustumCulled = false;
  mesh.name = 'sky';

  return { mesh, uniforms, material };
}
