/**
 * Taxiways.js - taxiway surfaces and yellow markings.
 *
 * Each taxiway (defined in Layout.js) runs either ALONG the runway direction
 * (varying `a` at fixed `p`) or ACROSS it when `rot === 90` (varying `p` at
 * fixed `a`). Surfaces are one ribbon each; centreline dashes and edge lines
 * are yellow. Everything goes through a single MeshBuilder.
 */

import * as THREE from 'three';
import { MeshBuilder } from './MeshBuilder.js';
import { TAXIWAYS } from './Layout.js';
import { toWorldPoints, ribbonGeometry, offsetLineGeometry, dashGeometry } from './GeoUtil.js';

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
export function buildTaxiways(materials, preset) {
  const group = new THREE.Group();
  group.name = 'taxiways';

  const mb = new MeshBuilder(materials, { tile: 8 });

  for (const tw of TAXIWAYS) {
    const length = tw.length;
    const width = tw.width;
    if (!(length > 0) || !(width > 0)) continue; // guard degenerate layouts

    const half = length / 2;
    const steps = 8;
    const aplist = [];

    if (tw.rot === 90) {
      // Runs ACROSS the runway direction: vary p, fixed a.
      for (let i = 0; i <= steps; i++) {
        aplist.push([tw.a, tw.p - half + (i / steps) * length]);
      }
    } else {
      // Runs ALONG the runway direction: vary a, fixed p.
      for (let i = 0; i <= steps; i++) {
        aplist.push([tw.a - half + (i / steps) * length, tw.p]);
      }
    }

    const pts = toWorldPoints(aplist);

    // Asphalt surface.
    addGeo(mb, ribbonGeometry(pts, width, { y: 0.025 }), 'taxiway', {
      castShadow: false,
      receiveShadow: true,
    });

    // Yellow dashed centreline.
    addGeo(mb, dashGeometry(pts, 18, 12, 0.5, 0, { y: 0.05 }), 'markingYellow');

    // Yellow edge lines either side.
    const edge = Math.max(0.35, width / 2 - 1.0);
    addGeo(mb, offsetLineGeometry(pts, 0.35, edge, { y: 0.05 }), 'markingYellow');
    addGeo(mb, offsetLineGeometry(pts, 0.35, -edge, { y: 0.05 }), 'markingYellow');
  }

  mb.build(group);
  return group;
}
