/**
 * World.js — PHASE 01 orchestrator.
 *
 * Each zone is an independent builder module that takes the shared material
 * library + the active preset and returns a THREE.Group. This file only wires
 * them together (in a deliberate back-to-front order), registers the resulting
 * root in the scene, and derives the walk-collision volumes from Layout.
 *
 * Failure isolation: a builder that throws is reported and skipped, so one bad
 * zone can never leave the player staring at a black screen.
 */

import * as THREE from 'three';
import { buildTerrain } from './Terrain.js';
import { buildRunways } from './Runways.js';
import { buildTaxiways } from './Taxiways.js';
import { buildAprons } from './Aprons.js';
import { buildRoads } from './Roads.js';
import { buildParking } from './Parking.js';
import { buildTerminals } from './Terminals.js';
import { buildTowers } from './Towers.js';
import { buildSkytrain } from './Skytrain.js';
import { buildJewel } from './Jewel.js';
import { buildVegetation } from './Vegetation.js';
import { buildStreetLighting } from './StreetLighting.js';
import { buildSignage } from './Signage.js';
import { PARKING, TOWERS } from './Layout.js';

/**
 * Build order matters only for readability — the renderer sorts transparent
 * surfaces itself. Groups are added largest-first so the debug hierarchy reads
 * from the ground up.
 */
const ZONE_BUILDERS = [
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

/**
 * Instantiate the entire airport.
 * @param {import('../core/Engine.js').Engine} engine
 * @returns {THREE.Group} the world root (also attached to the scene)
 */
export function buildWorld(engine) {
  const root = new THREE.Group();
  root.name = 'world';

  const materials = engine.materials;
  const preset = engine.preset;
  const report = { built: [], failed: [], meshes: 0 };

  for (const [label, fn] of ZONE_BUILDERS) {
    try {
      const group = fn(materials, preset);
      if (group) {
        group.name = group.name || label;
        root.add(group);
        report.built.push(label);
        report.meshes += countMeshes(group);
      }
    } catch (err) {
      console.error(`[world] zone "${label}" failed to build`, err);
      report.failed.push(label);
    }
  }

  engine.scene.add(root);
  engine.world = { root, report, colliders: buildColliders() };
  return root;
}

/**
 * Remove + dispose the currently built world (used when the graphics preset
 * changes, because zone content — tree counts, particle budgets — is baked per
 * preset). Geometries are unique per zone so they are safe to dispose; the
 * materials belong to the shared MaterialLibrary and are left alone.
 */
export function disposeWorld(engine) {
  const world = engine.world;
  if (!world || !world.root) return;
  const root = world.root;
  engine.scene.remove(root);
  root.traverse((obj) => {
    if (obj.isMesh && obj.geometry) obj.geometry.dispose();
  });
  engine.world = null;
}

function countMeshes(group) {
  let n = 0;
  group.traverse((o) => {
    if (o.isMesh) n++;
  });
  return n;
}

/**
 * Walk-collision volumes, expressed in the *runway frame* so the test is a
 * cheap axis-aligned rectangle check: the player's world XZ is converted with
 * `unplace()` and compared against `a`/`p` extents.
 *
 * APPROX / DELIBERATE: building envelopes (terminals, Jewel) are intentionally
 * NOT solid. Their glass curtain walls are treated as open so the player can
 * walk into the public concourses and the Jewel atrium — the brief requires
 * enterable interiors, and modelling door-sized openings per façade is beyond
 * the fidelity of the reference data supplied. Solid masses that are never
 * enterable (multi-storey car parks, the control-tower shafts) DO block.
 *
 * @returns {Array<{a:number,p:number,halfAlong:number,halfAcross:number,y0:number,y1:number,label:string}>}
 */
export function buildColliders() {
  const out = [];

  for (const cp of PARKING) {
    if (cp.underground) continue; // only a kerb at grade — nothing to walk into
    out.push({
      a: cp.a,
      p: cp.p,
      halfAlong: cp.along / 2,
      halfAcross: cp.across / 2,
      y0: 0,
      y1: cp.levels * 3.2,
      label: cp.name,
    });
  }

  for (const t of TOWERS) {
    out.push({
      a: t.a,
      p: t.p,
      halfAlong: 9,
      halfAcross: 9,
      y0: 0,
      y1: t.height,
      label: t.id,
    });
  }

  return out;
}
