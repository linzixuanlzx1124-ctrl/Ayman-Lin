/**
 * Engine.js — renderer, scene, camera and the fixed-step render loop.
 *
 * The engine owns *only* the platform layer. Every feature (world, weather,
 * life, water) is a System with an `update(dt, elapsed, engine)` method, which
 * keeps the loop order explicit and the modules independent.
 *
 * iOS Safari specifics handled here:
 *  - `webglcontextlost` / `webglcontextrestored` (Safari drops the context
 *    under memory pressure more readily than desktop browsers).
 *  - Pausing the loop on `visibilitychange` so a backgrounded tab does not
 *    burn battery or accumulate a huge delta on return.
 *  - `visualViewport` aware resizing (the URL bar changes the viewport height).
 */

import * as THREE from 'three';
import { bus } from './Events.js';
import { PerfMonitor } from './Performance.js';
import { PRESETS } from './Config.js';
import { disposeObject3D } from './Disposer.js';

export class Engine {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{preset?: string, device?: object}} [opts]
   */
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.presetName = opts.preset || 'MEDIUM';
    this.preset = PRESETS[this.presetName];
    this.device = opts.device || {};

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.presetName === 'HIGH' && !this.device.isMobile,
      alpha: false,
      stencil: false,
      depth: true,
      preserveDrawingBuffer: false,
      powerPreference: this.device.isMobile ? 'default' : 'high-performance',
      failIfMajorPerformanceCaveat: false,
    });

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = !!this.preset.shadowsEnabled;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = true;
    this.renderer.info.autoReset = true;
    // Shader compile errors are surfaced through console.error in dev builds;
    // this is cheap and makes WebGL failures diagnosable on real devices.
    this.renderer.debug.checkShaderErrors = true;

    this.scene = new THREE.Scene();
    this.scene.matrixWorldAutoUpdate = true;

    this.camera = new THREE.PerspectiveCamera(62, 1, 0.25, this.preset.drawDistance);
    this.camera.position.set(0, 12, 60);

    this.clock = new THREE.Clock(false);
    this.elapsed = 0;
    this.running = false;
    this.contextLost = false;
    this.frame = 0;
    this._raf = 0;

    /** @type {Array<{update?:Function, dispose?:Function, name?:string}>} */
    this.systems = [];
    this.composer = null;
    this.perf = new PerfMonitor(this.renderer, { preset: this.presetName });
    // Establish the device pixel ratio (clamped by the preset) *before* the
    // first resize, otherwise a retina display / iPhone starts at 1x and then
    // never recovers because basePixelRatio is only recomputed on preset swap.
    this.perf.refreshBase();

    this._onResize = this._onResize.bind(this);
    this._onVisibility = this._onVisibility.bind(this);
    this._onContextLost = this._onContextLost.bind(this);
    this._onContextRestored = this._onContextRestored.bind(this);
    this._loop = this._loop.bind(this);

    this._bindEvents();
    this._onResize();
  }

  get isMobile() {
    return !!this.device.isMobile;
  }

  /** Register a system; `name` shows up in diagnostics. */
  add(system, name) {
    if (name) system.name = name;
    this.systems.push(system);
    if (system.init) {
      try {
        system.init(this);
      } catch (err) {
        console.error(`[engine] system "${system.name || '?'}" failed to init`, err);
      }
    }
    return system;
  }

  remove(system) {
    const i = this.systems.indexOf(system);
    if (i >= 0) this.systems.splice(i, 1);
  }

  _bindEvents() {
    window.addEventListener('resize', this._onResize, { passive: true });
    // iOS fires orientationchange before the new metrics settle. The handler is
    // stored so it can actually be removed in dispose().
    this._onOrient = () => setTimeout(this._onResize, 260);
    window.addEventListener('orientationchange', this._onOrient, { passive: true });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this._onResize, { passive: true });
    }
    document.addEventListener('visibilitychange', this._onVisibility, false);
    this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);
  }

  _onContextLost(event) {
    // Must be prevented, otherwise Safari will not attempt a restore.
    event.preventDefault();
    this.contextLost = true;
    console.warn('[engine] WebGL context lost');
    bus.emit('engine:contextlost');
  }

  _onContextRestored() {
    this.contextLost = false;
    console.info('[engine] WebGL context restored');
    this.perf.refreshBase();
    this._onResize();
    bus.emit('engine:contextrestored');
  }

  _onVisibility() {
    if (document.hidden) {
      this._pause();
    } else if (this.running) {
      this._resume();
    }
  }

  _pause() {
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
    this.clock.stop();
  }

  _resume() {
    this.clock.start();
    if (!this._raf) this._raf = requestAnimationFrame(this._loop);
  }

  _onResize() {
    const w = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
    const h = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
    this.viewportWidth = w;
    this.viewportHeight = h;

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(this.perf.basePixelRatio * this.perf.renderScale);
    this.renderer.setSize(w, h, false);

    if (this.composer) this.composer.setSize(w, h);
    bus.emit('engine:resize', { width: w, height: h });
  }

  setPreset(name) {
    if (!PRESETS[name]) return;
    this.presetName = name;
    this.preset = PRESETS[name];
    this.perf.setPreset(name);
    this.camera.far = this.preset.drawDistance;
    this.camera.updateProjectionMatrix();
    this.renderer.shadowMap.enabled = !!this.preset.shadowsEnabled;
    bus.emit('engine:preset', this.preset);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.clock.start();
    this._raf = requestAnimationFrame(this._loop);
  }

  stop() {
    this.running = false;
    this._pause();
  }

  _loop() {
    this._raf = requestAnimationFrame(this._loop);

    if (this.contextLost) return;

    // Clamp dt: a stall (shader compile, texture upload, tab restore) must not
    // teleport the player or explode a particle simulation.
    const dt = Math.min(this.clock.getDelta(), 0.1);
    this.elapsed += dt;
    this.frame++;

    this.perf.update(dt);

    for (let i = 0; i < this.systems.length; i++) {
      const sys = this.systems[i];
      if (!sys.update) continue;
      try {
        sys.update(dt, this.elapsed, this);
      } catch (err) {
        // One broken system must not blank the screen; disable it and report.
        console.error(`[engine] system "${sys.name || i}" threw in update()`, err);
        sys.update = null;
      }
    }

    if (this.composer) {
      this.composer.render(dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose() {
    this.stop();
    window.removeEventListener('resize', this._onResize);
    window.removeEventListener('orientationchange', this._onOrient);
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', this._onResize);
    document.removeEventListener('visibilitychange', this._onVisibility);
    this.canvas.removeEventListener('webglcontextlost', this._onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this._onContextRestored);

    for (const sys of this.systems) {
      if (sys.dispose) {
        try {
          sys.dispose();
        } catch (err) {
          console.warn('[engine] system dispose failed', err);
        }
      }
    }
    this.systems.length = 0;
    if (this.composer && this.composer.dispose) this.composer.dispose();
    disposeObject3D(this.scene);
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
  }
}
