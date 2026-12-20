/**
 * browser.mjs — real runtime smoke test (run with `npm run browser`).
 *
 * This is the only check that actually renders the app. It launches the bundled
 * Chrome headless shell with a software WebGL backend, loads the running dev /
 * preview server, and asserts that:
 *   - the page reaches `window.__changi` (i.e. boot() completed),
 *   - no uncaught exception or console error was emitted,
 *   - the renderer is actually drawing (non-zero draw calls / triangles),
 *   - the world + all expected systems are live,
 *   - a scripted interaction pass (walk, open menu, change weather, switch
 *     camera, change preset) produces no additional errors.
 *
 * Usage: node tools/browser.mjs [url]        (default http://localhost:5173)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.join(__dirname, 'out');

const CHROME =
  process.env.CHROME_PATH ||
  '/root/.cache/puppeteer/chrome/linux-155.0.8059.39/chrome-linux64/chrome';

const URL = process.argv[2] || 'http://localhost:5173';

const failures = [];
const notes = [];
const ok = (m) => notes.push(`  ok  ${m}`);
const bad = (m) => failures.push(`  XX  ${m}`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      // Software WebGL so the app can run without a GPU in CI.
      '--enable-unsafe-swiftshader',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--window-size=1280,800',
    ],
  });

  const errors = [];
  const warnings = [];
  const badRequests = [];

  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800, deviceScaleFactor: 1 });

  page.on('response', (res) => {
    if (res.status() >= 400) badRequests.push(`${res.status()} ${res.url()}`);
  });
  page.on('requestfailed', (req) => {
    badRequests.push(`failed ${req.url()} (${req.failure() && req.failure().errorText})`);
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('error', (e) => errors.push(`crash: ${e.message}`));
  page.on('console', (msg) => {
    const t = msg.type();
    const text = msg.text();
    if (t === 'error') errors.push(`console.error: ${text}`);
    else if (t === 'warning') warnings.push(text);
  });

  console.log(`\nChangi Airport 3D — browser smoke test\n\n  url: ${URL}\n`);

  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });

  // Boot builds the whole world; give it a generous window on software GL.
  try {
    await page.waitForFunction('window.__changi && window.__changi.engine', { timeout: 90000 });
    ok('booted — window.__changi is available');
  } catch (err) {
    // Surface whatever the boot screen says before giving up.
    const bootError = await page
      .evaluate(() => {
        const el = document.getElementById('booterror');
        return el ? el.textContent : '(no #booterror)';
      })
      .catch(() => '(evaluate failed)');
    bad(`boot never completed (bootError: ${bootError})`);
    errors.forEach((e) => bad(e));
    await browser.close();
    report();
    return;
  }

  // Let a few seconds of animation run so any per-frame error surfaces.
  await sleep(4000);

  const stats = await page.evaluate(() => {
    const c = window.__changi;
    const engine = c.engine;
    const info = engine.renderer.info;
    return {
      preset: engine.presetName,
      systems: engine.systems.map((s) => s.name || '?'),
      running: engine.running,
      contextLost: engine.contextLost,
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      programs: info.programs ? info.programs.length : 0,
      worldZones: engine.world && engine.world.report ? engine.world.report.built.length : 0,
      worldFailed: engine.world && engine.world.report ? engine.world.report.failed : [],
      colliders: engine.world && engine.world.colliders ? engine.world.colliders.length : 0,
      hasSky: !!(engine.scene.fog !== undefined),
      drawCallsVisible: info.render.calls,
    };
  });

  ok(`preset=${stats.preset} running=${stats.running} contextLost=${stats.contextLost}`);
  ok(`systems: ${stats.systems.join(', ')}`);
  ok(`world zones built: ${stats.worldZones} (failed: ${stats.worldFailed.length})`);
  ok(
    `renderer: ${stats.calls} calls, ${(stats.triangles / 1000).toFixed(0)}k tris, ` +
      `${stats.geometries} geometries, ${stats.textures} textures, ${stats.programs} programs`
  );

  if (stats.contextLost) bad('WebGL context was lost during the run');
  if (!stats.running) bad('engine loop is not running');
  if (stats.worldFailed.length) bad(`zones failed to build: ${stats.worldFailed.join(', ')}`);
  if (stats.calls < 1 && stats.triangles < 1) {
    // Under software GL the very first frames may still be compiling; try once more.
    await sleep(2500);
    const again = await page.evaluate(() => window.__changi.engine.renderer.info.render.calls);
    if (again < 1) bad('renderer issued zero draw calls — nothing is being drawn');
    else ok(`renderer drew ${again} calls on retry`);
  } else {
    ok('scene is actively rendering');
  }

  for (const name of ['sky', 'rain-vortex', 'weather', 'life', 'camera', 'ui']) {
    if (!stats.systems.includes(name)) bad(`expected system "${name}" is missing`);
  }

  await page.screenshot({ path: path.join(OUT_DIR, 'desktop.png') });
  ok('screenshot written: desktop.png');

  /* ---------------- scripted interaction pass ---------------- */

  const before = errors.length;

  // 1. Walk forward for a moment (WASD path).
  await page.keyboard.down('KeyW');
  await sleep(900);
  await page.keyboard.up('KeyW');

  // 2. Orbit the camera with the drag fallback.
  await page.mouse.move(640, 400);
  await page.mouse.down();
  await page.mouse.move(760, 380, { steps: 8 });
  await page.mouse.up();
  await sleep(200);

  // 3. Open the menu and exercise weather / camera / time / preset.
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('.cg-btn')].find((b) => /Menu/i.test(b.textContent));
    if (btn) btn.click();
  });
  await sleep(300);

  const clicked = await page.evaluate(() => {
    const clickText = (re) => {
      const b = [...document.querySelectorAll('.cg-btn')].find((x) => re.test(x.textContent));
      if (b) {
        b.click();
        return b.textContent.trim();
      }
      return null;
    };
    return {
      weather: clickText(/Light Rain/i) || clickText(/Heavy Rain/i),
      third: clickText(/Third Person/i),
      low: clickText(/^Low/i),
    };
  });
  ok(`menu clicks -> weather:${clicked.weather} camera:${clicked.third} preset:${clicked.low}`);

  // Let the weather + preset rebuild settle.
  await sleep(3500);

  const after = await page.evaluate(() => {
    const engine = window.__changi.engine;
    const weather = engine.systems.find((s) => s.name === 'weather');
    const life = engine.systems.find((s) => s.name === 'life');
    const vortex = engine.systems.find((s) => s.name === 'rain-vortex');
    return {
      preset: engine.presetName,
      zones: engine.world && engine.world.report ? engine.world.report.built.length : 0,
      calls: engine.renderer.info.render.calls,
      contextLost: engine.contextLost,
      running: engine.running,
      weather: weather && weather.state,
      hud: (document.querySelector('.cg-hud') || {}).textContent || '',
      enginePreset: engine.presetName,
      perfPreset: engine.perf && engine.perf.presetName,
      statsPreset: engine.perf && engine.perf.stats().preset,
      systemUpdates: engine.systems.map((s) => `${s.name || '?'}:${s.update ? 'ok' : 'NULL'}`),
      hasLife: !!life && !!life.group,
      hasVortex: !!vortex && !!vortex.group,
    };
  });
  ok(
    `after interactions: preset=${after.preset} zones=${after.zones} calls=${after.calls} ` +
      `weather=${after.weather}`
  );
  ok(`preset labels -> engine:${after.enginePreset} perf:${after.perfPreset} stats:${after.statsPreset}`);
  ok(`system update liveness -> ${after.systemUpdates.join(', ')}`);

  // The performance HUD only repaints every 0.5 s of *simulated* time, and the
  // engine clamps dt to 0.1 s/frame. Headless software GL renders at ~1 fps, so
  // simulated time crawls — poll for the HUD instead of trusting a fixed sleep.
  let hudUpdated = true;
  try {
    await page.waitForFunction(
      () => {
        const el = document.querySelector('.cg-hud');
        return !!el && el.textContent.includes(window.__changi.engine.presetName);
      },
      { timeout: 40000, polling: 500 }
    );
  } catch (err) {
    hudUpdated = false;
  }
  const hudText = await page.evaluate(() => {
    const el = document.querySelector('.cg-hud');
    return el ? el.textContent : '';
  });
  if (hudUpdated) ok(`performance HUD tracks the preset (reads "${hudText.replace(/\n/g, ' | ')}")`);
  else bad(`performance HUD never reflected preset ${after.preset} (reads "${hudText.replace(/\n/g, ' | ')}")`);

  if (after.contextLost) bad('context lost after preset switch');
  if (!after.running) bad('loop stopped after interactions');
  if (after.zones < 10) bad(`world shrank after preset switch (${after.zones} zones)`);
  // A quality change must NOT discard the player's weather choice.
  if (after.weather !== 'lightRain') {
    bad(`preset switch reset the weather (expected lightRain, got ${after.weather})`);
  } else {
    ok('weather choice survives a graphics-preset rebuild');
  }
  if (!after.hasVortex) bad('rain vortex was not rebuilt after the preset switch');
  if (!after.hasLife) bad('airport life was not rebuilt after the preset switch');

  await page.screenshot({ path: path.join(OUT_DIR, 'after-interaction.png') });
  ok('screenshot written: after-interaction.png');

  const newErrors = errors.slice(before);
  if (newErrors.length) newErrors.forEach((e) => bad(`interaction: ${e}`));
  else ok('no errors emitted during the interaction pass');

  /* ---------------- memory-leak audit: repeated graphics rebuilds ---------------- */

  // A graphics-preset change tears down + rebuilds the world and the particle
  // systems. If any of that teardown misses a geometry / texture / system, the
  // counts climb monotonically. Drive the real menu path several times and
  // check every preset returns to the same plateau.
  const pickGfx = async (label) => {
    await page.evaluate((label) => {
      const btn = [...document.querySelectorAll('.cg-btn')].find((b) =>
        new RegExp(`^${label}`, 'i').test(b.textContent)
      );
      if (btn) btn.click();
    }, label);
    await sleep(1200);
  };

  const samples = [];
  for (let i = 0; i < 9; i++) {
    await pickGfx(['Low', 'High', 'Medium'][i % 3]);
    samples.push(
      await page.evaluate(() => {
        const e = window.__changi.engine;
        // `renderer.info.memory.*` only counts resources that have actually
        // been submitted for drawing, so a world rebuilt a millisecond ago
        // reads low until the next frame. Force one render from the (static)
        // camera so every sample is measured on equal terms — a missed
        // disposal then shows up as monotonic growth instead of noise.
        e.renderer.render(e.scene, e.camera);
        const info = e.renderer.info;
        const concrete = e.materials && e.materials.get('concrete');
        return {
          preset: e.presetName,
          geo: info.memory.geometries,
          tex: info.memory.textures,
          // Resolution of a shared base texture — proves the quality multiplier
          // is actually applied when the preset changes.
          texW: concrete && concrete.map && concrete.map.image ? concrete.map.image.width : null,
          zones: e.world && e.world.report ? e.world.report.built.length : 0,
          systems: e.systems.length,
        };
      })
    );
  }

  const byPreset = new Map();
  for (const s of samples) {
    if (!byPreset.has(s.preset)) byPreset.set(s.preset, []);
    byPreset.get(s.preset).push(s);
  }
  let grew = false;
  for (const [preset, list] of byPreset) {
    const first = list[0];
    const last = list[list.length - 1];
    const dGeo = last.geo - first.geo;
    const dTex = last.tex - first.tex;
    const dSys = last.systems - first.systems;
    ok(
      `${preset} x${list.length} rebuilds: geometries ${first.geo}→${last.geo}, ` +
        `textures ${first.tex}→${last.tex}, systems ${first.systems}`
    );
    if (dGeo > 4 || dTex > 4 || dSys !== 0 || last.zones < 10) {
      grew = true;
      bad(
        `${preset} leaked across rebuilds (geo ${dGeo >= 0 ? '+' : ''}${dGeo}, ` +
          `tex ${dTex >= 0 ? '+' : ''}${dTex}, systems ${dSys >= 0 ? '+' : ''}${dSys}, zones ${last.zones})`
      );
    }
  }
  if (!grew) ok('no GPU resource growth across 9 graphics-preset rebuilds');

  // The quality multiplier must actually change texture resolution: a preset
  // switch has to regenerate the cached textures, not reuse the first boot's
  // bitmaps (the bug this probe exists to catch). LOW (x0.5) must be strictly
  // smaller than HIGH (x1.5); and every sample must have resolved a texture.
  const widthByPreset = new Map();
  for (const s of samples) {
    if (!widthByPreset.has(s.preset)) widthByPreset.set(s.preset, new Set());
    if (s.texW) widthByPreset.get(s.preset).add(s.texW);
  }
  const widthList = (p) => [...(widthByPreset.get(p) || [])];
  const lowMax = Math.max(0, ...widthList('LOW'));
  const highMax = Math.max(0, ...widthList('HIGH'));
  if (lowMax === 0 || highMax === 0) {
    bad(`base texture resolution was not resolvable (LOW ${widthList('LOW').join('/') || 'none'}, HIGH ${widthList('HIGH').join('/') || 'none'})`);
  } else if (lowMax < highMax) {
    ok(`base texture resolution tracks the preset (LOW ${widthList('LOW').join('/')}px < HIGH ${widthList('HIGH').join('/')}px)`);
  } else {
    bad(`base texture resolution does not change with preset (LOW ${lowMax}px, HIGH ${highMax}px)`);
  }

  /* ---------------- iPhone-sized viewport ---------------- */

  const mobile = await browser.newPage();
  const mobileErrors = [];
  mobile.on('pageerror', (e) => mobileErrors.push(`pageerror: ${e.message}`));
  mobile.on('console', (m) => {
    if (m.type() === 'error') mobileErrors.push(`console.error: ${m.text()}`);
  });
  await mobile.emulate({
    viewport: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true },
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  });
  await mobile.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  try {
    await mobile.waitForFunction('window.__changi && window.__changi.engine', { timeout: 90000 });
    await sleep(3000);
    const m = await mobile.evaluate(() => ({
      touch: !!document.querySelector('.cg-stick'),
      dpad: !!document.querySelector('.cg-dpad'),
      preset: window.__changi.engine.presetName,
      calls: window.__changi.engine.renderer.info.render.calls,
    }));
    ok(`iPhone viewport: joystick=${m.touch} dpad=${m.dpad} preset=${m.preset} calls=${m.calls}`);
    if (!m.touch) bad('mobile joystick was not built for the iPhone user-agent');

    // 1. Touch the joystick and confirm it actually drives the player (this is
    //    the whole point of the mobile controls, and it exercises the
    //    touchstart/move → input:move → CameraSystem path on the phone layout).
    const posOf = () =>
      mobile.evaluate(() => {
        const c = window.__changi.engine.systems.find((s) => s.name === 'camera');
        return c && c.player ? { x: c.player.x, z: c.player.z } : null;
      });
    const start = await posOf();
    const stick = await mobile.evaluate(() => {
      const r = document.querySelector('.cg-stick').getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r.width / 2 };
    });
    await mobile.touchscreen.touchStart(stick.cx, stick.cy);
    await mobile.touchscreen.touchMove(stick.cx, stick.cy - stick.r * 0.8);
    await sleep(1600);
    await mobile.touchscreen.touchEnd();
    await sleep(300);
    const end = await posOf();
    if (!start || !end) bad('camera system did not expose a player position');
    else {
      const moved = Math.hypot(end.x - start.x, end.z - start.z);
      if (moved > 0.05) ok(`virtual joystick moved the player (${moved.toFixed(2)} m)`);
      else bad(`virtual joystick did not move the player (${moved.toFixed(3)} m)`);
    }

    // 2. WebGL context loss / restore — Safari drops the context under memory
    //    pressure far more readily than desktop Chrome. Dispatch the events the
    //    engine listens for and confirm it survives the round-trip.
    const ctx = await mobile.evaluate(async () => {
      const engine = window.__changi.engine;
      const canvas = engine.canvas;
      canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
      const lost = engine.contextLost;
      canvas.dispatchEvent(new Event('webglcontextrestored'));
      // One frame must render cleanly afterwards.
      await new Promise((r) => requestAnimationFrame(() => r()));
      engine.renderer.render(engine.scene, engine.camera);
      return { lost, restored: !engine.contextLost, running: engine.running };
    });
    if (ctx.lost && ctx.restored && ctx.running) {
      ok('WebGL context-loss handling recovers cleanly (contextLost → restored)');
    } else {
      bad(`WebGL context-loss handling failed (${JSON.stringify(ctx)})`);
    }

    // 3. Orientation / viewport change — iOS reports the new metrics late, so
    //    the engine recomputes from window.innerWidth on resize. Assert the
    //    engine follows the window and the camera aspect follows the viewport
    //    (the emulator does not always push a resize event of its own).
    await mobile.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    await sleep(500);
    const resized = await mobile.evaluate(() => {
      const engine = window.__changi.engine;
      window.dispatchEvent(new Event('resize'));
      return {
        innerW: window.innerWidth,
        innerH: window.innerHeight,
        w: engine.viewportWidth,
        h: engine.viewportHeight,
        aspect: Number(engine.camera.aspect.toFixed(3)),
      };
    });
    const aspectOk = Math.abs(resized.aspect - resized.innerW / resized.innerH) < 0.02;
    if (resized.w === resized.innerW && resized.h === resized.innerH && aspectOk) {
      ok(`viewport/resize handled (engine ${resized.w}x${resized.h}, aspect ${resized.aspect})`);
    } else {
      bad(`viewport/resize not handled (${JSON.stringify(resized)})`);
    }

    await mobile.screenshot({ path: path.join(OUT_DIR, 'iphone.png') });
    ok('screenshot written: iphone.png');
  } catch (err) {
    bad(`iPhone viewport failed to boot: ${err.message}`);
  }
  mobileErrors.forEach((e) => bad(`iphone: ${e}`));

  /* ---------------- full error roll-up ---------------- */

  if (errors.length) errors.forEach((e) => bad(e));
  else ok('no uncaught errors or console.error output during the whole run');

  if (badRequests.length) badRequests.forEach((r) => bad(`http ${r}`));
  else ok('every network request succeeded (no 4xx/5xx)');

  if (warnings.length) {
    notes.push(`  --  ${warnings.length} console warning(s), first 3:`);
    warnings.slice(0, 3).forEach((w) => notes.push(`        ${w}`));
  }

  await browser.close();
  report();
}

function report() {
  console.log(notes.join('\n'));
  if (failures.length) {
    console.log('\nFAILURES:');
    console.log(failures.join('\n'));
    console.log(`\n${failures.length} check(s) failed.\n`);
    process.exit(1);
  }
  console.log('\nAll browser checks passed.\n');
}

run().catch((err) => {
  console.error('\nbrowser harness crashed:\n', err);
  process.exit(2);
});
