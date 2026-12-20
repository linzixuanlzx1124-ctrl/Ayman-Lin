/**
 * Terrain.js — the landform the airport sits on.
 *
 * Changi occupies the eastern tip of Singapore, so the ground is modelled as a
 * rounded island with a concrete quay wall on the seaward edges and open water
 * beyond. The island is rotated into the runway frame so its long axis matches
 * the airfield.
 */

import * as THREE from 'three';
import { TERRAIN, place, RUNWAY_ROT_Y } from './Layout.js';
import { roundedRectShape, makeRng } from './GeoUtil.js';

/**
 * @param {import('../materials/Materials.js').MaterialLibrary} materials
 * @param {object} preset
 */
export function buildTerrain(materials, preset) {
  const group = new THREE.Group();
  group.name = 'terrain';

  const centre = place(TERRAIN.centre.a, TERRAIN.centre.p);

  /* ---------------- island surface ---------------- */

  const shape = roundedRectShape(TERRAIN.islandAlong, TERRAIN.islandAcross, 900, 12);
  const surface = new THREE.ShapeGeometry(shape, 24);
  surface.rotateX(-Math.PI / 2);

  // Tile-friendly UVs: ShapeGeometry UVs are in shape units, so scale them to
  // metres/12 which lines the grass up with the rest of the world.
  const uv = surface.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) / 12, uv.getY(i) / 12);
  }
  uv.needsUpdate = true;

  const island = new THREE.Mesh(surface, materials.get('grass'));
  island.name = 'island';
  island.position.set(centre.x, 0, centre.z);
  island.rotation.y = RUNWAY_ROT_Y;
  island.receiveShadow = preset.shadowsEnabled;
  island.matrixAutoUpdate = false;
  island.updateMatrix();
  group.add(island);

  /* ---------------- paved airfield core ---------------- */

  // The immediate terminal core (roads, kerbs, forecourts) is concrete, not
  // turf. A single slab keeps it to one draw call.
  const coreShape = roundedRectShape(3400, 1900, 320, 8);
  const core = new THREE.ShapeGeometry(coreShape, 16);
  core.rotateX(-Math.PI / 2);
  const coreUv = core.attributes.uv;
  for (let i = 0; i < coreUv.count; i++) {
    coreUv.setXY(i, coreUv.getX(i) / 24, coreUv.getY(i) / 24);
  }
  coreUv.needsUpdate = true;
  const coreMesh = new THREE.Mesh(core, materials.get('apron'));
  coreMesh.name = 'terminal-core-paving';
  coreMesh.position.set(centre.x, 0.02, centre.z);
  coreMesh.rotation.y = RUNWAY_ROT_Y;
  coreMesh.receiveShadow = false;
  coreMesh.matrixAutoUpdate = false;
  coreMesh.updateMatrix();
  group.add(coreMesh);

  /* ---------------- quay wall ---------------- */

  group.add(buildQuayWall(materials, centre));

  /* ---------------- surrounding sea ---------------- */

  const seaGeo = new THREE.PlaneGeometry(TERRAIN.seaExtent, TERRAIN.seaExtent, 1, 1);
  seaGeo.rotateX(-Math.PI / 2);
  const seaMat = materials.get('sea');
  const sea = new THREE.Mesh(seaGeo, seaMat);
  sea.name = 'sea';
  sea.position.set(centre.x, TERRAIN.seaLevel, centre.z);
  sea.matrixAutoUpdate = false;
  sea.updateMatrix();
  group.add(sea);

  /* ---------------- distant city silhouette ---------------- */

  group.add(buildDistantShore(materials, centre, preset));

  return group;
}

/**
 * Vertical ribbon following the island outline, from apron level down below
 * the waterline. Reads as Changi's concrete seawall.
 */
function buildQuayWall(materials, centre) {
  const shape = roundedRectShape(TERRAIN.islandAlong, TERRAIN.islandAcross, 900, 12);
  const pts = shape.getPoints(48); // Vector2 in shape space

  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  const topY = 0.02;
  const bottomY = TERRAIN.seaLevel - 1.5;

  // Shape (x, y) maps to world (x, -y) after the -90 deg X rotation.
  const world = pts.map((p) => ({ x: centre.x + p.x, z: centre.z - p.y }));

  for (let i = 0; i < world.length; i++) {
    const p = world[i];
    const n = world[(i + 1) % world.length];
    positions.push(p.x, topY, p.z, p.x, bottomY, p.z);
    positions.push(n.x, topY, n.z, n.x, bottomY, n.z);
    // Outward-ish normal: approximated per segment, corrected for shading only.
    const dx = n.x - p.x;
    const dz = n.z - p.z;
    const l = Math.hypot(dx, dz) || 1;
    const nx = dz / l;
    const nz = -dx / l;
    for (let k = 0; k < 4; k++) normals.push(nx, 0.15, nz);
    const u = i * 8;
    uvs.push(u, 1, u, 0, u + 8, 1, u + 8, 0);
    const base = i * 4;
    indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  const mesh = new THREE.Mesh(geo, materials.get('concreteDark'));
  mesh.name = 'quay-wall';
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

/**
 * A low-detail skyline band far to the west, plus a couple of ships on the
 * water, so the horizon does not read as an empty plane.
 */
function buildDistantShore(materials, centre, preset) {
  const group = new THREE.Group();
  group.name = 'distant-shore';
  const rng = makeRng(20240119);
  const count = preset.name === 'LOW' ? 30 : preset.name === 'MEDIUM' ? 60 : 90;

  const geo = new THREE.BoxGeometry(1, 1, 1);
  const mesh = new THREE.InstancedMesh(geo, materials.get('concreteDark'), count);
  mesh.name = 'distant-skyline';
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3();
  const color = new THREE.Color();

  for (let i = 0; i < count; i++) {
    // Place them well beyond the island, on the horizon-ish ring to the west.
    const angle = Math.PI * 0.55 + rng() * Math.PI * 0.9;
    const radius = 6500 + rng() * 3500;
    pos.set(centre.x + Math.cos(angle) * radius, 0, centre.z + Math.sin(angle) * radius);
    const h = 40 + rng() * 190;
    scl.set(30 + rng() * 60, h, 30 + rng() * 60);
    pos.y = h / 2;
    m.compose(pos, q, scl);
    mesh.setMatrixAt(i, m);
    const tint = 0.6 + rng() * 0.35;
    color.setRGB(tint * 0.7, tint * 0.76, tint * 0.82);
    mesh.setColorAt(i, color);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = true;
  group.add(mesh);

  return group;
}
