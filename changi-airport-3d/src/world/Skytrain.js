/**
 * Skytrain.js - the elevated inter-terminal people mover (deliverable 4).
 *
 * The Changi Skytrain runs elevated between T1, T2 and T3 (and Jewel). It is
 * deliberately NOT extended to T4, which is bus-transfer only - SKYTRAIN in
 * Layout already excludes it, and this builder simply follows those legs.
 *
 * Each leg is a straight box guideway beam spanning two stations, supported by
 * concrete piers every ~45 m. Stations get a platform box, a glazing band and a
 * canopy roof.
 *
 * APPROX: guideway elevation, pier spacing and station dimensions.
 */

import * as THREE from 'three';
import { MeshBuilder } from './MeshBuilder.js';
import { SKYTRAIN, place } from './Layout.js';

/** Target horizontal spacing (metres) between guideway piers along a leg. */
const PIER_SPACING = 45;

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 * @returns {THREE.Group}
 */
export function buildSkytrain(materials, preset) {
  const group = new THREE.Group();
  group.name = 'skytrain';

  const mb = new MeshBuilder(materials, { tile: 8 });

  if (!SKYTRAIN || !Array.isArray(SKYTRAIN.stations) || !Array.isArray(SKYTRAIN.legs)) {
    mb.build(group);
    return group;
  }

  const beamY = SKYTRAIN.height;
  const beamBottom = SKYTRAIN.height - 1.0;

  // Station id -> ground world position.
  const stationPos = new Map();
  for (const s of SKYTRAIN.stations) {
    stationPos.set(s.id, place(s.a, s.p, 0));
  }

  /* ---------------- guideways ---------------- */

  for (const leg of SKYTRAIN.legs) {
    if (!leg) continue;
    const A = stationPos.get(leg[0]);
    const B = stationPos.get(leg[1]);
    if (!A || !B) continue;

    const dx = B.x - A.x;
    const dz = B.z - A.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.01) continue;

    // Straight beam: local +Z maps to the A->B direction via rotation.y.
    const mid = new THREE.Vector3((A.x + B.x) / 2, beamY, (A.z + B.z) / 2);
    const rotY = Math.atan2(dx, dz);
    const beamGeo = new THREE.BoxGeometry(SKYTRAIN.width, 2.0, length);
    const beamMatrix = new THREE.Matrix4().compose(
      mid,
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY),
      new THREE.Vector3(1, 1, 1)
    );
    mb.add(beamGeo, beamMatrix, 'metalWhite');

    // Piers from ground up to the beam underside. Interior supports only, so no
    // pier lands inside a station box.
    const spans = Math.max(1, Math.round(length / PIER_SPACING));
    for (let i = 1; i < spans; i++) {
      const t = i / spans;
      const px = A.x + dx * t;
      const pz = A.z + dz * t;
      mb.addCylinder(new THREE.Vector3(px, beamBottom / 2, pz), 1.2, 1.6, beamBottom, 'concrete');
    }
  }

  /* ---------------- stations ---------------- */

  for (const s of SKYTRAIN.stations) {
    // Platform volume.
    mb.addBoxRF(s.a, s.p, SKYTRAIN.height - 4, 64, 12, 24, 'metalWhite');
    // Glazing band.
    mb.addBoxRF(s.a, s.p, SKYTRAIN.height - 2, 62, 4, 22, 'glassCool');
    // Platform canopy roof.
    mb.addBoxRF(s.a, s.p, SKYTRAIN.height + 8, 68, 1.0, 28, 'metalDark');
  }

  mb.build(group);
  return group;
}
