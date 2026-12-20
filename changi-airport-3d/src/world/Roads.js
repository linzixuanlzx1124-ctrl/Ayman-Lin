/**
 * Roads.js - the landside road network (deliverable 1).
 *
 * Every ROADS entry is a polyline in the runway frame, so it is emitted as a
 * flat asphalt ribbon with painted kerb-edge lines and, for the wider classes,
 * lane dashes. Everything is baked into one MeshBuilder so the whole network
 * becomes a couple of draw calls (asphalt + paint).
 *
 * APPROX: road centre-lines, widths and lane counts are reconstruction-grade.
 */

import * as THREE from 'three';
import { MeshBuilder } from './MeshBuilder.js';
import { ROADS } from './Layout.js';
import { toWorldPoints, ribbonGeometry, offsetLineGeometry, dashGeometry } from './GeoUtil.js';

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 * @returns {THREE.Group}
 */
export function buildRoads(materials, preset) {
  const group = new THREE.Group();
  group.name = 'roads';

  const mb = new MeshBuilder(materials, { tile: 8 });

  const paintOpts = { castShadow: false, receiveShadow: true };
  const surfaceOpts = { castShadow: false, receiveShadow: true };

  /** Skip degenerate (empty / single-point) geometries before they reach the merge. */
  const add = (geo, key, opts) => {
    if (geo && geo.attributes.position && geo.attributes.position.count > 0) {
      mb.addRaw(geo, key, opts);
    }
  };

  for (const road of ROADS) {
    if (!road || !Array.isArray(road.points) || road.points.length < 2) continue;

    const pts = toWorldPoints(road.points, 0);
    const closed = !!road.closed;
    const width = road.width || 0;
    if (pts.length < 2 || width <= 0) continue;

    // Asphalt surface.
    add(ribbonGeometry(pts, width, { closed, y: 0.05 }), 'asphaltRoad', surfaceOpts);

    // Painted edge lines, inset from the kerbs.
    const inset = Math.max(0, width / 2 - 0.8);
    if (inset > 0) {
      add(offsetLineGeometry(pts, 0.4, inset, { closed, y: 0.09 }), 'markingPaint', paintOpts);
      add(offsetLineGeometry(pts, 0.4, -inset, { closed, y: 0.09 }), 'markingPaint', paintOpts);
    }

    const motorwayLike = road.style === 'motorway' || (road.style === 'kerbside' && width > 20);
    if (motorwayLike) {
      // Two lane-dash lines either side of a solid centre line.
      const laneOffset = width / 6;
      add(dashGeometry(pts, 6, 9, 0.35, -laneOffset, { y: 0.09 }), 'markingPaint', paintOpts);
      add(dashGeometry(pts, 6, 9, 0.35, laneOffset, { y: 0.09 }), 'markingPaint', paintOpts);
      add(dashGeometry(pts, 4, 4, 0.35, 0, { y: 0.09 }), 'markingPaint', paintOpts);
    } else if (road.style === 'ramp' || road.style === 'service') {
      // Narrow access roads: a single occasional centre dash.
      add(dashGeometry(pts, 4, 8, 0.3, 0, { y: 0.09 }), 'markingPaint', paintOpts);
    }
  }

  mb.build(group);
  return group;
}
