/**
 * Materials.js — shared PBR material library.
 *
 * Every material in the world comes from here, which gives three things:
 *  1. Draw-call friendly sharing (one concrete material for all terminals).
 *  2. A single place to push environment maps / quality changes.
 *  3. Deterministic teardown, so switching graphics presets cannot leak.
 */

import * as THREE from 'three';
import { PALETTE, PRESETS } from '../core/Config.js';
import { Textures } from './Textures.js';

export class MaterialLibrary {
  constructor(presetName = 'MEDIUM') {
    this.preset = PRESETS[presetName] || PRESETS.MEDIUM;
    this.presetName = this.preset.name;
    /** @type {Map<string, THREE.Material>} */
    this.cache = new Map();
    /** @type {Set<THREE.Texture>} */
    this._ownedTextures = new Set();
    /** Material keys that were requested but do not exist (diagnostics). */
    this.missing = [];
    this.envMap = null;
    this.envIntensity = this.preset.envMapIntensity;
  }

  setEnvironment(envMap) {
    this.envMap = envMap || null;
    for (const mat of this.cache.values()) {
      if ('envMap' in mat) {
        mat.envMap = this.envMap;
        mat.envMapIntensity = this.envIntensity;
        mat.needsUpdate = true;
      }
    }
  }

  setPreset(presetOrName) {
    const next = typeof presetOrName === 'string' ? PRESETS[presetOrName] : presetOrName;
    if (!next) return;
    this.preset = next;
    this.presetName = next.name;
    this.envIntensity = next.envMapIntensity;
    // Glass strategy differs between mobile and desktop; rebuild those only.
    for (const key of Array.from(this.cache.keys())) {
      if (key.startsWith('glass')) {
        const mat = this.cache.get(key);
        this.cache.delete(key);
        mat.dispose();
      }
    }
  }

  _env(mat) {
    if ('envMap' in mat) {
      mat.envMap = this.envMap;
      mat.envMapIntensity = this.envIntensity;
    }
    return mat;
  }

  _register(key, mat) {
    this.cache.set(key, mat);
    return this._env(mat);
  }

  get(key) {
    if (this.cache.has(key)) return this.cache.get(key);
    const factory = this[`_build_${key}`];
    if (!factory) {
      // A typo must not blank the whole scene; it is reported and tracked so
      // the smoke test can fail loudly instead.
      if (!this.missing.includes(key)) {
        this.missing.push(key);
        console.error(`[materials] unknown material "${key}" — using fallback`);
      }
      return this._register(key, new THREE.MeshStandardMaterial({ color: 0xb060c0, roughness: 0.7 }));
    }
    return this._register(key, factory.call(this));
  }

  /* ---------------- structural concrete & stone ---------------- */

  _build_concrete() {
    const t = Textures.concrete();
    return new THREE.MeshStandardMaterial({
      color: PALETTE.concreteLight,
      map: t.map,
      normalMap: t.normalMap,
      roughnessMap: t.roughnessMap,
      roughness: 0.82,
      metalness: 0.0,
      normalScale: new THREE.Vector2(0.6, 0.6),
    });
  }

  _build_concreteDark() {
    const t = Textures.concrete();
    return new THREE.MeshStandardMaterial({
      color: PALETTE.concreteDark,
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.86,
      metalness: 0.0,
      normalScale: new THREE.Vector2(0.5, 0.5),
    });
  }

  _build_stonePale() {
    const t = Textures.concrete();
    return new THREE.MeshStandardMaterial({
      color: PALETTE.stonePale,
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.55,
      metalness: 0.02,
      normalScale: new THREE.Vector2(0.35, 0.35),
    });
  }

  /** Jewel's dark polished interior floor. */
  _build_floorPolished() {
    const t = Textures.concrete();
    return new THREE.MeshStandardMaterial({
      color: 0x2e3237,
      map: t.map,
      roughnessMap: t.roughnessMap,
      roughness: 0.22,
      metalness: 0.12,
      envMapIntensity: this.envIntensity * 1.4,
    });
  }

  /* ---------------- paving ---------------- */

  _build_asphaltRunway() {
    const t = Textures.runway();
    return new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: t.map,
      normalMap: t.normalMap,
      roughnessMap: t.roughnessMap,
      roughness: 0.78,
      metalness: 0.02,
      normalScale: new THREE.Vector2(0.5, 0.5),
    });
  }

  /**
   * Taxiway asphalt shares the runway canvas but is tinted lighter and uses a
   * coarser tiling, so the two surfaces do not read as identical.
   */
  _build_taxiway() {
    const t = Textures.runway();
    const normalMap = t.normalMap.clone();
    const roughnessMap = t.roughnessMap ? t.roughnessMap.clone() : null;
    for (const tex of [normalMap, roughnessMap]) {
      if (!tex) continue;
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.needsUpdate = true;
      this._ownedTextures.add(tex);
    }
    return new THREE.MeshStandardMaterial({
      map: t.map,
      normalMap,
      roughnessMap,
      roughness: 0.74,
      metalness: 0.03,
      color: 0xd7dade,
      normalScale: new THREE.Vector2(0.38, 0.38),
    });
  }

  _build_asphaltRoad() {
    const t = Textures.roadAsphalt();
    return new THREE.MeshStandardMaterial({
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.7,
      metalness: 0.05,
      color: PALETTE.asphaltRoad,
      normalScale: new THREE.Vector2(0.4, 0.4),
    });
  }

  _build_apron() {
    const t = Textures.apronSlab();
    const mat = new THREE.MeshStandardMaterial({
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.68,
      metalness: 0.04,
      color: 0xffffff,
      normalScale: new THREE.Vector2(0.5, 0.5),
    });
    return mat;
  }

  /**
   * Sea. Shares the tileable water normal map with the Rain Vortex pool but on
   * its own clone, because the two surfaces scroll at different rates. The
   * Environment system animates `material.normalMap.offset` each frame.
   */
  _build_sea() {
    const src = Textures.waterNormal();
    const normalMap = src.clone();
    normalMap.wrapS = THREE.RepeatWrapping;
    normalMap.wrapT = THREE.RepeatWrapping;
    normalMap.repeat.set(220, 220);
    normalMap.needsUpdate = true;
    this._ownedTextures.add(normalMap);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x0a2530,
      normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.11,
      metalness: 0.32,
      envMapIntensity: this.envIntensity * 1.8,
    });
    mat.userData.scroll = { x: 0.004, y: 0.007 };
    return mat;
  }

  _build_grass() {
    const t = Textures.grass();
    return new THREE.MeshStandardMaterial({
      map: t.map,
      normalMap: t.normalMap,
      color: 0xffffff,
      roughness: 0.95,
      metalness: 0.0,
      normalScale: new THREE.Vector2(0.7, 0.7),
    });
  }

  _build_markingPaint() {
    return new THREE.MeshStandardMaterial({
      color: PALETTE.asphaltMarking,
      roughness: 0.55,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
  }

  _build_markingYellow() {
    return new THREE.MeshStandardMaterial({
      color: 0xd8b23a,
      roughness: 0.55,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
  }

  /* ---------------- metal ---------------- */

  _build_metalStructure() {
    const t = Textures.metalPanels();
    return new THREE.MeshStandardMaterial({
      color: PALETTE.metalStructure,
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.42,
      metalness: 0.78,
      normalScale: new THREE.Vector2(0.25, 0.25),
    });
  }

  _build_metalDark() {
    const t = Textures.metalPanels();
    return new THREE.MeshStandardMaterial({
      color: PALETTE.metalDark,
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.5,
      metalness: 0.7,
    });
  }

  _build_metalWhite() {
    const t = Textures.metalPanels();
    return new THREE.MeshStandardMaterial({
      color: 0xd8dde2,
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.36,
      metalness: 0.5,
    });
  }

  /* ---------------- glazing ---------------- */

  _glassBase(color, { transmission }) {
    const t = Textures.glassSurface();
    const params = {
      color,
      roughness: 0.055,
      metalness: 0.0,
      roughnessMap: t.roughnessMap,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      ior: 1.47,
      reflectivity: 0.62,
      depthWrite: false,
      envMapIntensity: this.envIntensity * 1.6,
    };
    let mat;
    if (transmission && THREE.MeshPhysicalMaterial) {
      // High preset only: real refraction through the glass.
      mat = new THREE.MeshPhysicalMaterial({
        ...params,
        transmission: 0.82,
        thickness: 0.35,
        attenuationColor: new THREE.Color(color),
        attenuationDistance: 3.5,
        transparent: true,
        opacity: 1.0,
      });
    } else {
      mat = new THREE.MeshStandardMaterial(params);
    }
    mat.userData.isGlass = true;
    return mat;
  }

  _build_glassCool() {
    return this._glassBase(PALETTE.glassTint, { transmission: this.preset.glassTransmission });
  }

  _build_glassWarm() {
    return this._glassBase(PALETTE.glassTintWarm, { transmission: this.preset.glassTransmission });
  }

  _build_glassJewel() {
    const mat = this._glassBase(0xdfe9ee, { transmission: this.preset.glassTransmission });
    mat.opacity = 0.5;
    mat.roughness = 0.04;
    return mat;
  }

  /* ---------------- roofs ---------------- */

  _build_roofT1() {
    const t = Textures.metalPanels();
    return new THREE.MeshStandardMaterial({
      color: PALETTE.roofT1,
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.62,
      metalness: 0.35,
      side: THREE.DoubleSide,
    });
  }

  _build_roofT2() {
    const t = Textures.metalPanels();
    return new THREE.MeshStandardMaterial({
      color: PALETTE.roofT2,
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.55,
      metalness: 0.45,
      side: THREE.DoubleSide,
    });
  }

  _build_roofT3() {
    const t = Textures.metalPanels();
    return new THREE.MeshStandardMaterial({
      color: PALETTE.roofT3,
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.5,
      metalness: 0.5,
      envMapIntensity: this.envIntensity * 1.2,
      side: THREE.DoubleSide,
    });
  }

  _build_roofT4() {
    const t = Textures.metalPanels();
    return new THREE.MeshStandardMaterial({
      color: PALETTE.facadeT4,
      map: t.map,
      normalMap: t.normalMap,
      roughness: 0.58,
      metalness: 0.4,
      side: THREE.DoubleSide,
    });
  }

  /* ---------------- vegetation ---------------- */

  _build_foliage() {
    const map = Textures.foliageCard();
    return new THREE.MeshStandardMaterial({
      map,
      alphaTest: 0.42,
      transparent: false,
      side: THREE.DoubleSide,
      roughness: 0.92,
      metalness: 0.0,
      color: 0xffffff,
      depthWrite: true,
    });
  }

  _build_palmFrond() {
    const map = Textures.palmFrond();
    return new THREE.MeshStandardMaterial({
      map,
      alphaTest: 0.4,
      side: THREE.DoubleSide,
      roughness: 0.85,
      metalness: 0.0,
    });
  }

  _build_bark() {
    return new THREE.MeshStandardMaterial({
      color: 0x6a5a46,
      roughness: 0.95,
      metalness: 0.0,
    });
  }

  _build_shrub() {
    return new THREE.MeshStandardMaterial({
      color: PALETTE.foliageMid,
      roughness: 0.95,
      metalness: 0.0,
      flatShading: true,
    });
  }

  /* ---------------- vehicles, life, props ---------------- */

  _build_carBody() {
    return new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.28,
      metalness: 0.55,
      envMapIntensity: this.envIntensity * 1.3,
    });
  }

  _build_carGlass() {
    return new THREE.MeshStandardMaterial({
      color: 0x1b2530,
      roughness: 0.12,
      metalness: 0.4,
      envMapIntensity: this.envIntensity * 1.5,
    });
  }

  _build_tyre() {
    return new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.92, metalness: 0.0 });
  }

  _build_glassPainted() {
    return new THREE.MeshStandardMaterial({
      color: 0x8c9298,
      roughness: 0.35,
      metalness: 0.85,
      envMapIntensity: this.envIntensity,
    });
  }

  _build_liveryWhite() {
    return new THREE.MeshStandardMaterial({
      color: 0xf2f4f6,
      roughness: 0.3,
      metalness: 0.25,
      envMapIntensity: this.envIntensity * 1.3,
    });
  }

  _build_liveryAccent() {
    return new THREE.MeshStandardMaterial({
      color: 0x1b3f6b,
      roughness: 0.34,
      metalness: 0.25,
    });
  }

  _build_cloth(color = 0xffffff) {
    return new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0.0 });
  }

  _build_skin() {
    return new THREE.MeshStandardMaterial({ color: 0xd6a882, roughness: 0.85, metalness: 0.0 });
  }

  /* ---------------- emissive / lighting props ---------------- */

  _build_emissiveWarm() {
    return new THREE.MeshStandardMaterial({
      color: 0x2a2622,
      emissive: 0xffd9a0,
      emissiveIntensity: 1.0,
      roughness: 0.4,
      metalness: 0.1,
    });
  }

  _build_emissiveCool() {
    return new THREE.MeshStandardMaterial({
      color: 0x1c2228,
      emissive: 0xcfe6ff,
      emissiveIntensity: 1.0,
      roughness: 0.4,
      metalness: 0.1,
    });
  }

  _build_lampPost() {
    return new THREE.MeshStandardMaterial({ color: 0x6f767c, roughness: 0.55, metalness: 0.6 });
  }

  /** Unlit material for particle / sprite systems. */
  _build_particle() {
    return new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false });
  }

  _build_black() {
    return new THREE.MeshStandardMaterial({ color: 0x0a0b0d, roughness: 0.9, metalness: 0.1 });
  }

  /**
   * Text signage: airside/landside wayfinding. Rendered to a canvas — again,
   * no network dependency, and the text is real text, not a placeholder.
   */
  sign(text, opts = {}) {
    const key = `sign:${text}:${JSON.stringify(opts)}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const {
      width = 512,
      height = 128,
      bg = '#0d2f4f',
      fg = '#f2f7fb',
      font = 600,
      sub = '',
      accent = '#3ea6c8',
    } = opts;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, width, 6);
    ctx.fillStyle = fg;
    ctx.font = `${font} ${Math.round(height * 0.42)}px -apple-system, Helvetica, Arial, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, width * 0.045, height * 0.42);
    if (sub) {
      ctx.font = `400 ${Math.round(height * 0.19)}px -apple-system, Helvetica, Arial, sans-serif`;
      ctx.fillStyle = '#9fb6c8';
      ctx.fillText(sub, width * 0.045, height * 0.74);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 2;
    this._ownedTextures.add(tex);

    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: 0xffffff,
      emissiveIntensity: 0.35,
      roughness: 0.5,
      metalness: 0.1,
      toneMapped: true,
    });
    this.cache.set(key, mat);
    return this._env(mat);
  }

  /** Flat colour helper for one-off props. Reuses the cache for dedupe. */
  solid(color, opts = {}) {
    const key = `solid:${color}:${opts.roughness ?? 0.8}:${opts.metalness ?? 0}:${opts.emissive ?? 0}:${opts.emissiveIntensity ?? 1}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness: opts.roughness ?? 0.8,
      metalness: opts.metalness ?? 0.0,
      emissive: opts.emissive ?? 0x000000,
      emissiveIntensity: opts.emissiveIntensity ?? 1,
      flatShading: !!opts.flatShading,
      side: opts.side ?? THREE.FrontSide,
      transparent: !!opts.transparent,
      opacity: opts.opacity ?? 1,
    });
    return this._register(key, mat);
  }

  dispose() {
    for (const mat of this.cache.values()) mat.dispose();
    this.cache.clear();
    for (const tex of this._ownedTextures) tex.dispose();
    this._ownedTextures.clear();
  }
}
