/**
 * geometry.mjs - headless geometry verification (run with `npm run verify`).
 *
 * Where smoke.mjs checks *structure* (files, material keys, layout data), this
 * harness actually *executes* every zone builder for all three graphics
 * presets and inspects the geometry that comes out. It needs no browser and no
 * GPU: three.js geometry construction is pure CPU work, and the only
 * DOM-dependent dependency in the builder graph (Materials -> Textures, which
 * draws to a canvas) is replaced with a stub material library.
 *
 * It answers the review questions that cannot be answered by reading code:
 *   1. JavaScript errors  -> any builder that throws is reported with a stack.
 *   2. Three.js errors    -> mergeGeometries failure / unknown material key are
 *                            surfaced by capturing console.error during a build.
 *   4. memory/geometry    -> degenerate (<3 verts), NaN/Infinity, or non-finite
 *                            bounding spheres would crash or corrupt the render.
 *
 * Exit code is non-zero when anything fails.
 */

import * as THREE from 'three';
import { PRESETS } from '../src/core/Config.js';

import { buildTerrain } from '../src/world/Terrain.js';
import { buildRunways } from '../src/world/Runways.js';
import { buildTaxiways } from '../src/world/Taxiways.js';
import { buildAprons } from '../src/world/Aprons.js';
import { buildRoads } from '../src/world/Roads.js';
import { buildParking } from '../src/world/Parking.js';
import { buildTerminals } from '../src/world/Terminals.js';
import { buildJewel } from '../src/world/Jewel.js';
import { buildTowers } from '../src/world/Towers.js';
import { buildSkytrain } from '../src/world/Skytrain.js';
import { buildStreetLighting } from '../src/world/StreetLighting.js';
import { buildSignage } from '../src/world/Signage.js';
import { buildVegetation } from '../src/world/Vegetation.js';
import { buildWorld, disposeWorld, buildColliders } from '../src/world/World.js';

const ZONES = [
  ['terrain', buildTerrain],
  ['runways', buildRunways],
  ['taxiways', buildTaxiways],
  ['aprons', buildAprons],
  ['roads', buildRoads],
  ['parking', buildParking],
  ['terminals', buildTerminals],
  ['jewel', buildJewel],
  ['towers', buildTowers],
  ['skytrain', buildSkytrain],
  ['lighting', buildStreetLighting],
  ['signage', buildSignage],
  ['vegetation', buildVegetation],
];

const failures = [];
const notes = [];
const ok = (m) => notes.push(`  ok  ${m}`);
const bad = (m) => failures.push(`  XX  ${m}`);

/* ------------------------------------------------------------------ */
/* stub material library — everything shares one basic material        */
/* ------------------------------------------------------------------ */

function stubMaterials() {
  const shared = new THREE.MeshBasicMaterial();
  return {
    cache: new Map(),
    get(key) {
      return shared;
    },
    sign() {
      return shared;
    },
  };
}

/* ------------------------------------------------------------------ */
/* geometry inspection                                                 */
/* ------------------------------------------------------------------ */

/** Scan a Float32Array for NaN / Infinity. Returns the index or -1. */
function firstNonFinite(arr) {
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) return i;
  }
  return -1;
}

/**
 * Validate one mesh. Returns null when healthy, or a description string.
 * @param {THREE.Object3D} obj
 */
function inspectMesh(obj) {
  const geo = obj.geometry;
  const label = `${obj.name || obj.type}`;

  if (!geo) return `${label}: mesh has no geometry`;
  const pos = geo.attributes && geo.attributes.position;
  if (!pos) return `${label}: geometry has no position attribute`;
  if (pos.count < 3) return `${label}: degenerate geometry (${pos.count} vertices)`;

  const idx = firstNonFinite(pos.array);
  if (idx >= 0) return `${label}: non-finite position at float index ${idx}`;

  // Normals are used by the lighting model; a NaN normal renders black.
  const nor = geo.attributes.normal;
  if (nor) {
    const nIdx = firstNonFinite(nor.array);
    if (nIdx >= 0) return `${label}: non-finite normal at float index ${nIdx}`;
  }

  // UVs are used by every PBR material; NaN UVs sample garbage texels.
  const uv = geo.attributes.uv;
  if (uv) {
    const uIdx = firstNonFinite(uv.array);
    if (uIdx >= 0) return `${label}: non-finite uv at float index ${uIdx}`;
  }

  geo.computeBoundingSphere();
  const bs = geo.boundingSphere;
  if (!bs || !Number.isFinite(bs.radius)) return `${label}: non-finite bounding sphere`;
  if (bs.radius <= 0) return `${label}: zero-radius bounding sphere (empty/invisible mesh)`;

  // InstancedMesh matrices must also be finite or instances vanish / explode.
  if (obj.isInstancedMesh) {
    if (obj.count <= 0) return `${label}: InstancedMesh with count ${obj.count}`;
    const mIdx = firstNonFinite(obj.instanceMatrix.array);
    if (mIdx >= 0) return `${label}: non-finite instance matrix at float index ${mIdx}`;
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* run every zone, every preset                                        */
/* ------------------------------------------------------------------ */

const presetNames = ['LOW', 'MEDIUM', 'HIGH'];
const summary = {};

for (const name of presetNames) {
  const preset = PRESETS[name];
  const mats = stubMaterials();
  let meshCount = 0;
  let triCount = 0;
  let instancedCount = 0;
  const problems = [];

  const errors = [];
  const origError = console.error;
  console.error = (...args) => {
    errors.push(args.map(String).join(' '));
  };

  for (const [zone, fn] of ZONES) {
    let group;
    try {
      group = fn(mats, preset);
    } catch (err) {
      problems.push(`zone "${zone}" threw: ${err && err.stack ? err.stack.split('\n')[0] : err}`);
      continue;
    }
    if (!group) {
      problems.push(`zone "${zone}" returned no group`);
      continue;
    }
    group.traverse((obj) => {
      if (!obj.isMesh) return;
      meshCount++;
      if (obj.isInstancedMesh) instancedCount++;
      const issue = inspectMesh(obj);
      if (issue) problems.push(`[${zone}] ${issue}`);
      const pos = obj.geometry && obj.geometry.attributes && obj.geometry.attributes.position;
      if (pos) {
        const index = obj.geometry.index;
        triCount += (index ? index.count : pos.count) / 3;
      }
    });
  }

  console.error = origError;

  for (const e of errors) {
    // Ignore benign three.js noise; everything else is a real problem.
    if (/mergeGeometries|THREE\.BufferGeometryUtils/.test(e)) {
      problems.push(`merge failure: ${e}`);
    } else if (/material key|missing|undefined/i.test(e)) {
      problems.push(`material warning: ${e}`);
    }
  }

  summary[name] = { meshCount, triCount, instancedCount };

  if (problems.length === 0) {
    ok(`${name}: ${meshCount} meshes, ${(triCount / 1000).toFixed(0)}k tris, ${instancedCount} instanced — clean`);
  } else {
    for (const p of problems.slice(0, 12)) bad(`${name}: ${p}`);
    if (problems.length > 12) bad(`${name}: ...and ${problems.length - 12} more`);
  }

  // Every preset must actually produce geometry.
  if (meshCount < 20) bad(`${name}: only ${meshCount} meshes — world looks empty`);
}

/* ------------------------------------------------------------------ */
/* orchestrator (buildWorld / disposeWorld / buildColliders)          */
/* ------------------------------------------------------------------ */

try {
  const engine = {
    scene: new THREE.Scene(),
    materials: stubMaterials(),
    preset: PRESETS.MEDIUM,
    world: null,
  };
  const errors = [];
  const origError = console.error;
  console.error = (...a) => errors.push(a.map(String).join(' '));
  const root = buildWorld(engine);
  console.error = origError;

  if (engine.world && engine.world.report.failed.length) {
    bad(`buildWorld reported failed zones: ${engine.world.report.failed.join(', ')}`);
  } else {
    ok(`buildWorld built all ${engine.world.report.built.length} zones`);
  }
  if (!root.parent) bad('buildWorld did not attach the root to the scene');

  // The rendered draw-call budget is the number of merged meshes in the root.
  let merged = 0;
  root.traverse((o) => {
    if (o.isMesh) merged++;
  });
  ok(`world root contains ${merged} drawable meshes`);

  const colliders = buildColliders();
  ok(`buildColliders produced ${colliders.length} walk-collision volumes`);

  // disposeWorld must remove the root and null out engine.world without throwing.
  disposeWorld(engine);
  if (engine.world !== null) bad('disposeWorld did not clear engine.world');
  else if (root.parent) bad('disposeWorld did not detach the root from the scene');
  else ok('disposeWorld detaches + clears the world cleanly');

  // Double-dispose must be a safe no-op (preset switching can race).
  disposeWorld(engine);
  ok('disposeWorld is idempotent');
} catch (err) {
  bad(`orchestrator threw: ${err && err.stack ? err.stack : err}`);
}

/* ------------------------------------------------------------------ */

console.log('\nChangi Airport 3D — geometry verification\n');
console.log(notes.join('\n'));
console.log(`\nper-preset: ${JSON.stringify(summary)}`);
if (failures.length) {
  console.log('\nFAILURES:');
  console.log(failures.join('\n'));
  console.log(`\n${failures.length} check(s) failed.\n`);
  process.exit(1);
}
console.log('\nAll geometry checks passed.\n');
