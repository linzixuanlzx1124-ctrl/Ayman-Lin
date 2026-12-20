/**
 * Jewel.js — Jewel Changi Airport.
 *
 * Exterior: a domed glass funnel on a glazed retail base, with a steel lattice
 * of rings and radial ribs, and an open oculus at the crown. Interior: tiered
 * retail terraces around a central void (the Forest Valley), crossing bridges,
 * a Canopy Park deck, the basin rim of the Rain Vortex, and instanced tropical
 * planting. Landside link bridges connect it to T1/T2/T3.
 *
 * The Rain Vortex water itself is built and animated by systems/RainVortex.js;
 * this module only provides the building, basin and oculus it hangs inside.
 *
 * Dimensions: dome ~200 m across and ~45 m tall is the widely published figure;
 * terraces/planting are APPROX for a real-time reconstruction.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshBuilder } from './MeshBuilder.js';
import { place, RUNWAY_ROT_Y, JEWEL } from './Layout.js';
import { makeRng } from './GeoUtil.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
const X_AXIS = new THREE.Vector3(1, 0, 0);

/** Radius of the dome at normalised height t in [0,1]. */
function domeRadius(t) {
  const k = Math.max(0, Math.min(1, t));
  return JEWEL.radiusOuter + (JEWEL.radiusInner - JEWEL.radiusOuter) * Math.pow(k, 0.62);
}

export function buildJewel(materials, preset) {
  const group = new THREE.Group();
  group.name = 'jewel';
  const mb = new MeshBuilder(materials);
  const centre = place(JEWEL.a, JEWEL.p, 0);
  const baseY = 12; // height at which the glass dome springs from the base
  const quatY = new THREE.Quaternion().setFromAxisAngle(Y_AXIS, RUNWAY_ROT_Y);

  const at = (x, y, z, q) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q || new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));

  /* ---------------- base (level 1 retail frontage) ---------------- */

  const plinth = new THREE.CylinderGeometry(JEWEL.radiusOuter + 2, JEWEL.radiusOuter + 2, 1.4, 72, 1, false);
  mb.add(plinth, at(centre.x, 0.7, centre.z), 'concrete', { castShadow: false, receiveShadow: true });

  const baseGlass = new THREE.CylinderGeometry(JEWEL.radiusOuter, JEWEL.radiusOuter, baseY, 72, 1, true);
  mb.add(baseGlass, at(centre.x, baseY / 2, centre.z), 'glassJewel', { castShadow: false, receiveShadow: false });

  /* ---------------- glass dome (lathe funnel) ---------------- */

  const domePts = [];
  const steps = 20;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    domePts.push(new THREE.Vector2(domeRadius(t), baseY + (JEWEL.height - baseY) * t));
  }
  const dome = new THREE.LatheGeometry(domePts, 72);
  mb.add(dome, at(centre.x, 0, centre.z), 'glassJewel', { castShadow: false, receiveShadow: false });

  /* ---------------- steel lattice: rings + radial ribs ---------------- */

  for (const y of [14, 19.5, 26, 32.5, 38.5, 43]) {
    const t = (y - baseY) / (JEWEL.height - baseY);
    const ring = new THREE.TorusGeometry(Math.max(JEWEL.radiusInner, domeRadius(t)), 0.26, 6, 72);
    mb.add(ring, at(centre.x, y, centre.z, new THREE.Quaternion().setFromAxisAngle(X_AXIS, Math.PI / 2)), 'metalStructure', {
      castShadow: false,
      receiveShadow: false,
    });
  }

  const ribs = 30;
  for (let i = 0; i < ribs; i++) {
    const ang = (i / ribs) * Math.PI * 2;
    let prev = null;
    for (let s = 0; s <= 8; s++) {
      const t = s / 8;
      const r = domeRadius(t);
      const y = baseY + (JEWEL.height - baseY) * t;
      const pt = new THREE.Vector3(centre.x + Math.cos(ang) * r, y, centre.z + Math.sin(ang) * r);
      if (prev) {
        const mid = prev.clone().add(pt).multiplyScalar(0.5);
        const len = prev.distanceTo(pt);
        const q = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, pt.clone().sub(prev).normalize());
        mb.add(new THREE.BoxGeometry(0.26, len, 0.26), at(mid.x, mid.y, mid.z, q), 'metalStructure', {
          castShadow: false,
          receiveShadow: false,
        });
      }
      prev = pt;
    }
  }

  // Oculus ring at the crown (reads as the lit rim of the Rain Vortex opening).
  const oculus = new THREE.TorusGeometry(JEWEL.radiusInner, 1.5, 8, 72);
  mb.add(oculus, at(centre.x, JEWEL.height, centre.z, new THREE.Quaternion().setFromAxisAngle(X_AXIS, Math.PI / 2)), 'emissiveWarm', {
    castShadow: false,
    receiveShadow: false,
  });

  /* ---------------- interior terraces + balustrades ---------------- */

  const levels = Math.min(6, JEWEL.levels);
  const levelStep = 5.6;
  for (let lvl = 1; lvl <= levels; lvl++) {
    const y = 2 + lvl * levelStep;
    const rIn = JEWEL.radiusInner + 8 + (lvl - 1) * 4.5;
    const rOut = JEWEL.radiusOuter - 3;
    if (rIn >= rOut) continue;
    const ring = new THREE.RingGeometry(rIn, rOut, 64, 1);
    mb.add(ring, at(centre.x, y, centre.z, new THREE.Quaternion().setFromAxisAngle(X_AXIS, -Math.PI / 2)), 'floorPolished', {
      castShadow: false,
      receiveShadow: false,
    });
    const rail = new THREE.TorusGeometry(rIn, 0.11, 5, 64);
    mb.add(rail, at(centre.x, y + 1.05, centre.z, new THREE.Quaternion().setFromAxisAngle(X_AXIS, Math.PI / 2)), 'metalWhite', {
      castShadow: false,
      receiveShadow: false,
    });
  }

  /* ---------------- Canopy Park deck ---------------- */

  const deck = new THREE.RingGeometry(JEWEL.radiusInner + 6, JEWEL.radiusOuter - 10, 64, 1);
  mb.add(deck, at(centre.x, JEWEL.height - 3, centre.z, new THREE.Quaternion().setFromAxisAngle(X_AXIS, -Math.PI / 2)), 'floorPolished', {
    castShadow: false,
    receiveShadow: false,
  });

  /* ---------------- crossing bridges ---------------- */

  for (const by of [16, 27.5]) {
    mb.addBoxRF(JEWEL.a, JEWEL.p, by, JEWEL.poolRadius * 2 + 22, 0.9, 6, 'metalWhite', { castShadow: true, receiveShadow: false });
    mb.addBoxRF(JEWEL.a, JEWEL.p, by + 1.0, JEWEL.poolRadius * 2 + 22, 0.12, 6, 'glassCool', { castShadow: false, receiveShadow: false });
  }

  /* ---------------- Rain Vortex basin rim (water is added by the system) ---------------- */

  const rim = new THREE.TorusGeometry(JEWEL.poolRadius, 1.6, 8, 84);
  mb.add(rim, at(centre.x, 0.9, centre.z, new THREE.Quaternion().setFromAxisAngle(X_AXIS, Math.PI / 2)), 'concreteDark', {
    castShadow: false,
    receiveShadow: true,
  });
  const basin = new THREE.CircleGeometry(JEWEL.poolRadius + 1.6, 72);
  mb.add(basin, at(centre.x, 0.25, centre.z, new THREE.Quaternion().setFromAxisAngle(X_AXIS, -Math.PI / 2)), 'stonePale', {
    castShadow: false,
    receiveShadow: false,
  });

  /* ---------------- plaza ring at ground level ---------------- */

  const plaza = new THREE.RingGeometry(JEWEL.poolRadius + 2, JEWEL.radiusOuter - 6, 72, 1);
  mb.add(plaza, at(centre.x, 0.35, centre.z, new THREE.Quaternion().setFromAxisAngle(X_AXIS, -Math.PI / 2)), 'floorPolished', {
    castShadow: false,
    receiveShadow: true,
  });

  /* ---------------- landside link bridges to terminals ---------------- */

  for (const key of Object.keys(JEWEL.links || {})) {
    const link = JEWEL.links[key];
    const from = place(link.from.a, link.from.p, 8);
    const to = place(link.to.a, link.to.p, 8);
    const mid = from.clone().add(to).multiplyScalar(0.5);
    const len = from.distanceTo(to);
    if (!(len > 0.1)) continue;
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), to.clone().sub(from).normalize());
    const beam = new THREE.BoxGeometry(link.width, 3.2, len);
    mb.add(beam, at(mid.x, mid.y, mid.z, q), 'metalWhite', { castShadow: true, receiveShadow: false });
    const glazing = new THREE.BoxGeometry(link.width * 0.95, 2.2, len * 0.98);
    mb.add(glazing, at(mid.x, mid.y + 0.2, mid.z, q), 'glassCool', { castShadow: false, receiveShadow: false });
  }

  mb.build(group);

  /* ---------------- Forest Valley planting (instanced) ---------------- */

  const rng = makeRng(70707);
  const canopyGeo = mergeGeometries(
    [
      new THREE.PlaneGeometry(6, 6).rotateY(Math.PI / 4),
      new THREE.PlaneGeometry(6, 6).rotateY(-Math.PI / 4),
    ],
    false
  );
  const plantCount = preset.name === 'LOW' ? 90 : preset.name === 'MEDIUM' ? 200 : 380;
  const plants = new THREE.InstancedMesh(canopyGeo, materials.get('foliage'), plantCount);
  plants.name = 'jewel-planting';
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const col = new THREE.Color();
  let n = 0;
  let guard = 0;
  while (n < plantCount && guard < plantCount * 8) {
    guard++;
    const lvl = 1 + Math.floor(rng() * levels);
    const y = 2 + lvl * levelStep + 3.2;
    const rIn = JEWEL.radiusInner + 8 + (lvl - 1) * 4.5;
    const rOut = JEWEL.radiusOuter - 4;
    if (rOut - rIn < 2) continue;
    const ang = rng() * Math.PI * 2;
    const r = rIn + rng() * (rOut - rIn);
    pos.set(centre.x + Math.cos(ang) * r, y, centre.z + Math.sin(ang) * r);
    q.setFromAxisAngle(Y_AXIS, rng() * Math.PI * 2);
    scl.setScalar(0.8 + rng() * 1.1);
    m.compose(pos, q, scl);
    plants.setMatrixAt(n, m);
    col.setHSL(0.28 + rng() * 0.06, 0.5 + rng() * 0.2, 0.28 + rng() * 0.16);
    plants.setColorAt(n, col);
    n++;
  }
  plants.count = n;
  plants.instanceMatrix.needsUpdate = true;
  if (plants.instanceColor) plants.instanceColor.needsUpdate = true;
  plants.castShadow = false;
  plants.receiveShadow = false;
  group.add(plants);

  return group;
}
