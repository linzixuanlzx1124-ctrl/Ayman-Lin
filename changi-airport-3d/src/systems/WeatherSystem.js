/**
 * WeatherSystem.js — PHASE 06: optional weather & environment.
 *
 * Five states (clear / cloudy / light rain / heavy rain / fog) drive three
 * things at once:
 *   1. the sky + fog through `weather:changed` (consumed by SkySystem),
 *   2. GPU precipitation — a camera-following rain volume plus ground splashes,
 *   3. wet-surface response — ground materials get darker and glossier as the
 *      rain builds, so roads/aprons/glass read as wet rather than merely dim.
 *
 * State changes are eased over a couple of seconds; nothing snaps.
 * Rain is a shell volume: only points inside a box around the camera exist, so
 * the cost is constant regardless of how far the player has walked.
 */

import * as THREE from 'three';
import { bus } from '../core/Events.js';
import { Textures } from '../materials/Textures.js';
import { makeRng } from '../world/GeoUtil.js';

const RAIN_VERT = `
attribute vec3 aSeed;   // x,y: 0..1 horizontal position, z: speed factor
uniform float uTime;
uniform vec3 uCam;
uniform vec3 uArea;     // half-extents
uniform float uFall;
uniform float uSize;
uniform float uScale;
uniform float uOpacity;
varying float vFade;
void main() {
  vec3 p;
  p.x = (aSeed.x * 2.0 - 1.0) * uArea.x;
  p.z = (aSeed.y * 2.0 - 1.0) * uArea.z;
  float span = uArea.y * 2.0;
  float y = mod(aSeed.z * span - uTime * uFall, span) - uArea.y;
  p.y = y;
  vec3 world = p + vec3(uCam.x, uCam.y, uCam.z);
  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uSize * uScale / max(0.001, -mv.z);
  float d = length(p.xz) / max(uArea.x, 1.0);
  vFade = uOpacity * (1.0 - smoothstep(0.6, 1.0, d));
}`;

const RAIN_FRAG = `
uniform sampler2D uSprite;
uniform float uOpacity;
varying float vFade;
void main() {
  vec4 t = texture2D(uSprite, gl_PointCoord);
  float a = t.a * vFade;
  if (a < 0.02) discard;
  gl_FragColor = vec4(0.78, 0.86, 0.93, a);
}`;

/** Ground splash ring: tiny expanding discs on the paving. */
const SPLASH_VERT = `
attribute vec3 aSeed;
uniform float uTime;
uniform vec3 uCam;
uniform float uArea;
uniform float uSize;
uniform float uScale;
uniform float uOpacity;
varying float vFade;
void main() {
  float t = fract(aSeed.z + uTime * 1.7);
  float ang = aSeed.x * 6.2831853;
  float rad = aSeed.y * uArea;
  vec3 world = vec3(uCam.x + cos(ang) * rad, 0.06, uCam.z + sin(ang) * rad);
  vec4 mv = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = (uSize * (0.4 + t * 0.9)) * uScale / max(0.001, -mv.z);
  vFade = uOpacity * (1.0 - t);
}`;

export const WEATHER_STATES = {
  clear: { label: 'Clear', cloudCover: 0.0, fogBoost: 1.0, rain: 0.0, wet: 0.0 },
  cloudy: { label: 'Cloudy', cloudCover: 0.78, fogBoost: 1.2, rain: 0.0, wet: 0.05 },
  lightRain: { label: 'Light Rain', cloudCover: 0.88, fogBoost: 1.5, rain: 0.4, wet: 0.5 },
  heavyRain: { label: 'Heavy Rain', cloudCover: 1.0, fogBoost: 1.9, rain: 1.0, wet: 1.0 },
  fog: { label: 'Fog', cloudCover: 0.5, fogBoost: 3.4, rain: 0.0, wet: 0.1 },
};

/** Ground materials that visibly darken + gloss up when wet. */
const WET_KEYS = ['asphaltRoad', 'apron', 'asphaltRunway', 'taxiway', 'stonePale'];

export class WeatherSystem {
  constructor() {
    this.name = 'weather';
    this.state = 'clear';
    this.current = { ...WEATHER_STATES.clear };
    this.target = { ...WEATHER_STATES.clear };
    this.time = 0;
    this._wetBase = new Map();
  }

  init(engine) {
    this.engine = engine;
    const preset = engine.preset;
    const maxRain = Math.max(400, preset.rainMax || 4000);

    this.rainArea = new THREE.Vector3(90, 60, 90);

    // Rain volume (camera-following).
    this.rainCount = maxRain;
    {
      const rng = makeRng(5150);
      const n = this.rainCount;
      const seed = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        seed[i * 3] = rng();
        seed[i * 3 + 1] = rng();
        seed[i * 3 + 2] = 0.6 + rng() * 0.8;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 3));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);

      this.rainUniforms = {
        uTime: { value: 0 },
        uCam: { value: new THREE.Vector3() },
        uArea: { value: this.rainArea },
        uFall: { value: 26 },
        uSize: { value: 30 * (preset.particleScale || 1) },
        uScale: { value: 600 },
        uOpacity: { value: 0 },
        uSprite: { value: Textures.dropletSprite() },
      };
      this.rain = new THREE.Points(
        geo,
        new THREE.ShaderMaterial({
          uniforms: this.rainUniforms,
          vertexShader: RAIN_VERT,
          fragmentShader: RAIN_FRAG,
          transparent: true,
          depthWrite: false,
          blending: THREE.NormalBlending,
        })
      );
      this.rain.name = 'weather-rain';
      this.rain.frustumCulled = false;
      this.rain.visible = false;
      engine.scene.add(this.rain);
    }

    // Ground splashes.
    this.splashCount = Math.floor(maxRain / 6);
    {
      const rng = makeRng(6161);
      const n = Math.max(20, this.splashCount);
      const seed = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        seed[i * 3] = rng();
        seed[i * 3 + 1] = Math.sqrt(rng());
        seed[i * 3 + 2] = rng();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
      geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 3));
      geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
      this.splashUniforms = {
        uTime: { value: 0 },
        uCam: { value: new THREE.Vector3() },
        uArea: { value: 42 },
        uSize: { value: 26 * (preset.particleScale || 1) },
        uScale: { value: 600 },
        uOpacity: { value: 0 },
      };
      this.splash = new THREE.Points(
        geo,
        new THREE.ShaderMaterial({
          uniforms: this.splashUniforms,
          vertexShader: SPLASH_VERT,
          fragmentShader: `
uniform float uOpacity;
varying float vFade;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float ring = smoothstep(0.5, 0.35, d) * smoothstep(0.12, 0.3, d);
  float a = ring * vFade;
  if (a < 0.01) discard;
  gl_FragColor = vec4(0.85, 0.92, 0.97, a * 0.8);
}`,
          transparent: true,
          depthWrite: false,
          blending: THREE.NormalBlending,
        })
      );
      this.splash.name = 'weather-splash';
      this.splash.frustumCulled = false;
      this.splash.visible = false;
      engine.scene.add(this.splash);
    }

    this._off = [
      bus.on('ui:weather', (p) => p && this.set(p.state)),
      bus.on('engine:resize', () => this._updateScale()),
    ];
    this._updateScale();
    this.set(this.state, true);
  }

  _updateScale() {
    const cam = this.engine && this.engine.camera;
    const h = (this.engine && this.engine.viewportHeight) || window.innerHeight || 800;
    const scale = h / (2 * Math.tan(((cam ? cam.fov : 60) * Math.PI) / 360));
    if (this.rainUniforms) this.rainUniforms.uScale.value = scale;
    if (this.splashUniforms) this.splashUniforms.uScale.value = scale;
  }

  /** @param {keyof WEATHER_STATES} state */
  set(state, immediate = false) {
    const cfg = WEATHER_STATES[state] || WEATHER_STATES.clear;
    this.state = state in WEATHER_STATES ? state : 'clear';
    this.target = { ...cfg };
    if (immediate) this.current = { ...cfg };
  }

  _applyWetness(wet) {
    const mats = this.engine.materials;
    if (!mats) return;
    for (const key of WET_KEYS) {
      if (!mats.cache.has(key)) continue; // do not force-create unused materials
      const mat = mats.cache.get(key);
      if (!this._wetBase.has(key)) {
        this._wetBase.set(key, { rough: mat.roughness ?? 0.7, env: mat.envMapIntensity ?? 1 });
      }
      const base = this._wetBase.get(key);
      mat.roughness = base.rough * (1 - 0.7 * wet) + 0.08 * wet;
      mat.envMapIntensity = base.env * (1 + 0.6 * wet);
    }
  }

  update(dt) {
    const k = Math.min(1, dt / 0.8); // ease rate
    const c = this.current;
    const t = this.target;
    c.cloudCover += (t.cloudCover - c.cloudCover) * k;
    c.fogBoost += (t.fogBoost - c.fogBoost) * k;
    c.rain += (t.rain - c.rain) * k;
    c.wet += (t.wet - c.wet) * k;

    const rainAmt = c.rain;
    this.time += dt;
    const cam = this.engine.camera;

    if (this.rainUniforms) {
      this.rainUniforms.uTime.value = this.time;
      this.rainUniforms.uCam.value.copy(cam.position);
      this.rainUniforms.uOpacity.value = Math.min(0.7, rainAmt * 0.9);
      this.rainUniforms.uFall.value = 22 + rainAmt * 22;
    }
    if (this.rain) this.rain.visible = rainAmt > 0.03;

    if (this.splashUniforms) {
      this.splashUniforms.uTime.value = this.time;
      this.splashUniforms.uCam.value.copy(cam.position);
      this.splashUniforms.uOpacity.value = Math.min(0.6, rainAmt * 0.75);
    }
    if (this.splash) this.splash.visible = rainAmt > 0.05;

    this._applyWetness(c.wet);

    bus.emit('weather:changed', {
      state: this.state,
      cloudCover: c.cloudCover,
      fogBoost: c.fogBoost,
      rain: rainAmt,
    });
  }

  dispose() {
    this._off.forEach((fn) => fn());
    // The wetness pass writes directly to shared ground materials. Restore their
    // dry values here, otherwise a weather rebuild (e.g. on a preset switch)
    // would bake a permanent "wet" roughness into the world.
    const cache = this.engine && this.engine.materials && this.engine.materials.cache;
    if (cache) {
      for (const [key, base] of this._wetBase) {
        const mat = cache.get(key);
        if (!mat) continue;
        mat.roughness = base.rough;
        mat.envMapIntensity = base.env;
      }
    }
    this._wetBase.clear();
    for (const obj of [this.rain, this.splash]) {
      if (!obj) continue;
      this.engine.scene.remove(obj);
      obj.geometry.dispose();
      obj.material.dispose();
    }
  }
}
