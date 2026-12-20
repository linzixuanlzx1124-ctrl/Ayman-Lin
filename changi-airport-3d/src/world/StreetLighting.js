/**
 * StreetLighting.js — lamp posts along the landside roads.
 *
 * APPROX / PROCEDURAL: lamps are spaced ~45 m along each road's world polyline
 * and offset to one side of the carriageway. A single lamp unit (pole + arm)
 * is merged into one geometry; the emissive head is a second InstancedMesh so
 * it can glow at night. Both share the same instance matrices.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { toWorldPoints } from './GeoUtil.js';
import { ROADS, APRONS, place } from './Layout.js';

const SPACING = 45; // metres between lamps
const SIDE_OFFSET_EXTRA = 2.0; // metres beyond the road edge

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 * @returns {THREE.Group}
 */
export function buildStreetLighting(materials, preset) {
  const group = new THREE.Group();
  group.name = 'lighting';

  const cap = Math.max(0, Math.floor(preset?.lampCount || 0));
  if (cap === 0) return group;

  /** @type {{x:number,z:number,rotY:number}[]} */
  const placements = [];
  const push = (x, z, rotY) => {
    if (placements.length >= cap) return false;
    placements.push({ x, z, rotY });
    return true;
  };

  /* ---------------- along every road ---------------- */

  for (const road of ROADS) {
    if (!road || !Array.isArray(road.points) || road.points.length < 2) continue;
    const wp = toWorldPoints(road.points);
    const n = wp.length;
    if (n < 2) continue;
    const closed = !!road.closed;
    const segCount = closed ? n : n - 1;
    const off = (road.width || 0) / 2 + SIDE_OFFSET_EXTRA;
    const motorway = road.style === 'motorway';

    for (let s = 0; s < segCount; s++) {
      const A = wp[s];
      const B = wp[(s + 1) % n];
      const dx = B.x - A.x;
      const dz = B.z - A.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.001) continue;
      const ux = dx / len;
      const uz = dz / len;
      // Left-hand normal of the travel direction = consistent side.
      const lx = -uz;
      const lz = ux;
      // Arm (local +X) then points from the lamp back towards the road.
      const rotY = Math.atan2(ux, uz);

      for (let travel = 0; travel < len; travel += SPACING) {
        const t = travel / len;
        const px = A.x + dx * t;
        const pz = A.z + dz * t;
        push(px + lx * off, pz + lz * off, rotY);
        if (motorway) push(px - lx * off, pz - lz * off, rotY + Math.PI); // mate on opposite side
        if (placements.length >= cap) break;
      }
      if (placements.length >= cap) break;
    }
    if (placements.length >= cap) break;
  }

  /* ---------------- a few at each apron entry edge ---------------- */

  if (placements.length < cap) {
    for (const ap of APRONS) {
      if (!ap) continue;
      const centre = place(ap.a, ap.p, 0);
      const edgeP = ap.p + (ap.across || 0) / 2 + 3;
      const halfAlong = (ap.along || 0) / 2;
      for (let i = 0; i < 3 && placements.length < cap; i++) {
        const aOff = (i - 1) * halfAlong * 0.5;
        const w = place(ap.a + aOff, edgeP, 0);
        const axw = centre.x - w.x;
        const azw = centre.z - w.z;
        const l = Math.hypot(axw, azw) || 1;
        // Point the arm at the apron centre.
        push(w.x, w.z, Math.atan2(-azw / l, axw / l));
      }
    }
  }

  if (placements.length === 0) return group;

  /* ---------------- geometry ---------------- */

  const pole = new THREE.CylinderGeometry(0.14, 0.18, 9, 6);
  pole.translate(0, 4.5, 0); // base on the ground
  const arm = new THREE.BoxGeometry(2.2, 0.18, 0.18);
  arm.translate(1.1, 8.8, 0);
  const poleArmGeo = mergeGeometries([pole, arm], false);

  const headGeo = new THREE.BoxGeometry(0.9, 0.24, 0.4);
  headGeo.translate(2.1, 8.7, 0);

  const unitMesh = new THREE.InstancedMesh(poleArmGeo, materials.get('lampPost'), placements.length);
  unitMesh.name = 'lamp-posts';
  const headMesh = new THREE.InstancedMesh(headGeo, materials.get('emissiveWarm'), placements.length);
  headMesh.name = 'lamp-heads';

  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const p = new THREE.Vector3();
  const s = new THREE.Vector3(1, 1, 1);
  const axisY = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < placements.length; i++) {
    const t = placements[i];
    q.setFromAxisAngle(axisY, t.rotY);
    p.set(t.x, 0, t.z);
    m.compose(p, q, s);
    unitMesh.setMatrixAt(i, m);
    headMesh.setMatrixAt(i, m);
  }
  unitMesh.instanceMatrix.needsUpdate = true;
  headMesh.instanceMatrix.needsUpdate = true;

  for (const mesh of [unitMesh, headMesh]) {
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
  }

  return group;
}
