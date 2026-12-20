/**
 * GeoUtil.js — low-level geometry builders for flat infrastructure.
 *
 * Roads, runways, taxiways and apron markings are all "ribbons": a width
 * extruded along a polyline on the ground plane. Rather than instantiating
 * hundreds of little meshes (which would cost hundreds of draw calls), every
 * helper here emits raw vertex arrays that can be merged into a single
 * BufferGeometry per material.
 *
 * All inputs are polylines of world-space {x, z} points; `y` is supplied
 * separately so the same routine serves roads (y = 0.05) and painted markings
 * (y = 0.09, polygon-offset).
 */

import * as THREE from 'three';
import { place } from './Layout.js';

/** Convert a list of runway-frame [a, p] pairs into world {x, z} points. */
export function toWorldPoints(aplist, y = 0) {
  return aplist.map(([a, p]) => {
    const v = place(a, p, y);
    return { x: v.x, z: v.z };
  });
}

/** Signed area of a polygon (positive when counter-clockwise in XZ). */
export function polygonArea(points) {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    s += a.x * b.z - b.x * a.z;
  }
  return s / 2;
}

/**
 * Build a flat ribbon following a polyline.
 *
 * UV convention (shared by every paving material in the project):
 *   u = distance along the path in metres x uvScale
 *   v = distance across the width in metres x uvScale
 * With the default uvScale of 1/8 this yields square 8 m texture tiles on the
 * ground regardless of how wide the ribbon is, so a 60 m runway and a 3 m kerb
 * show the same texture density.
 *
 * @param {{x:number,z:number}[]} points
 * @param {number} width metres
 * @param {{closed?:boolean, y?:number, uvScale?:number}} [opts]
 * @returns {THREE.BufferGeometry}
 */
export function ribbonGeometry(points, width, opts = {}) {
  const { closed = false, y = 0, uvScale = 1 / 8 } = opts;
  const half = width / 2;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  const count = points.length;
  if (count < 2) return new THREE.BufferGeometry();

  // Precompute per-point lateral direction (average of adjacent segments so
  // corners mitre rather than pinch).
  const laterals = [];
  const distances = [0];
  for (let i = 0; i < count; i++) {
    const prev = points[(i - 1 + count) % count];
    const next = points[(i + 1) % count];
    const cur = points[i];
    const usePrev = closed || i > 0;
    const useNext = closed || i < count - 1;

    let dx = 0;
    let dz = 0;
    if (usePrev) {
      const ax = cur.x - prev.x;
      const az = cur.z - prev.z;
      const l = Math.hypot(ax, az) || 1;
      dx += ax / l;
      dz += az / l;
    }
    if (useNext) {
      const bx = next.x - cur.x;
      const bz = next.z - cur.z;
      const l = Math.hypot(bx, bz) || 1;
      dx += bx / l;
      dz += bz / l;
    }
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl;
    dz /= dl;
    // Left-hand normal of the travel direction.
    laterals.push({ x: -dz, z: dx });

    if (i > 0) {
      const px = cur.x - points[i - 1].x;
      const pz = cur.z - points[i - 1].z;
      distances.push(distances[i - 1] + Math.hypot(px, pz));
    }
  }

  const segments = closed ? count : count - 1;
  for (let i = 0; i < count; i++) {
    const p = points[i];
    const l = laterals[i];
    const v = (distances[i] || 0) * uvScale;
    const w = width * uvScale;
    positions.push(p.x + l.x * half, y, p.z + l.z * half);
    positions.push(p.x - l.x * half, y, p.z - l.z * half);
    normals.push(0, 1, 0, 0, 1, 0);
    uvs.push(v, 0, v, w);
  }
  for (let s = 0; s < segments; s++) {
    const a = s * 2;
    const b = s * 2 + 1;
    const c = ((s + 1) % count) * 2;
    const d = ((s + 1) % count) * 2 + 1;
    indices.push(a, c, b, b, c, d);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/**
 * A narrow ribbon offset laterally from the path — used for painted edge
 * lines and lane markings.
 */
export function offsetLineGeometry(points, lineWidth, lateralOffset, opts = {}) {
  const { closed = false, y = 0, uvScale = 0.2 } = opts;
  const shifted = [];
  const count = points.length;
  for (let i = 0; i < count; i++) {
    const prev = points[(i - 1 + count) % count];
    const next = points[(i + 1) % count];
    const cur = points[i];
    let dx = 0;
    let dz = 0;
    if (closed || i > 0) {
      const ax = cur.x - prev.x;
      const az = cur.z - prev.z;
      const l = Math.hypot(ax, az) || 1;
      dx += ax / l;
      dz += az / l;
    }
    if (closed || i < count - 1) {
      const bx = next.x - cur.x;
      const bz = next.z - cur.z;
      const l = Math.hypot(bx, bz) || 1;
      dx += bx / l;
      dz += bz / l;
    }
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl;
    dz /= dl;
    shifted.push({ x: cur.x + -dz * lateralOffset, z: cur.z + dx * lateralOffset });
  }
  return ribbonGeometry(shifted, lineWidth, { ...opts, y, uvScale });
}

/**
 * Dashed centre line: emits one quad per dash, all in a single geometry.
 */
export function dashGeometry(points, dashLength, gapLength, lineWidth, lateralOffset = 0, opts = {}) {
  const { y = 0, uvScale = 0.2 } = opts;
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];
  let quad = 0;

  // Walk the polyline, emitting dashes centred on the offset centreline.
  let travel = 0;
  const total = [];
  for (let i = 0; i < points.length - 1; i++) {
    total.push(Math.hypot(points[i + 1].x - points[i].x, points[i + 1].z - points[i].z));
  }
  const grand = total.reduce((a, b) => a + b, 0);
  if (grand < 1) return new THREE.BufferGeometry();

  const period = dashLength + gapLength;
  for (let d = 0; d + dashLength < grand; d += period) {
    const s0 = d;
    const s1 = d + dashLength;
    const a = pointAt(points, total, s0);
    const b = pointAt(points, total, s1);
    const dir = { x: b.x - a.x, z: b.z - a.z };
    const len = Math.hypot(dir.x, dir.z);
    if (len < 0.01) continue;
    dir.x /= len;
    dir.z /= len;
    const nrm = { x: -dir.z, z: dir.x };
    const ox = nrm.x * lateralOffset;
    const oz = nrm.z * lateralOffset;
    const hw = lineWidth / 2;

    const p0 = { x: a.x + ox + nrm.x * hw, z: a.z + oz + nrm.z * hw };
    const p1 = { x: a.x + ox - nrm.x * hw, z: a.z + oz - nrm.z * hw };
    const p2 = { x: b.x + ox + nrm.x * hw, z: b.z + oz + nrm.z * hw };
    const p3 = { x: b.x + ox - nrm.x * hw, z: b.z + oz - nrm.z * hw };

    positions.push(p0.x, y, p0.z, p1.x, y, p1.z, p2.x, y, p2.z, p3.x, y, p3.z);
    for (let k = 0; k < 4; k++) normals.push(0, 1, 0);
    uvs.push(0, 0, 0, 1, 1, 0, 1, 1);
    const base = quad * 4;
    indices.push(base, base + 2, base + 1, base + 1, base + 2, base + 3);
    quad++;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeBoundingSphere();
  return geo;
}

/** Position at arclength `s` along a polyline. */
function pointAt(points, segLengths, s) {
  let acc = 0;
  for (let i = 0; i < segLengths.length; i++) {
    if (acc + segLengths[i] >= s) {
      const t = (s - acc) / (segLengths[i] || 1);
      return {
        x: points[i].x + (points[i + 1].x - points[i].x) * t,
        z: points[i].z + (points[i + 1].z - points[i].z) * t,
      };
    }
    acc += segLengths[i];
  }
  const last = points[points.length - 1];
  return { x: last.x, z: last.z };
}

/** A single flat quad on the ground. */
export function quadGeometry(center, sizeAlong, sizeAcross, rotation, y = 0) {
  const hx = sizeAlong / 2;
  const hz = sizeAcross / 2;
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  const corner = (dx, dz) => ({ x: center.x + dx * c - dz * s, z: center.z + dx * s + dz * c });
  const p0 = corner(-hx, -hz);
  const p1 = corner(hx, -hz);
  const p2 = corner(hx, hz);
  const p3 = corner(-hx, hz);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute([p0.x, y, p0.z, p1.x, y, p1.z, p2.x, y, p2.z, p3.x, y, p3.z], 3)
  );
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geometry.setIndex([0, 2, 1, 1, 2, 3]);
  geometry.computeBoundingSphere();
  return geometry;
}

/** Rounded-rectangle Shape, used for the island and for courtyards. */
export function roundedRectShape(width, height, radius, cornerSegments = 8) {
  const w = width / 2;
  const h = height / 2;
  const r = Math.min(radius, Math.min(w, h));
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h);
  shape.absarc(w - r, -h + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(w, h - r);
  shape.absarc(w - r, h - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-w + r, h);
  shape.absarc(-w + r, h - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-w, -h + r);
  shape.absarc(-w + r, -h + r, r, Math.PI, Math.PI * 1.5, false);
  return shape;
}

/** Convenience: a flat, horizontally-oriented mesh from any XZ-face geometry. */
export function groundMesh(geometry, material, y = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = y;
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  return mesh;
}

/**
 * Sweep a 2D profile along the local X axis to form a shell (roof, dome,
 * funnel). Used for the terminal roof vaults and the Jewel glass dome.
 *
 * The profile is a list of [u, v] pairs: u = lateral offset (local Z),
 * v = height (local Y). The result spans x = -length/2 .. +length/2.
 * The geometry is authored in the RUNWAY FRAME (x = along, z = across), so a
 * caller places it with `compose(place(a, p, 0), quat(RUNWAY_ROT_Y), 1)`.
 *
 * @param {Array<[number, number]>} profile
 * @param {number} length
 * @param {{segments?:number}} [opts]
 * @returns {THREE.BufferGeometry}
 */
export function extrudeProfile(profile, length, opts = {}) {
  const segments = Math.max(1, opts.segments || 1);
  const n = profile.length;
  if (n < 2 || !(length > 0)) return new THREE.BufferGeometry();

  const positions = [];
  const uvs = [];
  const indices = [];
  const half = length / 2;

  // Arc length along the profile, for a sensible V coordinate.
  const arcs = [0];
  let arc = 0;
  for (let i = 1; i < n; i++) {
    arc += Math.hypot(profile[i][0] - profile[i - 1][0], profile[i][1] - profile[i - 1][1]);
    arcs.push(arc);
  }

  for (let s = 0; s <= segments; s++) {
    const x = -half + (length * s) / segments;
    for (let i = 0; i < n; i++) {
      positions.push(x, profile[i][1], profile[i][0]);
      uvs.push(x / 8, arcs[i] / 8);
    }
  }

  for (let s = 0; s < segments; s++) {
    for (let i = 0; i < n - 1; i++) {
      const a = s * n + i;
      const b = s * n + i + 1;
      const c = (s + 1) * n + i;
      const d = (s + 1) * n + i + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

/** Simple deterministic PRNG so world generation is reproducible. */
export function makeRng(seed = 1337) {
  let s = seed >>> 0;
  return function rng() {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
