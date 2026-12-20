/**
 * Aprons.js - aircraft hardstanding surfaces and stand markings.
 *
 * Each apron (defined in Layout.js) is a ground quad. Its `along` extent is
 * divided into `stands` equal bays, each getting a lead-in line and a stand
 * boundary line. APPROX: stand geometry is a plausible simplification, not a
 * surveyed layout. Everything goes through a single MeshBuilder.
 */

import * as THREE from 'three';
import { MeshBuilder } from './MeshBuilder.js';
import { place, RUNWAY_ROT_Y, APRONS } from './Layout.js';
import { quadGeometry } from './GeoUtil.js';

/** Add a geometry only when it carries vertices; empty helpers are discarded. */
function addGeo(mb, geo, key, opts) {
  if (geo && geo.attributes && geo.attributes.position && geo.attributes.position.count >= 3) {
    mb.addRaw(geo, key, opts);
  } else if (geo && typeof geo.dispose === 'function') {
    geo.dispose();
  }
}

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 */
export function buildAprons(materials, preset) {
  const group = new THREE.Group();
  group.name = 'aprons';

  const mb = new MeshBuilder(materials, { tile: 8 });

  for (const ap of APRONS) {
    const along = ap.along;
    const across = ap.across;
    if (!(along > 0) || !(across > 0)) continue; // guard degenerate layouts

    // Slab surface (centre in runway frame).
    const centre = place(ap.a, ap.p, 0);
    addGeo(mb, quadGeometry({ x: centre.x, z: centre.z }, along, across, RUNWAY_ROT_Y, 0.02), 'apron', {
      castShadow: false,
      receiveShadow: true,
    });

    // Stand markings: APPROX equal bays along the apron.
    const stands = Math.max(1, Math.floor(ap.stands) || 1);
    const bay = along / stands;
    const leadLength = Math.min(across, 45);
    const boundaryLength = Math.max(2, bay - 4);

    for (let s = 0; s < stands; s++) {
      const ac = ap.a - along / 2 + (s + 0.5) * bay;
      const c = place(ac, ap.p, 0);

      // Lead-in line: thin quad running across the apron into the stand.
      addGeo(mb, quadGeometry({ x: c.x, z: c.z }, 0.6, leadLength, RUNWAY_ROT_Y, 0.05), 'markingYellow');

      // Stand boundary line: runs along the apron edge.
      addGeo(mb, quadGeometry({ x: c.x, z: c.z }, boundaryLength, 0.5, RUNWAY_ROT_Y, 0.05), 'markingYellow');
    }
  }

  mb.build(group);
  return group;
}
