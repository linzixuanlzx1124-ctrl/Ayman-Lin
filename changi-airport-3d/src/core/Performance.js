/**
 * Performance.js — device detection + adaptive resolution (Phase 10).
 *
 * Design goals:
 *  - Never hand an iPhone a HIGH preset it cannot sustain.
 *  - Recover automatically if a device is slower than its tier suggested.
 *  - Keep the render loop stable: one measurement window (~1.5 s), then a
 *    single small adjustment, rather than per-frame oscillation.
 */

import { PRESETS, IS_IOS } from './Config.js';

/** Rough SoC/GPU heuristics. Approximate by nature — used only as a hint. */
const MOBILE_GPU_HINTS = /(apple|adreno|mali|powervr|videocore|immortalis|apple gpu)/i;
const WEAK_GPU_HINTS = /(mali-4|mali-t|adreno \(tm\) [1-5]|powervr sgx|intel hd graphics [2-5]|videocore)/i;
const STRONG_GPU_HINTS = /(rtx|radeon rx|apple m[1-9]|geforce (gtx|rtx)|arc a|adreno \(tm\) 7|immortalis|apple a1[5-9])/i;

export function detectDevice() {
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const ua = nav.userAgent || '';

  const device = {
    isIOS: IS_IOS,
    isMobile: /Android|iPhone|iPad|iPod|Mobile|Silk/i.test(ua) || (nav.maxTouchPoints || 0) > 1,
    isTouch: (nav.maxTouchPoints || 0) > 0,
    cores: nav.hardwareConcurrency || 4,
    memoryGB: nav.deviceMemory || 0,
    gpu: 'unknown',
    webgl2: false,
    maxTextureSize: 4096,
    reducedMotion: false,
    saveData: false,
  };

  if (typeof window !== 'undefined' && window.matchMedia) {
    device.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  if (nav.connection && nav.connection.saveData) device.saveData = true;

  // Probe a throwaway context to read the GPU string + capabilities.
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (gl) {
      device.webgl2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
      device.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      if (dbg) device.gpu = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || 'unknown';
      // Release the probe context immediately; Safari aggressively limits
      // the number of live WebGL contexts.
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    }
  } catch (err) {
    console.warn('[perf] WebGL probe failed', err);
  }

  device.tier = choosePreset(device);
  return device;
}

/** Map a detected device onto a quality preset name. */
export function choosePreset(device) {
  if (!device.webgl2) return 'LOW';

  const weakGpu = WEAK_GPU_HINTS.test(device.gpu);
  const strongGpu = STRONG_GPU_HINTS.test(device.gpu);
  const mobileGpu = MOBILE_GPU_HINTS.test(device.gpu) || device.isMobile;

  // Memory pressure: <4 GB is not going to enjoy HIGH.
  const lowMemory = device.memoryGB > 0 && device.memoryGB < 4;
  const lowCores = device.cores <= 4;

  if (weakGpu || lowMemory || (device.isIOS && lowCores)) return 'LOW';
  if (mobileGpu || lowCores) return 'MEDIUM';
  if (strongGpu) return 'HIGH';
  if (device.cores >= 8) return 'HIGH';
  return 'MEDIUM';
}

/**
 * Watches frame time and scales the render resolution inside a safe band.
 * Never touches geometry or draw calls — that would cost more than it saves.
 */
export class PerfMonitor {
  /**
   * @param {import('three').WebGLRenderer} renderer
   * @param {{preset?: string, monitor?: boolean}} [opts]
   */
  constructor(renderer, opts = {}) {
    this.renderer = renderer;
    this.monitorEnabled = opts.monitor !== false;
    this.presetName = opts.preset || 'MEDIUM';
    this.preset = PRESETS[this.presetName];

    // Frame timing
    this.fps = 60;
    this.frameMs = 16.6;
    this._accumMs = 0;
    this._accumFrames = 0;
    this._window = 1.5; // seconds between adjustments
    this._warmup = 2.0; // ignore the first moments (shader compilation, JIT)

    this.renderScale = 1.0;
    this.basePixelRatio = 1.0;
    this.targetFps = this.preset.name === 'LOW' ? 34 : this.preset.name === 'MEDIUM' ? 48 : 60;
    this._cooldown = 0;
    this._samples = [];
  }

  /** Recompute the base pixel ratio for the current preset + device. */
  refreshBase() {
    const cap = this.preset.pixelRatioCap;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    this.basePixelRatio = Math.min(dpr, cap);
    this.apply();
  }

  setPreset(name) {
    if (!PRESETS[name]) return;
    this.presetName = name;
    this.preset = PRESETS[name];
    this.targetFps = name === 'LOW' ? 34 : name === 'MEDIUM' ? 48 : 60;
    this.renderScale = 1.0;
    this.refreshBase();
  }

  apply() {
    const r = Math.max(this.preset.minRenderScale, Math.min(1.35, this.renderScale));
    this.renderScale = r;
    this.renderer.setPixelRatio(this.basePixelRatio * r);
  }

  /** @param {number} dt seconds */
  update(dt) {
    // Guard against tab-switch / debugger pauses producing giant dt spikes.
    if (!Number.isFinite(dt) || dt <= 0 || dt > 0.5) return;

    this.frameMs = dt * 1000;
    this.fps = 1 / dt;

    if (!this.monitorEnabled || !this.preset.dynamicResolution) return;

    this._warmup -= dt;
    if (this._warmup > 0) return;

    this._accumMs += this.frameMs;
    this._accumFrames++;
    this._cooldown -= dt;

    if (this._accumMs < this._window * 1000) return;

    const avgMs = this._accumMs / this._accumFrames;
    this._accumMs = 0;
    this._accumFrames = 0;

    if (this._cooldown > 0) return;

    const targetMs = 1000 / this.targetFps;
    const before = this.renderScale;

    if (avgMs > targetMs * 1.22 && this.renderScale > this.preset.minRenderScale) {
      this.renderScale = Math.max(this.preset.minRenderScale, this.renderScale - 0.1);
    } else if (avgMs < targetMs * 0.72 && this.renderScale < 1.0) {
      this.renderScale = Math.min(1.0, this.renderScale + 0.05);
    }

    if (this.renderScale !== before) {
      this.apply();
      this._cooldown = 2.5; // settle before the next adjustment
    }
  }

  /** Live numbers for the HUD. */
  stats() {
    const info = this.renderer.info;
    return {
      fps: this.fps,
      ms: this.frameMs,
      calls: info.render.calls,
      triangles: info.render.triangles,
      programs: info.programs ? info.programs.length : 0,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      scale: this.renderScale,
      preset: this.presetName,
    };
  }
}
