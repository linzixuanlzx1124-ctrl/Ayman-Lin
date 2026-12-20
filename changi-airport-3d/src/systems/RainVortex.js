/**
 * RainVortex.js — PHASE 03: Jewel's Rain Vortex.
 *
 * The real feature is a ~40 m ring of falling water that spirals down from the
 * oculus into a pool at the base of the Forest Valley. It is explicitly NOT a
 * static blue cylinder, so it is assembled from five cooperating layers:
 *
 *   A. Flow        — a helical water curtain (custom GLSL: procedural flow
 *                    noise, fresnel rim, sun specular, vertical streaks).
 *   B. Particles   — GPU point clouds for falling droplets and fine mist; all
 *                    motion is computed in the vertex shader from per-point
 *                    seeds, so the CPU never touches particle positions.
 *   C. Impact      — a splash burst + expanding ripple field generated in the
 *                    pool shader, plus a rising spray cloud.
 *   D. Pool        — an animated water surface with scrolling normal maps,
 *                    Fresnel sky reflection, radial ripples and sun glitter.
 *   E. Audio       — procedurally synthesised waterfall ambience via the Web
 *                    Audio API (no audio files, nothing to fail to load).
 *
 * Layered with distance culling: beyond `cullDistance` from the camera the
 * whole group is hidden and its update work is skipped, so walking the runways
 * costs nothing.
 *
 * Geometry dimensions come from Layout.JEWEL (vortexHeight 40 m is VERIFIED;
 * the ring radii are APPROX scale-derived).
 */

import * as THREE from 'three';
import { bus } from '../core/Events.js';
import { JEWEL, place } from '../world/Layout.js';
import { Textures } from '../materials/Textures.js';
import { makeRng } from '../world/GeoUtil.js';

const TAU = Math.PI * 2;

/* ------------------------------------------------------------------ */
/* shared GLSL helpers                                                 */
/* ------------------------------------------------------------------ */

const NOISE_GLSL = `
float rvHash(vec2 p) {
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
float rvNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = rvHash(i);
  float b = rvHash(i + vec2(1.0, 0.0));
  float c = rvHash(i + vec2(0.0, 1.0));
  float d = rvHash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float rvFbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 3; i++) {
    v += a * rvNoise(p);
    p *= 2.03;
    a *= 0.5;
  }
  return v;
}
`;

/* ------------------------------------------------------------------ */
/* A. water curtain                                                    */
/* ------------------------------------------------------------------ */

const SHEET_VERT = `
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vNrm;
void main() {
  vUv = uv;
  vNrm = normalize(mat3(modelMatrix) * normal);
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const SHEET_FRAG = `
uniform float uTime;
uniform vec3 uTint;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uOpacity;
varying vec2 vUv;
varying vec3 vWorld;
varying vec3 vNrm;
${NOISE_GLSL}
void main() {
  // Two scrolling noise fields: a slow broad flow and a fast fine streak.
  float broad = rvFbm(vec2(vUv.x * 16.0, vUv.y * 5.0 - uTime * 0.30));
  float fine = rvNoise(vec2(vUv.x * 46.0 + 3.0, vUv.y * 18.0 - uTime * 0.95));
  float flow = broad * 0.62 + fine * 0.38;

  // Densities vary along the fall; the curtain is a touch thinner at the lip.
  float alpha = smoothstep(0.24, 0.86, flow);
  alpha *= mix(0.72, 1.0, smoothstep(0.0, 0.12, vUv.y));

  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - abs(dot(V, vNrm)), 2.0);

  vec3 col = uTint * (0.72 + 0.65 * flow);
  col += vec3(1.0) * fres * 0.55;
  // Sun glitter on the falling water.
  vec3 H = normalize(V + normalize(uSunDir));
  col += uSunColor * pow(max(dot(vNrm, H), 0.0), 28.0) * 0.7;

  gl_FragColor = vec4(col, clamp(alpha * uOpacity, 0.0, 1.0));
}`;

/* ------------------------------------------------------------------ */
/* B/C. GPU particles                                                  */
/* ------------------------------------------------------------------ */

const PARTICLE_VERT = `
attribute vec3 aSeed;   // x: angle, y: radius factor, z: fall speed
attribute float aPhase; // 0..1 lifetime offset
uniform float uTime;
uniform float uTop;
uniform float uBottom;
uniform float uTopR;
uniform float uBottomR;
uniform float uSize;
uniform float uScale;   // viewport px scaling
uniform float uSpread;
uniform float uRise;
varying float vFade;
void main() {
  float t = fract(aPhase + uTime * aSeed.z * 0.06);
  float y = mix(uTop, uBottom, t);
  if (uRise > 0.5) y = uBottom + t * uRise;              // mist rises instead
  float r = mix(uTopR, uBottomR, t) * aSeed.y * uSpread;
  float ang = aSeed.x + t * 2.4;                          // swirl with the vortex
  vec3 p = vec3(cos(ang) * r, y, sin(ang) * r);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * uScale / max(0.001, -mv.z);
  // Fade in at birth, out at the end, so nothing pops.
  vFade = smoothstep(0.0, 0.1, t) * (1.0 - smoothstep(0.82, 1.0, t));
}`;

const PARTICLE_FRAG = `
uniform sampler2D uSprite;
uniform vec3 uColor;
uniform float uIntensity;
varying float vFade;
void main() {
  vec4 tex = texture2D(uSprite, gl_PointCoord);
  float a = tex.a * vFade * uIntensity;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}`;

/* ------------------------------------------------------------------ */
/* D. pool                                                             */
/* ------------------------------------------------------------------ */

const POOL_VERT = `
varying vec3 vWorld;
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 w = modelMatrix * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const POOL_FRAG = `
uniform float uTime;
uniform sampler2D uNormal;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uDeep;
uniform vec3 uShallow;
uniform vec3 uSky;
uniform vec2 uCenter;
uniform float uRadius;
varying vec3 vWorld;
varying vec2 vUv;
void main() {
  vec2 toC = vWorld.xz - uCenter;
  float dist = length(toC);
  vec2 dir = toC / max(dist, 0.001);

  // Two crossed scrolling normal layers => a living, non-repeating surface.
  vec3 n1 = texture2D(uNormal, vWorld.xz * 0.030 + vec2(uTime * 0.010, uTime * 0.013)).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(uNormal, vWorld.xz * 0.061 - vec2(uTime * 0.017, uTime * 0.009)).xyz * 2.0 - 1.0;
  vec2 nrm = (n1.xy + n2.xy) * 0.5;

  // C. impact ripples radiating from where the vortex meets the pool.
  float ripple = sin(dist * 0.85 - uTime * 3.1) * exp(-dist * 0.045) * 0.55
               + sin(dist * 0.42 - uTime * 1.9) * exp(-dist * 0.030) * 0.40;
  nrm += dir * ripple * 0.16;

  vec3 N = normalize(vec3(nrm.x * 0.55, 1.0, nrm.y * 0.55));
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(dot(V, N), 0.0), 4.0);

  vec3 base = mix(uDeep, uShallow, 0.5 + 0.5 * ripple);
  vec3 col = mix(base, uSky, clamp(fres, 0.0, 1.0));

  vec3 H = normalize(V + normalize(uSunDir));
  float spec = pow(max(dot(N, H), 0.0), 220.0);
  col += uSunColor * spec * 1.3;

  // Whitewater churn around the impact point.
  col += vec3(1.0) * smoothstep(16.0, 3.0, dist) * 0.14 * abs(ripple);

  gl_FragColor = vec4(col, 0.93);
}`;

/* ------------------------------------------------------------------ */
/* E. audio                                                            */
/* ------------------------------------------------------------------ */

/**
 * Procedural waterfall ambience: two looping noise buffers (a low rumble and a
 * bright hiss) through filtered gains, with a slow LFO so it breathes. Nothing
 * is fetched from the network. The context is only created after a user
 * gesture, honouring mobile autoplay policies.
 */
class VortexAudio {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.volume = 0.6;
    this._nodes = null;
  }

  _noiseBuffer(ctx, seconds) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      // Brownian-ish low-pass gives a fuller, less "static" hiss.
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2 + white * 0.25;
    }
    return buf;
  }

  ensure() {
    if (this.ctx) return this.ctx;
    const Ctx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!Ctx) return null;
    try {
      this.ctx = new Ctx();
    } catch (err) {
      console.warn('[vortex] audio unavailable', err);
      this.ctx = null;
    }
    return this.ctx;
  }

  start() {
    const ctx = this.ensure();
    if (!ctx || this.started) return;
    try {
      if (ctx.state === 'suspended') ctx.resume();

      const master = ctx.createGain();
      master.gain.value = this.volume;
      master.connect(ctx.destination);

      const rumble = ctx.createBufferSource();
      rumble.buffer = this._noiseBuffer(ctx, 4);
      rumble.loop = true;
      const rumbleLP = ctx.createBiquadFilter();
      rumbleLP.type = 'lowpass';
      rumbleLP.frequency.value = 420;
      const rumbleGain = ctx.createGain();
      rumbleGain.gain.value = 0.5;

      const hiss = ctx.createBufferSource();
      hiss.buffer = this._noiseBuffer(ctx, 4);
      hiss.loop = true;
      hiss.playbackRate.value = 1.6;
      const hissHP = ctx.createBiquadFilter();
      hissHP.type = 'highpass';
      hissHP.frequency.value = 1400;
      const hissGain = ctx.createGain();
      hissGain.gain.value = 0.22;

      // Slow breath so the ambience is not obviously looped.
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.07;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.12;
      lfo.connect(lfoGain);
      lfoGain.connect(rumbleGain.gain);

      rumble.connect(rumbleLP).connect(rumbleGain).connect(master);
      hiss.connect(hissHP).connect(hissGain).connect(master);

      rumble.start();
      hiss.start();
      lfo.start();

      this._nodes = { master, rumble, hiss, lfo };
      this.started = true;
    } catch (err) {
      console.warn('[vortex] audio start failed', err);
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this._nodes && this._nodes.master) {
      const t = this.ctx.currentTime;
      this._nodes.master.gain.setTargetAtTime(this.volume, t, 0.1);
    }
  }

  dispose() {
    if (!this._nodes) return;
    try {
      this._nodes.rumble.stop();
      this._nodes.hiss.stop();
      this._nodes.lfo.stop();
      this._nodes.master.disconnect();
    } catch (err) {
      /* already stopped */
    }
    this._nodes = null;
    if (this.ctx && this.ctx.close) this.ctx.close();
    this.ctx = null;
    this.started = false;
  }
}

/* ------------------------------------------------------------------ */
/* system                                                             */
/* ------------------------------------------------------------------ */

export class RainVortex {
  constructor() {
    this.name = 'rain-vortex';
    this.cullDistance = 900;
    this.time = 0;
    this.visible = true;
    this._sheetUniforms = null;
    this._particles = [];
    this._poolUniforms = null;
    this._off = [];
  }

  init(engine) {
    this.engine = engine;
    const preset = engine.preset;
    const center = place(JEWEL.a, JEWEL.p, 0);

    this.group = new THREE.Group();
    this.group.name = 'rain-vortex';
    this.group.position.set(center.x, 0, center.z);
    engine.scene.add(this.group);

    // Verified ~40 m fall; radii are APPROX scale-derived from the site plan.
    this.topY = JEWEL.vortexHeight;          // 40
    this.bottomY = 1.4;
    this.topR = JEWEL.vortexTopRadius;        // 9.5
    this.bottomR = JEWEL.vortexBottomRadius;  // 12.5

    this._buildSheet(preset);
    this._buildParticles(preset);
    this._buildPool(preset);

    this.audio = new VortexAudio();

    this._off = [
      bus.on('time:changed', (p) => this._onTime(p)),
      bus.on('audio:enabled', () => this.audio && this.audio.start()),
      bus.on('audio:volume', (p) => p && this.audio && this.audio.setVolume(p.volume)),
      bus.on('engine:resize', () => this._updateScale()),
      bus.on('engine:preset', (p) => this._onPreset(p)),
    ];

    this._updateScale();
  }

  /* ---------------- A. falling water curtain ---------------- */

  _buildSheet(preset) {
    const seg = Math.max(24, Math.floor(preset.waterfallSegments || 64));
    const rings = 40;
    const pos = [];
    const nrm = [];
    const uv = [];
    const idx = [];
    const turns = JEWEL.vortexSpiralTurns || 0.55;

    for (let j = 0; j <= rings; j++) {
      const t = j / rings;
      const y = this.topY + (this.bottomY - this.topY) * t;
      // Flare gently outwards; add a slight waist so it reads as falling water.
      let r = this.topR + (this.bottomR - this.topR) * Math.pow(t, 0.75);
      r *= 1.0 - 0.10 * Math.sin(Math.PI * t);
      const twist = t * turns * TAU;
      for (let i = 0; i <= seg; i++) {
        const ang = (i / seg) * TAU + twist;
        const cx = Math.cos(ang);
        const cz = Math.sin(ang);
        pos.push(cx * r, y, cz * r);
        nrm.push(cx, 0, cz);
        uv.push(i / seg, t);
      }
    }
    const stride = seg + 1;
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < seg; i++) {
        const a = j * stride + i;
        const b = a + 1;
        const c = a + stride;
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeBoundingSphere();

    this._sheetUniforms = {
      uTime: { value: 0 },
      uTint: { value: new THREE.Color(0xdcecf4) },
      uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) },
      uSunColor: { value: new THREE.Color(0xfff4e0) },
      uOpacity: { value: 0.9 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this._sheetUniforms,
      vertexShader: SHEET_VERT,
      fragmentShader: SHEET_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });
    this.sheet = new THREE.Mesh(geo, mat);
    this.sheet.name = 'vortex-sheet';
    this.sheet.frustumCulled = true;
    this.group.add(this.sheet);
  }

  /* ---------------- B/C. GPU particle layers ---------------- */

  _makeParticles(count, opts) {
    const rng = makeRng(opts.seed || 4242);
    const n = Math.max(1, count | 0);
    const seed = new Float32Array(n * 3);
    const phase = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      seed[i * 3] = rng() * TAU;
      seed[i * 3 + 1] = opts.radiusFactorMin + rng() * (opts.radiusFactorMax - opts.radiusFactorMin);
      seed[i * 3 + 2] = opts.speedMin + rng() * (opts.speedMax - opts.speedMin);
      phase[i] = rng();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 3));
    geo.setAttribute('aPhase', new THREE.Float32BufferAttribute(phase, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, (this.topY + this.bottomY) / 2, 0), 60);

    const uniforms = {
      uTime: { value: 0 },
      uTop: { value: this.topY },
      uBottom: { value: this.bottomY },
      uTopR: { value: this.topR },
      uBottomR: { value: this.bottomR },
      uSize: { value: opts.size },
      uScale: { value: 600 },
      uSpread: { value: opts.spread },
      uRise: { value: opts.rise ? 1.0 : 0.0 },
      uSprite: { value: opts.sprite },
      uColor: { value: new THREE.Color(opts.color) },
      uIntensity: { value: opts.intensity ?? 0.9 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const points = new THREE.Points(geo, mat);
    points.name = opts.name;
    points.frustumCulled = true;
    this.group.add(points);
    const entry = { points, uniforms, rise: !!opts.rise };
    this._particles.push(entry);
    return entry;
  }

  _buildParticles(preset) {
    const p = preset.waterParticles || { droplets: 900, mist: 260, spray: 420 };
    const s = preset.particleScale || 1;

    this._makeParticles(p.droplets, {
      name: 'vortex-droplets',
      seed: 1101,
      sprite: Textures.dropletSprite(),
      color: 0xdff0f8,
      size: 26 * s,
      spread: 1.0,
      speedMin: 0.55,
      speedMax: 1.35,
      radiusFactorMin: 0.86,
      radiusFactorMax: 1.14,
      intensity: 0.85,
    });

    this._makeParticles(p.mist, {
      name: 'vortex-mist',
      seed: 2202,
      sprite: Textures.softDisc(),
      color: 0xcfe3ee,
      size: 120 * s,
      spread: 1.5,
      rise: true,
      speedMin: 0.18,
      speedMax: 0.42,
      radiusFactorMin: 0.2,
      radiusFactorMax: 1.1,
      intensity: 0.32,
    });

    this._makeParticles(p.spray, {
      name: 'vortex-spray',
      seed: 3303,
      sprite: Textures.softDisc(),
      color: 0xeaf4fa,
      size: 60 * s,
      spread: 1.25,
      rise: true,
      speedMin: 0.35,
      speedMax: 0.85,
      radiusFactorMin: 0.6,
      radiusFactorMax: 1.35,
      intensity: 0.4,
    });
  }

  /* ---------------- D. pool ---------------- */

  _buildPool(preset) {
    const r = JEWEL.poolRadius;
    const geo = new THREE.CircleGeometry(r + 0.6, 96);
    geo.rotateX(-Math.PI / 2);
    this._poolUniforms = {
      uTime: { value: 0 },
      uNormal: { value: Textures.waterNormal() },
      uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) },
      uSunColor: { value: new THREE.Color(0xfff4e0) },
      uDeep: { value: new THREE.Color(0x0b2630) },
      uShallow: { value: new THREE.Color(0x14424c) },
      uSky: { value: new THREE.Color(0x9fc4dd) },
      uCenter: { value: new THREE.Vector2(0, 0) },
      uRadius: { value: r },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this._poolUniforms,
      vertexShader: POOL_VERT,
      fragmentShader: POOL_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.pool = new THREE.Mesh(geo, mat);
    this.pool.name = 'vortex-pool';
    this.pool.position.set(0, 0.6, 0);
    this.pool.renderOrder = 2;
    this.group.add(this.pool);
  }

  /* ---------------- runtime ---------------- */

  _updateScale() {
    const cam = this.engine && this.engine.camera;
    const h = (this.engine && this.engine.viewportHeight) || window.innerHeight || 800;
    const fov = cam ? cam.fov : 60;
    const scale = h / (2 * Math.tan((fov * Math.PI) / 360));
    for (const entry of this._particles) entry.uniforms.uScale.value = scale;
  }

  _onTime(p) {
    if (!p) return;
    const dir = p.sunDir || new THREE.Vector3(0, 1, 0);
    const sun = p.isNight ? 0.15 : 1.0;
    if (this._sheetUniforms) {
      this._sheetUniforms.uSunDir.value.copy(dir);
      this._sheetUniforms.uSunColor.value.setScalar(sun);
      this._sheetUniforms.uTint.value.setRGB(0.86 * (0.4 + 0.6 * sun), 0.92 * (0.45 + 0.55 * sun), 0.96);
    }
    if (this._poolUniforms) {
      this._poolUniforms.uSunDir.value.copy(dir);
      this._poolUniforms.uSunColor.value.setScalar(sun);
      this._poolUniforms.uSky.value.setRGB(0.62 * (0.25 + 0.75 * sun), 0.77 * (0.3 + 0.7 * sun), 0.87);
    }
  }

  _onPreset(preset) {
    if (preset) this.cullDistance = 700 + (preset.drawDistance || 3000) * 0.08;
  }

  update(dt) {
    if (!this.group) return;
    const cam = this.engine.camera;
    const dx = cam.position.x - this.group.position.x;
    const dz = cam.position.z - this.group.position.z;
    const near = dx * dx + dz * dz < this.cullDistance * this.cullDistance;
    if (near !== this.visible) {
      this.visible = near;
      this.group.visible = near;
    }
    if (!near) return;

    this.time += dt;
    if (this._sheetUniforms) this._sheetUniforms.uTime.value = this.time;
    if (this._poolUniforms) this._poolUniforms.uTime.value = this.time;
    for (const entry of this._particles) entry.uniforms.uTime.value = this.time;
  }

  dispose() {
    this._off.forEach((fn) => fn());
    this._off = [];
    if (this.audio) this.audio.dispose();
    if (this.group) {
      this.group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
      this.engine.scene.remove(this.group);
    }
    this._particles = [];
    this.group = null;
  }
}
