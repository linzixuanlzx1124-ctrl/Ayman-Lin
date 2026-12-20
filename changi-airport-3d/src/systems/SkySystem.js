/**
 * SkySystem.js — PHASE 05: dynamic day/night.
 *
 * Owns the sun, the hemisphere/ambient fill, the sky dome shader, exponential
 * fog and the environment map used by every PBR surface. Time is driven from
 * Config.TIME_KEYFRAMES and can be set manually, advanced automatically, and
 * sped up, all over the event bus (see UISystem).
 *
 * The environment map is regenerated with PMREMGenerator every
 * `preset.reflectionUpdateInterval` seconds and whenever the clock jumps, which
 * is what makes the glass pick up the changing sky without a per-frame cost.
 */

import * as THREE from 'three';
import { bus } from '../core/Events.js';
import { TIME_KEYFRAMES, PRESETS } from '../core/Config.js';
import { place } from '../world/Layout.js';

const CORE = place(0, 0, 0);

const SKY_VERT = `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const SKY_FRAG = `
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uHaze;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float t = smoothstep(-0.06, 0.55, d.y);
  vec3 col = mix(uHorizon, uTop, t);
  float sun = max(dot(d, normalize(uSunDir)), 0.0);
  col += uSunColor * (pow(sun, 12.0) * 0.55 + pow(sun, 3.0) * 0.12 * uHaze);
  gl_FragColor = vec4(col, 1.0);
}`;

function cloneSkyMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
}

export class SkySystem {
  constructor() {
    this.name = 'sky';
    this.hour = 11.0;
    this.auto = true;
    this.speed = 0.15; // hours per real second
    this.envInterval = 2.0;
    this._envTimer = 0;
    this._dirty = true;
    this.cloudCover = 0;
    this.fogBoost = 1;

    this.skyUniforms = {
      uTop: { value: new THREE.Color(0x2f74c0) },
      uHorizon: { value: new THREE.Color(0xa8cbe8) },
      uSunColor: { value: new THREE.Color(0xfff6e6) },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uHaze: { value: 0.6 },
    };
  }

  init(engine) {
    this.engine = engine;
    const scene = engine.scene;
    const preset = engine.preset;

    this.hemi = new THREE.HemisphereLight(0xa8cbe8, 0x808078, 0.85);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xfff6e6, 3.0);
    this.sun.castShadow = !!preset.shadowsEnabled;
    const sh = this.sun.shadow;
    sh.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    sh.camera.left = -1250;
    sh.camera.right = 1250;
    sh.camera.top = 1250;
    sh.camera.bottom = -1250;
    sh.camera.near = 1;
    sh.camera.far = 5200;
    sh.bias = -0.0006;
    sh.normalBias = 1.2;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), cloneSkyMaterial(this.skyUniforms));
    this.sky.name = 'sky-dome';
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -1;
    scene.add(this.sky);

    this.fog = new THREE.FogExp2(0xaebfd0, 0.00022 * (preset.fogDensity || 1));
    scene.fog = this.fog;

    // Environment scene used only for reflection capture.
    this.envScene = new THREE.Scene();
    this.envSkyUniforms = {
      uTop: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uSunColor: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uHaze: { value: 0.6 },
    };
    const envSky = new THREE.Mesh(new THREE.SphereGeometry(60, 24, 12), cloneSkyMaterial(this.envSkyUniforms));
    this.envScene.add(envSky);
    const ground = new THREE.Mesh(new THREE.CircleGeometry(400, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x4d6b3a }));
    ground.position.y = -8;
    this.envScene.add(ground);

    this.pmrem = new THREE.PMREMGenerator(engine.renderer);
    this.pmrem.compileEquirectangularShader?.();

    this._off = [
      bus.on('ui:time', (p) => p && p.hour != null && this.setTime(p.hour)),
      bus.on('ui:auto', (p) => p && (this.auto = !!p.auto)),
      bus.on('ui:speed', (p) => p && p.speed != null && (this.speed = p.speed)),
      bus.on('weather:changed', (p) => this._onWeather(p)),
      bus.on('engine:preset', () => this._applyPreset()),
    ];

    this._applyPreset();
    this._rebuildEnvironment();
    this._apply();
  }

  _onWeather(p) {
    if (!p) return;
    this.cloudCover = p.cloudCover || 0;
    this.fogBoost = p.fogBoost || 1;
    this._dirty = true;
  }

  _applyPreset() {
    const preset = this.engine.preset;
    this.sun.castShadow = !!preset.shadowsEnabled;
    this.sun.shadow.mapSize.set(preset.shadowMapSize, preset.shadowMapSize);
    // A shorter/longer reflection interval means the capture cadence changed, so
    // force one refresh now rather than waiting out the old timer.
    const interval = preset.reflectionUpdateInterval || 2;
    if (interval !== this.envInterval) this._dirty = true;
    this.envInterval = interval;
  }

  setTime(hour) {
    this.hour = ((hour % 24) + 24) % 24;
    this._dirty = true;
  }

  setAuto(auto) {
    this.auto = !!auto;
  }

  setSpeed(speed) {
    this.speed = Math.max(0, speed);
  }

  /** Interpolated keyframe values for the current hour. */
  _sample() {
    const kf = TIME_KEYFRAMES;
    let i = 0;
    while (i < kf.length - 2 && this.hour > kf[i + 1].h) i++;
    const a = kf[i];
    const b = kf[i + 1] || a;
    const denom = b.h - a.h || 1;
    const t = Math.max(0, Math.min(1, (this.hour - a.h) / denom));

    const lerpC = (x, y) => new THREE.Color(x).lerp(new THREE.Color(y), t);
    return {
      sun: lerpC(a.sun, b.sun),
      sunI: a.sunI + (b.sunI - a.sunI) * t,
      top: lerpC(a.top, b.top),
      hor: lerpC(a.hor, b.hor),
      ground: lerpC(a.ground, b.ground),
      amb: a.amb + (b.amb - a.amb) * t,
      fog: lerpC(a.fog, b.fog),
    };
  }

  /** Direction from the world towards the sun for the current hour. */
  _sunDirection() {
    const dayT = Math.max(0, Math.min(1, (this.hour - 6) / 12));
    const elev = Math.sin(Math.PI * dayT) * 1.15 - 0.08;
    const azi = (90 + dayT * 180) * (Math.PI / 180);
    const ce = Math.cos(elev);
    return new THREE.Vector3(ce * Math.sin(azi), Math.sin(elev), -ce * Math.cos(azi));
  }

  _apply() {
    const s = this._sample();
    const dir = this._sunDirection();
    const overcast = 1 - this.cloudCover * 0.72;

    this.hemi.color.copy(s.top);
    this.hemi.groundColor.copy(s.ground);
    this.hemi.intensity = s.amb * overcast;

    this.sun.color.copy(s.sun);
    this.sun.intensity = s.sunI * overcast;
    this.sun.position.copy(CORE).addScaledVector(dir, 2200);
    this.sun.target.position.copy(CORE);
    this.sun.target.updateMatrixWorld();

    this.skyUniforms.uTop.value.copy(s.top);
    this.skyUniforms.uHorizon.value.copy(s.hor);
    this.skyUniforms.uSunColor.value.copy(s.sun);
    this.skyUniforms.uSunDir.value.copy(dir);
    this.skyUniforms.uHaze.value = 0.5 + this.cloudCover * 0.5;

    this.fog.color.copy(s.fog);
    const base = 0.00022 * (this.engine.preset.fogDensity || 1);
    this.fog.density = base * this.fogBoost * (1 + this.cloudCover * 0.6);

    // Interior / street lighting intensifies after dark.
    const night = Math.max(0, Math.min(1, (0.55 - s.sunI) * 1.6));
    this._setEmissive('emissiveWarm', 0.4 + night * 2.4);
    this._setEmissive('emissiveCool', 0.4 + night * 2.0);

    bus.emit('time:changed', { hour: this.hour, isNight: night > 0.5, sunDir: dir });
  }

  _setEmissive(key, intensity) {
    const mats = this.engine.materials;
    if (!mats || !mats.cache) return;
    const m = mats.cache.get(key);
    if (m) m.emissiveIntensity = intensity;
  }

  _rebuildEnvironment() {
    const renderer = this.engine.renderer;
    const s = this._sample();
    this.envSkyUniforms.uTop.value.copy(s.top);
    this.envSkyUniforms.uHorizon.value.copy(s.hor);
    this.envSkyUniforms.uSunColor.value.copy(s.sun);
    this.envSkyUniforms.uSunDir.value.copy(this._sunDirection());
    try {
      const rt = this.pmrem.fromScene(this.envScene, 0, 0.5, 400);
      if (this._envRT) this._envRT.dispose();
      this._envRT = rt;
      this.engine.scene.environment = rt.texture;
      if (this.engine.materials) this.engine.materials.setEnvironment(rt.texture);
    } catch (err) {
      console.warn('[sky] environment capture failed', err);
    }
  }

  update(dt) {
    if (this.auto) {
      this.hour = (this.hour + this.speed * dt) % 24;
      if (this._dirty === false) this._dirty = true;
    }
    if (this._dirty) {
      this._apply();
      this._dirty = false;
    }

    this._envTimer += dt;
    if (this._envTimer >= this.envInterval) {
      this._envTimer = 0;
      this._rebuildEnvironment();
    }

    const cam = this.engine.camera;
    this.sky.position.copy(cam.position);
  }

  dispose() {
    if (this._off) this._off.forEach((fn) => fn());
    const scene = this.engine && this.engine.scene;
    if (scene) {
      scene.remove(this.hemi, this.sun, this.sun.target, this.sky);
      scene.fog = null;
    }
    this.sky && this.sky.geometry.dispose();
    this.sky && this.sky.material.dispose();
    if (this._envRT) this._envRT.dispose();
    if (this.pmrem) this.pmrem.dispose();
  }
}
