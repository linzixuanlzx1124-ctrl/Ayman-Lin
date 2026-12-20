/**
 * main.js — application bootstrap.
 *
 * Sequence: detect the device → pick a preset → create the engine + shared
 * material library → build the world → attach the systems (sky/day-night,
 * rain vortex, weather, life, camera, UI) → start the loop.
 *
 * The boot screen (inline in index.html) is advanced between stages and any
 * thrown error is surfaced on it rather than leaving a black screen. Boot work
 * is chunked across animation frames so the progress bar actually paints on a
 * slow phone.
 */

import { Engine } from './core/Engine.js';
import { bus } from './core/Events.js';
import { detectDevice } from './core/Performance.js';
import { PRESETS, IS_IOS } from './core/Config.js';
import { MaterialLibrary } from './materials/Materials.js';
import { Textures } from './materials/Textures.js';
import { buildWorld, disposeWorld } from './world/World.js';
import { SkySystem } from './systems/SkySystem.js';
import { RainVortex } from './systems/RainVortex.js';
import { WeatherSystem } from './systems/WeatherSystem.js';
import { AirportLife } from './systems/AirportLife.js';
import { CameraSystem } from './systems/CameraSystem.js';
import { UISystem } from './ui/UISystem.js';

const bootEl = document.getElementById('boot');
const barEl = document.querySelector('#bootbar i');
const msgEl = document.getElementById('bootmsg');
const errEl = document.getElementById('booterror');

function progress(pct, msg) {
  if (barEl) barEl.style.width = `${Math.round(pct)}%`;
  if (msgEl && msg) msgEl.textContent = msg;
}

function fail(err) {
  const text = err && err.stack ? err.stack : String(err);
  console.error('[boot] fatal', err);
  if (errEl) {
    errEl.style.display = 'block';
    // A raw "Error creating WebGL context" is meaningless to a visitor (it also
    // fires on hardware-disabled / old-iOS devices). Give an actionable message.
    const webgl = /webgl|context could not be created/i.test(text);
    errEl.textContent = webgl
      ? 'This experience needs WebGL, which this browser could not start. ' +
        'Try a recent version of Chrome, Edge or Safari with hardware acceleration enabled.'
      : `Failed to start: ${text.split('\n')[0]}`;
  }
  if (bootEl) bootEl.classList.remove('hidden');
}

/** Yield to the browser so the boot screen can paint between stages. */
const frame = () => new Promise((r) => requestAnimationFrame(() => r()));

/* Global guards: anything thrown after boot still reaches the user. */
window.addEventListener('error', (e) => {
  if (!bootEl || bootEl.classList.contains('hidden')) return;
  fail(e.error || e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  if (!bootEl || bootEl.classList.contains('hidden')) return;
  fail(e.reason);
});

/**
 * Texture quality is a MULTIPLIER on the base canvas sizes in Textures.js
 * (capped at 1024), not an absolute pixel size.
 */
function textureScale(preset) {
  if (preset.name === 'HIGH') return 1.5;
  if (preset.name === 'MEDIUM') return 1.0;
  return 0.5;
}

/**
 * Rebuild everything whose content is baked per preset. Keeps the sky / camera
 * / UI systems alive and swaps the world + particle-driven systems.
 */
function makePresetSwitcher(engine, holder) {
  return function applyPreset(name) {
    if (!PRESETS[name] || name === engine.presetName) return;
    try {
      // Preserve the player's ambient choices: a quality change must not
      // silently reset the weather/time the user picked.
      const prevWeather = (holder.weather && holder.weather.state) || 'clear';

      engine.setPreset(name);

      // Tear the preset-baked systems + world down first, so nothing is still
      // holding a reference to the materials/textures that are replaced below.
      for (const key of ['vortex', 'weather', 'life']) {
        const sys = holder[key];
        if (sys) {
          engine.remove(sys);
          sys.dispose();
        }
      }
      disposeWorld(engine);

      // Texture resolution is decided when a texture is first generated, so a
      // quality change only takes effect if the cached textures — and the
      // materials bound to them — are regenerated. Dropping the textures
      // without the materials would leave them pointing at disposed textures,
      // so both are cleared and rebuilt lazily as the world rebuilds below.
      Textures.disposeAllTextures();
      Textures.setTextureQuality({ size: textureScale(engine.preset), aniso: engine.preset.anisotropy });
      engine.materials.setPreset(engine.presetName);
      engine.materials.dispose();

      buildWorld(engine);

      holder.vortex = engine.add(new RainVortex(), 'rain-vortex');
      holder.weather = engine.add(new WeatherSystem(), 'weather');
      holder.life = engine.add(new AirportLife(), 'life');

      // The rebuilt materials start at their default emissive levels; re-emit
      // the current hour so the sky system re-applies the day/night lighting.
      if (holder.sky) bus.emit('ui:time', { hour: holder.sky.hour });
      // Re-apply the ambience that was active before the rebuild.
      bus.emit('ui:weather', { state: prevWeather });
      progress(100, `Graphics: ${engine.preset.label}`);
    } catch (err) {
      console.error('[preset] rebuild failed', err);
    }
  };
}

async function boot() {
  const canvas = document.getElementById('viewport');
  if (!canvas) throw new Error('viewport canvas missing');

  progress(6, 'Detecting device…');
  await frame();
  const device = detectDevice();
  const presetName = device.tier || 'MEDIUM';

  progress(16, `Building renderer (${presetName})…`);
  await frame();
  const engine = new Engine(canvas, { preset: presetName, device });
  engine.materials = new MaterialLibrary(presetName);
  Textures.setTextureQuality({ size: textureScale(engine.preset), aniso: engine.preset.anisotropy });

  progress(32, 'Constructing airport geometry…');
  await frame();
  const worldRoot = buildWorld(engine);
  const report = (engine.world && engine.world.report) || { built: [], failed: [] };
  if (report.failed.length) {
    console.warn('[boot] zones that failed to build:', report.failed.join(', '));
  }
  console.info(
    `[boot] world ready — ${report.built.length} zones, ${report.meshes} meshes, device tier ${presetName}`
  );
  void worldRoot;

  progress(58, 'Starting atmosphere & water…');
  await frame();
  const holder = {};
  const sky = engine.add(new SkySystem(), 'sky');
  holder.sky = sky;
  holder.vortex = engine.add(new RainVortex(), 'rain-vortex');
  holder.weather = engine.add(new WeatherSystem(), 'weather');
  holder.life = engine.add(new AirportLife(), 'life');

  progress(80, 'Wiring controls & interface…');
  await frame();
  engine.add(new CameraSystem(), 'camera');
  const ui = engine.add(new UISystem({ mobile: device.isMobile }), 'ui');

  bus.on('ui:preset', (p) => p && p.name && makePresetSwitcher(engine, holder)(p.name));

  progress(94, 'Finalising…');
  await frame();
  engine.start();

  progress(100, 'Ready');
  await frame();
  if (bootEl) {
    bootEl.classList.add('hidden');
    setTimeout(() => {
      if (bootEl && bootEl.parentNode) bootEl.parentNode.removeChild(bootEl);
    }, 900);
  }
  void ui;

  // Expose for debugging / the smoke test.
  window.__changi = { engine, device, IS_IOS };
}

boot().catch(fail);
