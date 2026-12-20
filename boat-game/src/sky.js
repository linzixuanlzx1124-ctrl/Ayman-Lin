/**
 * sky.js — 程序化天空 + 昼夜系统
 *
 * skyColor() 是一段共享 GLSL：既用于天穹着色，也用于水面的"解析式天空反射"
 * （水面反射方向直接求值天空颜色，无需额外的反射 RenderTarget）。
 * 包含：大气渐变、黄昏暖色带、太阳/月亮本体与光晕、程序化星空、FBM 云层。
 */

import * as THREE from 'three';
import { TWO_PI } from './waves.js';

/** 手动 ACES 色调映射 + sRGB 编码（自定义 ShaderMaterial 不参与 three 的后处理管线，需自行处理） */
export const POST_GLSL = /* glsl */ `
vec3 nb_aces(vec3 x){
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
vec3 nb_srgb(vec3 c){
  return mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0)), vec3(0.4166667)) - 0.055, step(0.0031308, c));
}
vec4 nb_output(vec3 color, float exposure){
  return vec4(nb_srgb(nb_aces(color * exposure)), 1.0);
}
`;

export const SKY_GLSL = /* glsl */ `
float nb_hash13(vec3 p){
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float nb_hash12(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float nb_noise2(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = nb_hash12(i);
  float b = nb_hash12(i + vec2(1.0, 0.0));
  float c = nb_hash12(i + vec2(0.0, 1.0));
  float d = nb_hash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float nb_fbm2(vec2 p){
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { s += a * nb_noise2(p); p = p * 2.03 + 11.7; a *= 0.5; }
  return s;
}

// 方向 dir 上看到的天空辐射度（线性空间 HDR）
vec3 skyColor(vec3 dir, vec3 sunDir, vec3 moonDir, float day, float time, float cloudCover){
  dir = normalize(dir);
  float h  = clamp(dir.y, -1.0, 1.0);
  float up = pow(clamp(h, 0.0, 1.0), 0.5);

  vec3 zenDay   = vec3(0.045, 0.175, 0.52);
  vec3 horDay   = vec3(0.52, 0.70, 0.90);
  vec3 zenNight = vec3(0.006, 0.011, 0.030);
  vec3 horNight = vec3(0.020, 0.033, 0.070);

  vec3 zen = mix(zenNight, zenDay, day);
  vec3 hor = mix(horNight, horDay, day);
  vec3 col = mix(hor, zen, up);

  float sunDot = dot(dir, sunDir);
  float sd = max(sunDot, 0.0);

  col *= mix(0.42, 1.0, smoothstep(-0.38, 0.02, h));

  // 黄昏/拂晓暖色带
  float sunset = pow(1.0 - clamp(abs(sunDir.y), 0.0, 1.0), 3.0)
               * smoothstep(-0.30, 0.06, sunDir.y)
               * smoothstep(-0.28, 0.35, h);
  col += vec3(1.0, 0.40, 0.14) * sunset * (0.42 + 0.70 * sd) * 1.45;

  // 大气前向散射
  col += vec3(1.0, 0.72, 0.42) * pow(sd, 5.0)   * 0.28 * smoothstep(-0.15, 0.25, sunDir.y);
  col += vec3(1.0, 0.55, 0.25) * pow(sd, 1.6)   * 0.15 * smoothstep(-0.28, 0.05, sunDir.y);

  // 星空
  float night = 1.0 - smoothstep(-0.06, 0.14, sunDir.y);
  if (night > 0.002) {
    vec3 cell = floor(dir * 230.0);
    float hr = nb_hash13(cell);
    float star = smoothstep(0.9964, 0.9996, hr);
    float tw = 0.55 + 0.45 * sin(time * 2.3 + hr * 91.0);
    col += star * tw * night * vec3(0.86, 0.91, 1.0) * 3.4;
  }

  // 云层
  float cy = max(h, 0.05);
  vec2 cuv = dir.xz / cy * 0.5;
  float w = time * 0.010;
  float c1 = nb_fbm2(cuv + vec2(w, w * 0.35));
  float c2 = nb_fbm2(cuv * 2.35 - vec2(w * 1.7, w * 0.6));
  float dens = smoothstep(0.50 - cloudCover * 0.40, 0.80 - cloudCover * 0.22, c1 * 0.66 + c2 * 0.34);
  dens *= smoothstep(0.02, 0.30, h);

  vec3 cloudLit = mix(vec3(0.42, 0.47, 0.58), vec3(1.0, 0.99, 0.96), day);
  cloudLit = mix(cloudLit, vec3(1.0, 0.52, 0.30), clamp(sunset * 1.2, 0.0, 1.0) * (0.35 + 0.65 * sd));
  float cl = mix(0.08, 1.0, smoothstep(-0.12, 0.28, sunDir.y));
  col = mix(col, cloudLit * cl * (0.5 + 0.9 * (0.35 + 0.65 * sd)), clamp(dens, 0.0, 1.0) * 0.93);

  // 太阳本体 + 光晕
  float sunDisc = smoothstep(0.99966, 0.99993, sunDot);
  vec3 sunTint = mix(vec3(1.0, 0.42, 0.16), vec3(1.0, 0.96, 0.88), smoothstep(0.0, 0.30, sunDir.y));
  col += sunTint * sunDisc * 16.0 * smoothstep(-0.05, 0.03, sunDir.y);
  col += sunTint * pow(sd, 420.0) * 1.7 * smoothstep(-0.08, 0.10, sunDir.y);

  // 月亮
  float md = dot(dir, moonDir);
  float moonVis = 1.0 - smoothstep(-0.05, 0.12, sunDir.y);
  vec3 moonCol = vec3(0.82, 0.88, 1.0);
  col += moonCol * smoothstep(0.99958, 0.99990, md) * 5.0 * moonVis;
  col += moonCol * pow(max(md, 0.0), 160.0) * 0.35 * moonVis;
  col += moonCol * pow(max(md, 0.0), 6.0)   * 0.045 * moonVis;

  return col;
}
`;

/* ------------------------------------------------------------------ *
 *  太阳 / 月亮轨迹
 * ------------------------------------------------------------------ */
export function celestial(timeOfDay) {
  // timeOfDay: 0=午夜, 0.25=日出, 0.5=正午, 0.75=日落
  const a = timeOfDay * TWO_PI - Math.PI * 0.5;
  const sunDir = new THREE.Vector3(Math.cos(a), Math.sin(a), Math.cos(a) * 0.32).normalize();
  const moonDir = new THREE.Vector3(-Math.cos(a), -Math.sin(a), -Math.cos(a) * 0.32).normalize();
  const day = THREE.MathUtils.smoothstep(sunDir.y, -0.06, 0.20);
  const elevation = sunDir.y;
  return { sunDir, moonDir, day, elevation, a };
}

/** CPU 侧近似地平线颜色，用于雾色 */
export function horizonColorJS(day, elevation, target = new THREE.Color()) {
  const horDay = [0.52, 0.70, 0.90];
  const horNight = [0.020, 0.033, 0.070];
  const r = horNight[0] + (horDay[0] - horNight[0]) * day;
  const g = horNight[1] + (horDay[1] - horNight[1]) * day;
  const b = horNight[2] + (horDay[2] - horNight[2]) * day;
  const sunset = Math.pow(1 - Math.min(Math.abs(elevation), 1), 3) * THREE.MathUtils.smoothstep(elevation, -0.30, 0.06);
  target.setRGB(
    r + 0.55 * sunset,
    g + 0.22 * sunset,
    b + 0.06 * sunset,
    THREE.LinearSRGBColorSpace
  );
  return target;
}

/* ------------------------------------------------------------------ *
 *  天穹
 * ------------------------------------------------------------------ */
export function createSky() {
  const uniforms = {
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uDay: { value: 1 },
    uTime: { value: 0 },
    uCloud: { value: 0.4 },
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
      uniform vec3 uSunDir;
      uniform vec3 uMoonDir;
      uniform float uDay;
      uniform float uTime;
      uniform float uCloud;
      uniform float uExposure;
      varying vec3 vDir;
      void main(){
        vec3 col = skyColor(normalize(vDir), uSunDir, uMoonDir, uDay, uTime, uCloud);
        gl_FragColor = nb_output(col, uExposure);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 32), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.name = 'sky';

  return { mesh, uniforms };
}
