/**
 * Signage.js — overhead gantry wayfinding signs.
 *
 * APPROX placement: each gantry sits at the first world point of a named road
 * (kerbside / ring / cargo), oriented so its beam spans across the carriageway
 * and the panel faces along the direction of travel. All gantry metalwork is
 * merged into one mesh; panels stay separate so each keeps its own sign
 * texture. Missing road ids are skipped silently.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { toWorldPoints } from './GeoUtil.js';
import { ROADS } from './Layout.js';

/** Panel aspect matches the sign canvas (512x128 = 4:1). */
const PANEL_H = 1.6;
const PANEL_W = PANEL_H * 4;

const GANTRY_DEFS = [
  { id: 't1-kerbside', text: 'Terminal 1', sub: 'Gates C / D' },
  { id: 't2-kerbside', text: 'Terminal 2', sub: 'Gates E / F' },
  { id: 't3-kerbside', text: 'Terminal 3', sub: 'Gates A / B' },
  { id: 't4-kerbside', text: 'Terminal 4', sub: 'Gates G' },
  { id: 'jewel-ring', text: 'JEWEL', sub: 'Rain Vortex' },
  { id: 'cargo-road', text: 'CARGO', sub: 'Airfreight' },
];

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 * @returns {THREE.Group}
 */
export function buildSignage(materials, preset) {
  const group = new THREE.Group();
  group.name = 'signage';

  const metalGeos = [];
  const yAxis = new THREE.Vector3(0, 1, 0);
  const ONE = new THREE.Vector3(1, 1, 1);
  const postH = 8;

  for (const def of GANTRY_DEFS) {
    const road = ROADS.find((r) => r && r.id === def.id);
    if (!road || !Array.isArray(road.points) || road.points.length < 2) continue; // skip silently

    const wp = toWorldPoints(road.points);
    if (wp.length < 2) continue;
    const dx = wp[1].x - wp[0].x;
    const dz = wp[1].z - wp[0].z;
    const len = Math.hypot(dx, dz);
    if (len < 0.001) continue;

    // Beam across the road, panel facing the direction of travel.
    const rotY = Math.atan2(dx / len, dz / len);
    const base = new THREE.Vector3(wp[0].x, 0, wp[0].z);
    const quat = new THREE.Quaternion().setFromAxisAngle(yAxis, rotY);
    const m = new THREE.Matrix4().compose(base, quat, ONE);

    const span = Math.max(PANEL_W + 4, (road.width || 20) + 6);

    // Two support posts.
    for (const sx of [-span / 2, span / 2]) {
      const g = new THREE.BoxGeometry(0.5, postH, 0.5);
      g.translate(sx, postH / 2, 0);
      g.applyMatrix4(m);
      metalGeos.push(g);
    }
    // Horizontal gantry beam.
    const beam = new THREE.BoxGeometry(span, 0.5, 0.5);
    beam.translate(0, postH, 0);
    beam.applyMatrix4(m);
    metalGeos.push(beam);

    // Sign panel, nudged forward so it clears the beam.
    const panelGeo = new THREE.PlaneGeometry(PANEL_W, PANEL_H);
    panelGeo.translate(0, postH - 1.1, 0.3);
    panelGeo.applyMatrix4(m);
    const panel = new THREE.Mesh(panelGeo, materials.sign(def.text, { sub: def.sub }));
    panel.name = `sign:${def.text}`;
    panel.castShadow = false;
    panel.receiveShadow = false;
    group.add(panel);
  }

  if (metalGeos.length > 0) {
    let merged = null;
    try {
      merged = metalGeos.length === 1 ? metalGeos[0] : mergeGeometries(metalGeos, false);
    } catch (err) {
      merged = null;
    }
    if (merged) {
      merged.computeBoundingSphere();
      const metal = new THREE.Mesh(merged, materials.get('metalStructure'));
      metal.name = 'gantry-metalwork';
      metal.castShadow = false;
      metal.receiveShadow = false;
      group.add(metal);
    }
  }

  return group;
}
