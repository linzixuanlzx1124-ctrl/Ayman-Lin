/**
 * Vegetation.js — trees and palms scattered over the island.
 *
 * Planting is PROCEDURAL / APPROX: every position is sampled from a seeded
 * PRNG, so the layout is deterministic but is not a survey of the real
 * landscaping. Trees are only planted where they would not be in the way of
 * a runway, taxiway, apron or the terminal core, and each species is a single
 * merged geometry drawn with InstancedMesh, so 1900 trees still cost a handful
 * of draw calls.
 *
 * Note: the trunk and the canopy need different materials, so each species is
 * two InstancedMeshes (trunk + canopy) that share one set of instance matrices.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { place, unplace, RUNWAYS, TAXIWAYS, APRONS, JEWEL, TERRAIN } from './Layout.js';
import { makeRng } from './GeoUtil.js';

const DEG = Math.PI / 180;

/** Terminal core paving (approx) - keep the forecourts clear of planting. */
const CORE = { halfAlong: 1800, halfAcross: 1100 };

/** True if a runway-frame point sits in a runway band (APPROX: across only). */
function insideRunwayBand(a, p) {
  for (const rw of RUNWAYS) {
    if (Math.abs(p - rw.p) < (rw.width || 60) / 2 + 40) return true;
  }
  return false;
}

/** True if a point sits in a taxiway band (handles cross-links via `rot`). */
function insideTaxiwayBand(a, p) {
  for (const tw of TAXIWAYS) {
    const halfW = (tw.width || 36) / 2 + 30;
    const halfL = (tw.length || 0) / 2;
    if (tw.rot === 90) {
      if (Math.abs(a - tw.a) < halfW && Math.abs(p - tw.p) < halfL) return true;
    } else if (Math.abs(p - tw.p) < halfW && Math.abs(a - tw.a) < halfL) {
      return true;
    }
  }
  return false;
}

/** True if a point sits inside an apron rectangle, inflated ~20 m. */
function insideApron(a, p) {
  for (const ap of APRONS) {
    if (
      Math.abs(a - ap.a) < (ap.along || 0) / 2 + 20 &&
      Math.abs(p - ap.p) < (ap.across || 0) / 2 + 20
    ) {
      return true;
    }
  }
  return false;
}

/** True if a runway-frame point is blocked by any exclusion rule. */
function isBlocked(a, p) {
  if (insideRunwayBand(a, p)) return true;
  if (insideTaxiwayBand(a, p)) return true;
  if (insideApron(a, p)) return true;
  if (Math.hypot(a - JEWEL.a, p - JEWEL.p) < (JEWEL.radiusOuter || 0) + 8) return true;
  if (Math.abs(a) < CORE.halfAlong && Math.abs(p) < CORE.halfAcross) return true;
  return false;
}

/**
 * Sample a valid, unblocked world point.
 * `weighted` biases |p| towards 0 (used for palms, which hug the core).
 * Returns null if no valid point is found within 12 attempts.
 */
function findPoint(rng, halfA, halfP, weighted) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const a = TERRAIN.centre.a + (rng() * 2 - 1) * halfA;
    let p;
    if (weighted) {
      const u = rng() * rng(); // squared -> biased small
      const sign = rng() < 0.5 ? -1 : 1;
      p = sign * u * halfP;
    } else {
      p = TERRAIN.centre.p + (rng() * 2 - 1) * halfP;
    }
    const w = place(a, p, 0);
    const rf = unplace(w.x, w.z);
    if (!isBlocked(rf.a, rf.p)) return { x: w.x, z: w.z };
  }
  return null;
}

/** Write instance matrices (and optional tint) from a placement list. */
function fillInstanced(mesh, placements, tint) {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3();
  const axisY = new THREE.Vector3(0, 1, 0);
  const color = new THREE.Color();
  for (let i = 0; i < placements.length; i++) {
    const t = placements[i];
    q.setFromAxisAngle(axisY, t.rotY);
    p.set(t.x, 0, t.z);
    s.set(t.scale, t.scale, t.scale);
    m.compose(p, q, s);
    mesh.setMatrixAt(i, m);
    if (tint && t.color) {
      color.setRGB(t.color.r, t.color.g, t.color.b);
      mesh.setColorAt(i, color);
    }
  }
  mesh.count = placements.length;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

/** A random green tint for the leafy parts. */
function greenTint(rng) {
  const c = new THREE.Color();
  c.setHSL(0.24 + rng() * 0.09, 0.35 + rng() * 0.25, 0.22 + rng() * 0.16);
  return { r: c.r, g: c.g, b: c.b };
}

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 * @returns {THREE.Group}
 */
export function buildVegetation(materials, preset) {
  const group = new THREE.Group();
  group.name = 'vegetation';

  const treeCount = Math.max(0, Math.floor(preset?.treeCount || 0));
  if (treeCount === 0) return group;

  const rng = makeRng(90210); // deterministic planting
  const halfAlong = TERRAIN.islandAlong * 0.45;
  const halfAcross = TERRAIN.islandAcross * 0.45;

  /* ---------------- broadleaf trees ---------------- */

  // Trunk: tapered cylinder with its base on the ground.
  const trunkGeo = new THREE.CylinderGeometry(0.28, 0.5, 4.2, 6);
  trunkGeo.translate(0, 2.1, 0);

  // Canopy: two vertical quads crossed 90 deg, centred around y ~ 5.5.
  const quadA = new THREE.PlaneGeometry(8, 8);
  const quadB = new THREE.PlaneGeometry(8, 8).rotateY(Math.PI / 2);
  const canopyGeo = mergeGeometries([quadA, quadB], false);
  canopyGeo.translate(0, 5.5, 0);

  const trees = [];
  for (let i = 0; i < treeCount; i++) {
    const pt = findPoint(rng, halfAlong, halfAcross, false);
    if (!pt) continue;
    trees.push({ x: pt.x, z: pt.z, rotY: rng() * Math.PI * 2, scale: 0.7 + rng() * 0.9, color: greenTint(rng) });
  }

  if (trees.length > 0) {
    const trunkMesh = new THREE.InstancedMesh(trunkGeo, materials.get('bark'), trees.length);
    trunkMesh.name = 'tree-trunks';
    const canopyMesh = new THREE.InstancedMesh(canopyGeo, materials.get('foliage'), trees.length);
    canopyMesh.name = 'tree-canopies';
    fillInstanced(trunkMesh, trees, false);
    fillInstanced(canopyMesh, trees, true);
    for (const mesh of [trunkMesh, canopyMesh]) {
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      group.add(mesh);
    }
  }

  /* ---------------- palms (nearer the core / low |p|) ---------------- */

  const palmCount = Math.round(treeCount * 0.28);
  if (palmCount > 0) {
    const palmTrunkGeo = new THREE.CylinderGeometry(0.22, 0.4, 7, 6);
    palmTrunkGeo.translate(0, 3.5, 0);

    // Six fronds around the crown, each tilted ~35 deg below horizontal.
    const fronds = [];
    for (let i = 0; i < 6; i++) {
      const f = new THREE.PlaneGeometry(1.6, 5.4);
      f.translate(0, -2.7, 0); // pivot at the frond's tip
      f.rotateX(-(Math.PI / 2 - 35 * DEG));
      f.rotateY((i * Math.PI) / 3);
      f.translate(0, 7, 0);
      fronds.push(f);
    }
    const frondGeo = mergeGeometries(fronds, false);

    const palms = [];
    for (let i = 0; i < palmCount; i++) {
      const pt = findPoint(rng, halfAlong, halfAcross, true);
      if (!pt) continue;
      palms.push({ x: pt.x, z: pt.z, rotY: rng() * Math.PI * 2, scale: 0.8 + rng() * 0.7, color: greenTint(rng) });
    }

    if (palms.length > 0) {
      const palmTrunkMesh = new THREE.InstancedMesh(palmTrunkGeo, materials.get('bark'), palms.length);
      palmTrunkMesh.name = 'palm-trunks';
      const palmFrondMesh = new THREE.InstancedMesh(frondGeo, materials.get('palmFrond'), palms.length);
      palmFrondMesh.name = 'palm-fronds';
      fillInstanced(palmTrunkMesh, palms, false);
      fillInstanced(palmFrondMesh, palms, true);
      for (const mesh of [palmTrunkMesh, palmFrondMesh]) {
        mesh.castShadow = false;
        mesh.receiveShadow = false;
        group.add(mesh);
      }
    }
  }

  return group;
}
