/**
 * smoke.mjs — headless pre-flight checks (run with `npm run smoke`).
 *
 * This does NOT need a browser. It verifies the things that would otherwise
 * only fail at runtime on a device:
 *   1. every zone builder module required by World.js exists on disk,
 *   2. every material key requested anywhere in the code has a matching
 *      `_build_<key>` factory in Materials.js (a typo here is the single most
 *      common cause of the magenta "fallback" material),
 *   3. the world layout data is self-consistent,
 *   4. index.html's module entry point resolves.
 *
 * Exit code is non-zero when anything fails, so CI / a pre-commit hook catches
 * it before it reaches Safari.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'src');

const failures = [];
const notes = [];
const ok = (msg) => notes.push(`  ok  ${msg}`);
const bad = (msg) => failures.push(`  XX  ${msg}`);

function read(p) {
  return fs.readFileSync(path.join(root, p), 'utf8');
}

function exists(p) {
  return fs.existsSync(path.join(root, p));
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

/* ---------------------------------------------------------------- */
/* 1. required modules                                              */
/* ---------------------------------------------------------------- */

const REQUIRED = [
  'src/main.js',
  'src/core/Engine.js',
  'src/core/Events.js',
  'src/core/Config.js',
  'src/core/Performance.js',
  'src/core/Disposer.js',
  'src/materials/Materials.js',
  'src/materials/Textures.js',
  'src/world/World.js',
  'src/world/Layout.js',
  'src/world/GeoUtil.js',
  'src/world/MeshBuilder.js',
  'src/world/Terrain.js',
  'src/world/Runways.js',
  'src/world/Taxiways.js',
  'src/world/Aprons.js',
  'src/world/Roads.js',
  'src/world/Parking.js',
  'src/world/Terminals.js',
  'src/world/Towers.js',
  'src/world/Skytrain.js',
  'src/world/Jewel.js',
  'src/world/Vegetation.js',
  'src/world/StreetLighting.js',
  'src/world/Signage.js',
  'src/systems/SkySystem.js',
  'src/systems/RainVortex.js',
  'src/systems/WeatherSystem.js',
  'src/systems/AirportLife.js',
  'src/systems/CameraSystem.js',
  'src/ui/UISystem.js',
];
for (const rel of REQUIRED) {
  if (exists(rel)) ok(`module present: ${rel}`);
  else bad(`module MISSING: ${rel}`);
}

/* ---------------------------------------------------------------- */
/* 2. material key coverage                                         */
/* ---------------------------------------------------------------- */

const materialsSrc = read('src/materials/Materials.js');
const builders = new Set();
for (const m of materialsSrc.matchAll(/_build_([A-Za-z0-9_]+)\s*\(/g)) builders.add(m[1]);

const SPECIAL = new Set(['sign', 'solid', 'get', 'set']); // non-_build accessors
const usedKeys = new Map(); // key -> file

for (const file of [...walk(path.join(src, 'world')), ...walk(path.join(src, 'systems')), ...walk(path.join(src, 'ui'))]) {
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/(?:materials|mats|lib)\.get\(\s*['"]([A-Za-z0-9_]+)['"]/g)) {
    usedKeys.set(m[1], path.relative(root, file));
  }
}

const missingKeys = [];
for (const [key, file] of usedKeys) {
  if (SPECIAL.has(key)) continue;
  if (!builders.has(key)) missingKeys.push(`${key} (used in ${file})`);
}
if (missingKeys.length) {
  for (const k of missingKeys) bad(`material key has no _build_ factory: ${k}`);
} else {
  ok(`all ${usedKeys.size} requested material keys resolve to a factory`);
}

/* ---------------------------------------------------------------- */
/* 3. layout self-consistency                                       */
/* ---------------------------------------------------------------- */

let layout;
try {
  layout = await import(path.join(src, 'world/Layout.js'));
} catch (err) {
  bad(`could not import Layout.js: ${err.message}`);
}

if (layout) {
  const { RUNWAYS, TERMINALS, JEWEL, ROADS, RUNWAY_ROT_Y, place, unplace } = layout;
  if (RUNWAYS.length === 3) ok('3 runways defined');
  else bad(`expected 3 runways, found ${RUNWAYS.length}`);

  if (TERMINALS.length === 4) ok('4 terminals defined');
  else bad(`expected 4 terminals, found ${TERMINALS.length}`);

  const ids = new Set(TERMINALS.map((t) => t.id));
  for (const id of ['T1', 'T2', 'T3', 'T4']) {
    if (!ids.has(id)) bad(`terminal ${id} missing`);
  }
  // Distinct roof profiles are a hard requirement of the brief.
  const roofs = new Set(TERMINALS.map((t) => t.roof));
  if (roofs.size === 4) ok('all four terminals have distinct roof profiles');
  else bad(`terminals share roof profiles: ${[...roofs].join(', ')}`);

  if (ROADS.length >= 5) ok(`${ROADS.length} road polylines`);
  else bad('not enough roads');

  if (JEWEL && JEWEL.vortexHeight === 40) ok('Rain Vortex height is 40 m (verified)');
  else bad('Rain Vortex height is not 40 m');

  // place()/unplace() must round-trip.
  const p = place(1234, -567, 0);
  const back = unplace(p.x, p.z);
  if (Math.abs(back.a - 1234) < 1e-6 && Math.abs(back.p + 567) < 1e-6) ok('place/unplace round-trip');
  else bad(`place/unplace mismatch: got a=${back.a}, p=${back.p}`);

  if (Number.isFinite(RUNWAY_ROT_Y)) ok('runway rotation defined');
  else bad('RUNWAY_ROT_Y is not finite');

  const stats = layout.layoutStats();
  ok(`layout stats: ${JSON.stringify(stats)}`);
}

/* ---------------------------------------------------------------- */
/* 4. entry point                                                   */
/* ---------------------------------------------------------------- */

const html = read('index.html');
if (/src="\.?\/?src\/main\.js"/.test(html)) ok('index.html points at src/main.js');
else bad('index.html does not reference src/main.js');

/* ---------------------------------------------------------------- */

console.log('\nChangi Airport 3D — smoke test\n');
console.log(notes.join('\n'));
if (failures.length) {
  console.log('\nFAILURES:');
  console.log(failures.join('\n'));
  console.log(`\n${failures.length} check(s) failed.\n`);
  process.exit(1);
}
console.log('\nAll checks passed.\n');
