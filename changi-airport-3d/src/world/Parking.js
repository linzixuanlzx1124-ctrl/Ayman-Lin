/**
 * Parking.js - car-park massing (deliverable 2).
 *
 * Each PARKING entry becomes a multi-storey car-park volume: a concrete box of
 * `levels` decks, with thin overhanging floor plates to read the storeys, a roof
 * parapet, and a vertical circulation core. Underground car parks (Jewel B2-B5)
 * show only a kerbed entrance because their massing is below ground.
 *
 * APPROX: positions and capacities are reconstruction-grade, not surveyed. The
 * model represents capacity only through the number of decks requested.
 */

import * as THREE from 'three';
import { MeshBuilder } from './MeshBuilder.js';
import { PARKING } from './Layout.js';

const FLOOR_HEIGHT = 3.2;

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 * @returns {THREE.Group}
 */
export function buildParking(materials, preset) {
  const group = new THREE.Group();
  group.name = 'parking';

  const mb = new MeshBuilder(materials, { tile: 8 });

  for (const cp of PARKING) {
    const { a, p, along = 0, across = 0, levels = 0 } = cp;

    // Jewel's car park is underground: only the entrance kerb is visible.
    if (cp.underground) {
      mb.addBoxRF(a, p, 0, 40, 1.0, 12, 'concreteDark');
      continue;
    }

    if (along <= 0 || across <= 0 || levels <= 0) continue;

    const totalHeight = levels * FLOOR_HEIGHT;

    // Main parking mass.
    mb.addBoxRF(a, p, 0, along, totalHeight, across, 'concrete');

    // Overhanging floor plates suggest each storey band.
    for (let i = 0; i < levels; i++) {
      const y = i * FLOOR_HEIGHT + FLOOR_HEIGHT;
      mb.addBoxRF(a, p, y, along + 2, 0.5, across + 2, 'concreteDark');
    }

    // Roof parapet.
    mb.addBoxRF(a, p, totalHeight, along + 1, 1.0, across + 1, 'concreteDark');

    // Vertical circulation core at the along-far end.
    mb.addBoxRF(a + along / 2 - 12, p, 0, 14, totalHeight + 1.5, 14, 'concreteDark');
  }

  mb.build(group);
  return group;
}
