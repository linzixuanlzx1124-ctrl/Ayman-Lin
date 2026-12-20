/**
 * Towers.js - air traffic control towers (deliverable 3).
 *
 * Changi has two control towers. Both are modelled as a base drum, a tapered
 * shaft, a wide glazed cab ring near the top and a slim mast. Two are built:
 *
 * VERIFIED: the original T1-T3 tower is 80 m, and the newer east tower is
 * 110 m. These heights are treated as fact and baked into the geometry.
 *
 * APPROX: the drum/shaft/cab proportions are an artistic reconstruction sized
 * to read correctly against the 80 m and 110 m verified shaft heights.
 */

import * as THREE from 'three';
import { MeshBuilder } from './MeshBuilder.js';
import { TOWERS, place } from './Layout.js';

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 * @returns {THREE.Group}
 */
export function buildTowers(materials, preset) {
  const group = new THREE.Group();
  group.name = 'towers';

  const mb = new MeshBuilder(materials, { tile: 8 });

  for (const tower of TOWERS) {
    const { a, p, height } = tower;
    if (!height || height <= 0) continue;

    // Base drum.
    mb.addCylinder(place(a, p, 2), 7, 9, 4, 'concrete');

    // Tapered shaft. addCylinder's height is the FULL height and its centre is
    // the point passed, so pass place(a, p, height / 2) to span 0..height.
    mb.addCylinder(place(a, p, height * 0.5), 2.6, 4.2, height, 'concrete');

    // Control cab: a wider ring near the top plus a glazing band.
    mb.addCylinder(place(a, p, height - 2.5), 8.5, 7.0, 5.0, 'metalStructure');
    mb.addCylinder(place(a, p, height - 2.5), 8.7, 7.2, 3.6, 'glassCool');

    // Mast.
    mb.addCylinder(place(a, p, height + 7), 0.35, 0.5, 9, 'metalDark');
  }

  mb.build(group);
  return group;
}
