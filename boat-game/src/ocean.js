/**
 * ocean.js — 高级水面
 *
 * 着色构成（逐像素）：
 *   · 多尺度滚动细节法线（程序化 FBM 法线贴图）→ 细碎波光 / choppy
 *   · 菲涅尔（Schlick, F0=0.02）混合「水体本色」与「解析式天空反射」
 *   · 次表面散射：朝阳的浪尖透光（青绿色）
 *   · 太阳/月亮镜面高光 + 高频闪光（glitter）
 *   · 雅可比压缩量 → 物理正确的波峰白沫，叠加丝絮状噪声
 *   · 船体 V 形尾迹泡沫 + 船体附近搅动白沫
 *   · 指数平方雾，与天空地平线色一致
 */

import * as THREE from 'three';
import { gerstnerGLSL, createWarpedOceanGeometry, generateNormalMap, generateFoamMap } from './waves.js';
import { SKY_GLSL, POST_GLSL } from './sky.js';

export function createOcean() {
  const normalMap = generateNormalMap(512, 6);
  const foamMap = generateFoamMap(256, 5);

  const uniforms = {
    uTime: { value: 0 },
    uSea: { value: 0.55 },
    uCenter: { value: new THREE.Vector2() },

    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uSunColor: { value: new THREE.Color(1, 0.96, 0.9) },
    uSunIntensity: { value: 3.0 },
    uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uMoonColor: { value: new THREE.Color(0.5, 0.62, 1.0) },
    uMoonIntensity: { value: 0.3 },
    uDay: { value: 1.0 },
    uCloud: { value: 0.4 },

    uDeep: { value: new THREE.Color().setRGB(0.008, 0.045, 0.075) },
    uShallow: { value: new THREE.Color().setRGB(0.035, 0.155, 0.185) },
    uScatter: { value: new THREE.Color().setRGB(0.09, 0.55, 0.42) },

    uFogColor: { value: new THREE.Color().setRGB(0.5, 0.68, 0.88) },
    uFogDensity: { value: 0.00175 },

    uBoatPos: { value: new THREE.Vector3() },
    uBoatVel: { value: new THREE.Vector3() },
    uExposure: { value: 1.0 },

    uNormalMap: { value: normalMap },
    uFoamMap: { value: foamMap },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    fog: false,
    vertexShader:
      gerstnerGLSL() +
      /* glsl */ `
      uniform float uTime;
      uniform float uSea;
      uniform vec2  uCenter;
      varying vec3  vWorld;
      varying vec3  vNormal;
      varying float vJac;

      void main(){
        // 网格跟随相机平移，但波浪在世界空间求值 → 无限海面且完全稳定
        vec3 wp = vec3(position.x + uCenter.x, position.y, position.z + uCenter.y);
        vec3 nrm; float jac;
        vec3 dp = gerstner(wp, uTime, uSea, nrm, jac);
        vWorld  = dp;
        vNormal = nrm;
        vJac    = jac;
        gl_Position = projectionMatrix * viewMatrix * vec4(dp, 1.0);
      }
    `,
    fragmentShader:
      POST_GLSL +
      SKY_GLSL +
      /* glsl */ `
      uniform sampler2D uNormalMap;
      uniform sampler2D uFoamMap;
      uniform float uTime, uSea, uDay, uCloud, uExposure;
      uniform float uSunIntensity, uMoonIntensity, uFogDensity;
      uniform vec3  uSunDir, uSunColor, uMoonDir, uMoonColor;
      uniform vec3  uDeep, uShallow, uScatter, uFogColor;
      uniform vec3  uBoatPos, uBoatVel;
      varying vec3  vWorld;
      varying vec3  vNormal;
      varying float vJac;

      void main(){
        vec3  V    = normalize(cameraPosition - vWorld);
        float dist = length(cameraPosition - vWorld);

        /* ---------- 细节法线（多尺度滚动 → 细碎波光/choppy） ---------- */
        float fade = 1.0 - smoothstep(90.0, 640.0, dist);
        vec2 uv1 = vWorld.xz * 0.055 + vec2( uTime * 0.013,  uTime * 0.009);
        vec2 uv2 = vWorld.xz * 0.019 + vec2(-uTime * 0.007,  uTime * 0.011);
        vec2 uv3 = vWorld.xz * 0.145 + vec2( uTime * 0.022, -uTime * 0.017);
        vec2 uv4 = vWorld.xz * 0.330 + vec2(-uTime * 0.033,  uTime * 0.028);
        vec2 d1 = texture2D(uNormalMap, uv1).xy * 2.0 - 1.0;
        vec2 d2 = texture2D(uNormalMap, uv2).xy * 2.0 - 1.0;
        vec2 d3 = texture2D(uNormalMap, uv3).xy * 2.0 - 1.0;
        vec2 d4 = texture2D(uNormalMap, uv4).xy * 2.0 - 1.0;
        vec2 det = d1 * 0.78 + d2 * 1.05 + d3 * (0.46 * fade) + d4 * (0.34 * fade);
        float detAmp = (0.30 + 1.10 * fade) * (0.60 + 0.82 * uSea);
        vec3 N = normalize(vNormal + vec3(det.x, 0.0, det.y) * detAmp);

        /* ---------- 菲涅尔 & 天空反射 ---------- */
        float NdV  = max(dot(N, V), 0.001);
        float fres = 0.02 + 0.98 * pow(1.0 - NdV, 5.0);
        vec3 R = reflect(-V, N);
        R.y = max(R.y, 0.012);
        R = normalize(R);
        vec3 sky = skyColor(R, uSunDir, uMoonDir, uDay, uTime, uCloud * 0.85);

        /* ---------- 水体本色 + 次表面散射 ---------- */
        float crest = clamp(vWorld.y / (2.4 * uSea + 0.35), -1.0, 2.0);
        vec3 body = mix(uDeep, uShallow, clamp(crest * 0.5 + 0.45, 0.0, 1.0));
        float sss = pow(max(dot(V, -uSunDir), 0.0), 2.4)
                  * smoothstep(0.15, 1.25, crest) * 1.7 * (0.20 + 0.80 * uDay);
        body += uScatter * sss * uSunIntensity;
        body *= 0.55 + 0.45 * smoothstep(0.12, 0.92, N.y);

        vec3 col = mix(body, sky, fres);

        /* ---------- 阳光 / 月光高光 ---------- */
        vec3  H  = normalize(uSunDir + V);
        float NdH = max(dot(N, H), 0.0);
        col += uSunColor * uSunIntensity * (pow(NdH, 1100.0) * 3.4 + pow(NdH, 64.0) * 0.11);

        vec3  Hm = normalize(uMoonDir + V);
        float NmH = max(dot(N, Hm), 0.0);
        col += uMoonColor * uMoonIntensity * (pow(NmH, 900.0) * 1.4 + pow(NmH, 42.0) * 0.035);

        /* ---------- 泡沫 ---------- */
        float fn  = texture2D(uFoamMap, vWorld.xz * 0.155 + vec2(uTime * 0.020, uTime * 0.026)).r;
        float fn2 = texture2D(uFoamMap, vWorld.xz * 0.048 - vec2(uTime * 0.010, uTime * 0.016)).r;
        float foamNoise = fn * 0.62 + fn2 * 0.38;

        float jacFoam  = smoothstep(0.90, 0.30, vJac);
        float crestFm  = smoothstep(0.55, 1.15, crest);
        float foam = (jacFoam * 0.95 + crestFm * 0.50) * smoothstep(0.34, 0.78, foamNoise + 0.16);
        foam *= smoothstep(0.10, 0.55, uSea + 0.22);

        /* ---------- 尾迹 ---------- */
        vec2  rel = vWorld.xz - uBoatPos.xz;
        float spd = length(uBoatVel.xz);
        float spdF = smoothstep(0.5, 4.5, spd);
        vec2  vdir = spd > 1e-3 ? normalize(uBoatVel.xz) : vec2(0.0, 1.0);
        float along = dot(rel, vdir);
        float lat   = dot(rel, vec2(-vdir.y, vdir.x));
        float t     = -along;
        float exLat = 1.35 + max(t, 0.0) * 0.33;
        float band  = exp(-pow((abs(lat) - exLat) * 0.55, 2.0)) * exp(-max(t, 0.0) * 0.05) * step(0.0, t);
        float wash  = exp(-dot(rel, rel) * 0.055) * 0.85;
        float wake  = (band * 0.9 + wash) * spdF * smoothstep(0.20, 0.60, foamNoise + 0.20);
        foam += wake;

        vec3 foamCol = mix(vec3(0.58, 0.66, 0.75), vec3(0.98, 0.99, 1.0), uDay);
        col = mix(col, foamCol, clamp(foam, 0.0, 1.0) * 0.93);

        /* ---------- 船体在水面的投影（近似） ---------- */
        if (uSunDir.y > 0.02) {
          vec3 sp = uBoatPos - uSunDir * (uBoatPos.y / max(uSunDir.y, 0.12));
          float sh = exp(-dot(vWorld.xz - sp.xz, vWorld.xz - sp.xz) * 0.085);
          col *= 1.0 - sh * 0.30 * smoothstep(0.03, 0.30, uSunDir.y) * uDay;
        }

        /* ---------- 雾 ---------- */
        float fg = 1.0 - exp(-uFogDensity * uFogDensity * dist * dist);
        col = mix(col, uFogColor, clamp(fg, 0.0, 1.0));

        gl_FragColor = vec4(nb_output(col, uExposure), 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(createWarpedOceanGeometry(950, 460, 2.0), material);
  mesh.frustumCulled = false;
  mesh.name = 'ocean';

  return { mesh, uniforms, material };
}
