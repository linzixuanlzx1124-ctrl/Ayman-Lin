/**
 * Runways.js - runway surfaces and painted markings.
 *
 * Each runway (defined in Layout.js) gets an asphalt ribbon, white edge lines,
 * a dashed centreline, threshold "piano keys" and touchdown-zone bars. All the
 * geometry is accumulated in a single MeshBuilder so every material collapses
 * into one merged mesh.
 */

import * as THREE from 'three';
import { MeshBuilder } from './MeshBuilder.js';
import { place, RUNWAY_ROT_Y, RUNWAYS } from './Layout.js';
import { toWorldPoints, ribbonGeometry, offsetLineGeometry, dashGeometry, quadGeometry } from './GeoUtil.js';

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
export function buildRunways(materials, preset) {
  const group = new THREE.Group();
  group.name = 'runways';

  const mb = new MeshBuilder(materials, { tile: 8 });

  for (const rw of RUNWAYS) {
    const length = rw.length;
    const width = rw.width;
    if (!(length > 0) || !(width > 0)) continue; // guard degenerate layouts

    const a0 = rw.a - length / 2;
    const a1 = rw.a + length / 2;

    // Centreline polyline: ~10 steps across the full length.
    const steps = 10;
    const aplist = [];
    for (let i = 0; i <= steps; i++) {
      aplist.push([a0 + (i / steps) * length, rw.p]);
    }
    const pts = toWorldPoints(aplist);

    // Asphalt surface.
    addGeo(mb, ribbonGeometry(pts, width, { y: 0.03 }), 'asphaltRunway', {
      castShadow: false,
      receiveShadow: true,
    });

    // White edge lines, inset from each side.
    const edge = Math.max(0.6, width / 2 - 1.2);
    addGeo(mb, offsetLineGeometry(pts, 0.9, edge, { y: 0.06 }), 'markingPaint');
    addGeo(mb, offsetLineGeometry(pts, 0.9, -edge, { y: 0.06 }), 'markingPaint');

    // Dashed white centreline.
    addGeo(mb, dashGeometry(pts, 30, 20, 0.9, 0, { y: 0.06 }), 'markingPaint');

    // Threshold + touchdown markings at both ends (dir points inboard).
    addThresholdKeys(mb, a0, 1, width);
    addThresholdKeys(mb, a1, -1, width);
    addTouchdownBars(mb, a0, 1, width);
    addTouchdownBars(mb, a1, -1, width);
  }

  mb.build(group);
  return group;
}

/** Eight short parallel stripes ("piano keys") just inside a threshold. */
function addThresholdKeys(mb, aEnd, dir, width) {
  const keyCount = 8;
  const keyLength = 30;
  const margin = 3;
  const usable = Math.max(1, width - margin * 2);
  const pitch = usable / keyCount;
  const keyWidth = Math.min(1.8, pitch * 0.5);
  const aStripe = aEnd + dir * (2 + keyLength / 2);

  for (let i = 0; i < keyCount; i++) {
    const pStripe = -usable / 2 + (i + 0.5) * pitch;
    const c = place(aStripe, pStripe, 0);
    addGeo(mb, quadGeometry({ x: c.x, z: c.z }, keyLength, keyWidth, RUNWAY_ROT_Y, 0.06), 'markingPaint');
  }
}

/** Two pairs of bars a short distance inboard of a threshold. */
function addTouchdownBars(mb, aEnd, dir, width) {
  const distances = [150, 300];
  const barLength = 22;
  const barWidth = 3;
  const off = width / 4;

  for (const d of distances) {
    const aBar = aEnd + dir * d;
    for (const side of [-1, 1]) {
      const c = place(aBar, side * off, 0);
      addGeo(mb, quadGeometry({ x: c.x, z: c.z }, barLength, barWidth, RUNWAY_ROT_Y, 0.06), 'markingPaint');
    }
  }
}
