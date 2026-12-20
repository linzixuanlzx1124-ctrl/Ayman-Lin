/**
 * Terminals.js — the four passenger terminals (T1-T4).
 *
 * The brief requires four *genuinely distinct* silhouettes, so each terminal
 * gets its own roof profile (see `roofProfile`). Textures are procedurally
 * generated and tiling is box-projected, so a whole terminal merges down to a
 * handful of draw calls via MeshBuilder.
 *
 * Footprints and pier counts are APPROX (see the header block in Layout.js);
 * the roof *character* of each terminal is based on the public architectural
 * record described in Layout.js:
 *   T1 shell (pale pitched shells) | T2 barrel (single deep vault)
 *   T3 sawtooth (serrated butterfly) | T4 curvedPetal (curved louvre screen)
 */

import * as THREE from 'three';
import { MeshBuilder } from './MeshBuilder.js';
import { place, RUNWAY_ROT_Y, TERMINALS } from './Layout.js';
import { extrudeProfile } from './GeoUtil.js';

/**
 * Roof cross-section (as [lateralOffset, height] pairs) for a terminal, swept
 * along the building length by `extrudeProfile`.
 */
function roofProfile(term) {
  const w = term.across / 2 + 3;
  const n = 22;
  const pts = [];

  if (term.roof === 'sawtooth') {
    // T3: repeated butterfly teeth -> serrated roofline.
    const teeth = 6;
    const rise = term.roofPitch * 2.4;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const local = (t * teeth) % 1;
      const v = local < 0.42 ? (local / 0.42) * rise : (1 - (local - 0.42) / 0.58) * rise;
      pts.push([-w + t * 2 * w, v]);
    }
  } else if (term.roof === 'barrel') {
    // T2: one deep continuous vault.
    const rise = term.across * 0.3;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([-w + t * 2 * w, rise * Math.sin(Math.PI * t)]);
    }
  } else if (term.roof === 'curvedPetal') {
    // T4: asymmetric swept curve (the louvred "petal").
    const rise = term.roofPitch * 1.6 + term.across * 0.12 + 2;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([-w + t * 2 * w, rise * Math.pow(Math.sin(Math.PI * (0.1 + t * 0.8)), 0.7)]);
    }
  } else {
    // T1: low shallow shells.
    const rise = term.roofPitch * 1.7 + 2;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      pts.push([-w + t * 2 * w, rise * Math.sin(Math.PI * t)]);
    }
  }
  return pts;
}

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 */
export function buildTerminals(materials, preset) {
  const group = new THREE.Group();
  group.name = 'terminals';
  const mb = new MeshBuilder(materials);

  for (const t of TERMINALS) {
    const halfA = t.along / 2;
    const halfP = t.across / 2;
    const glassKey = t.id === 'T2' ? 'glassCool' : 'glassWarm';

    // Ground-floor plinth.
    mb.addBoxRF(t.a, t.p, 0, t.along, 3.2, t.across, 'concreteDark', { castShadow: true, receiveShadow: true });

    // Glazed hall volume (its walls are the curtain wall).
    mb.addBoxRF(t.a, t.p, 3.2, t.along * 0.995, t.height - 3.2, t.across * 0.995, glassKey, {
      castShadow: false,
      receiveShadow: false,
    });

    // Vertical mullion fins on both long facades — gives the wall real relief
    // instead of reading as a flat sheet of glass.
    const fins = Math.max(8, Math.round(t.along / 9));
    for (let i = 0; i <= fins; i++) {
      const a = t.a - halfA + (t.along * i) / fins;
      mb.addBoxRF(a, t.p + (halfP + 0.15), 0, 0.45, t.height, 0.6, 'metalStructure', { castShadow: false, receiveShadow: false });
      mb.addBoxRF(a, t.p - (halfP + 0.15), 0, 0.45, t.height, 0.6, 'metalStructure', { castShadow: false, receiveShadow: false });
    }

    // Roof shell, swept along the building and sitting on the glass volume.
    const roofGeo = extrudeProfile(roofProfile(t), t.along + 7, { segments: 3 });
    const rc = place(t.a, t.p, t.height);
    const roofMatrix = new THREE.Matrix4().compose(
      new THREE.Vector3(rc.x, rc.y, rc.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), RUNWAY_ROT_Y),
      new THREE.Vector3(1, 1, 1)
    );
    mb.add(roofGeo, roofMatrix, `roof${t.id}`, { castShadow: true, receiveShadow: false });

    // Concourse piers ("fingers") extending across the apron to the stands.
    for (const pier of t.piers) {
      const pierP = t.p + t.pierDir * (halfP + pier.length / 2);
      mb.addBoxRF(t.a + pier.a, pierP, 0, pier.width, 11, pier.length, 'concrete', { castShadow: true, receiveShadow: true });
      mb.addBoxRF(t.a + pier.a, pierP, 11, pier.width * 0.94, 3.4, pier.length * 0.96, 'glassCool', { castShadow: false, receiveShadow: false });
      mb.addBoxRF(t.a + pier.a, pierP, 14.4, pier.width + 1.4, 0.9, pier.length + 1.4, 'metalWhite', { castShadow: true, receiveShadow: false });
    }
  }

  mb.build(group);
  return group;
}
