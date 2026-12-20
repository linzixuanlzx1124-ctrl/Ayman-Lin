/**
 * MeshBuilder.js — static architecture accumulator.
 *
 * A whole terminal is dozens of primitives. Creating 40 meshes per building
 * across four terminals plus Jewel would cost hundreds of draw calls before a
 * single pedestrian is added. Instead this builder:
 *
 *   1. bakes each primitive's transform straight into its vertex positions,
 *   2. assigns box-projected UVs derived from world position, so tiling is
 *      uniform on a 3 m column and a 300 m facade alike,
 *   3. merges everything into ONE BufferGeometry per material.
 *
 * Result: a terminal is typically 2-4 draw calls, and switching graphics
 * presets or streaming a zone is a cheap group add/remove.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { place, RUNWAY_ROT_Y } from './Layout.js';

/**
 * Project UVs from world position using the dominant face normal (box mapping).
 * This is what makes a texture tile identically on every wall of a building
 * without hand-authoring UVs.
 *
 * @param {THREE.BufferGeometry} geometry positions must already be in world space
 * @param {number} tile metres per texture tile
 */
export function applyBoxUV(geometry, tile = 8) {
  const pos = geometry.attributes.position;
  const nor = geometry.attributes.normal;
  if (!pos) return geometry;
  const count = pos.count;
  const uv = new Float32Array(count * 2);

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let nx = 0;
    let ny = 1;
    let nz = 0;
    if (nor) {
      nx = Math.abs(nor.getX(i));
      ny = Math.abs(nor.getY(i));
      nz = Math.abs(nor.getZ(i));
    }
    let u;
    let v;
    if (ny >= nx && ny >= nz) {
      u = x;
      v = z;
    } else if (nx >= nz) {
      u = z;
      v = y;
    } else {
      u = x;
      v = y;
    }
    uv[i * 2] = u / tile;
    uv[i * 2 + 1] = v / tile;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geometry;
}

export class MeshBuilder {
  /**
   * @param {import('../materials/Materials.js').MaterialLibrary} materials
   * @param {{tile?:number}} [opts]
   */
  constructor(materials, opts = {}) {
    this.materials = materials;
    this.tile = opts.tile ?? 8;
    /** @type {Map<string, {geos: THREE.BufferGeometry[], cast:boolean, receive:boolean}>} */
    this.buckets = new Map();
    this._disposables = [];
  }

  _bucket(key) {
    let b = this.buckets.get(key);
    if (!b) {
      b = { geos: [], cast: false, receive: false };
      this.buckets.set(key, b);
    }
    return b;
  }

  /**
   * Add an arbitrary geometry under a material key.
   * @param {THREE.BufferGeometry} geometry consumed (transformed in place)
   * @param {THREE.Matrix4} matrix world transform to bake
   */
  add(geometry, matrix, materialKey, opts = {}) {
    const { castShadow = true, receiveShadow = true, tile = this.tile } = opts;
    if (matrix) geometry.applyMatrix4(matrix);
    if (geometry.attributes.position && !geometry.attributes.normal) geometry.computeVertexNormals();
    applyBoxUV(geometry, tile);
    // Drop any extra attributes that would break the merge.
    for (const name of Object.keys(geometry.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geometry.deleteAttribute(name);
    }
    const b = this._bucket(materialKey);
    b.geos.push(geometry);
    b.cast = b.cast || castShadow;
    b.receive = b.receive || receiveShadow;
    return geometry;
  }

  /** Axis-aligned box in world space, centred on `center`. */
  addBox(center, size, materialKey, opts = {}) {
    const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(center.x, center.y, center.z),
      new THREE.Quaternion(),
      new THREE.Vector3(1, 1, 1)
    );
    return this.add(geo, m, materialKey, opts);
  }

  /**
   * Box positioned in the runway frame. Extends `along` parallel to the
   * runways and `across` perpendicular to them — the natural way to describe
   * anything at this airport.
   * @param {number} a along-runway metres
   * @param {number} p across-runway metres
   * @param {number} y base height
   */
  addBoxRF(a, p, y, along, height, across, materialKey, opts = {}) {
    const c = place(a, p, y + height / 2);
    const geo = new THREE.BoxGeometry(along, height, across);
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(c.x, c.y, c.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), RUNWAY_ROT_Y),
      new THREE.Vector3(1, 1, 1)
    );
    return this.add(geo, m, materialKey, opts);
  }

  /** Cylinder (columns, masts, tanks). `axis` is 'y' by default. */
  addCylinder(center, radiusTop, radiusBottom, height, materialKey, opts = {}) {
    const { segments = 12, rotationY = 0, rotationX = 0, rotationZ = 0, ...rest } = opts;
    const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, false);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotationX, rotationY, rotationZ));
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(center.x, center.y, center.z),
      q,
      new THREE.Vector3(1, 1, 1)
    );
    return this.add(geo, m, materialKey, rest);
  }

  /** Add a pre-transformed geometry (already in world space). */
  addRaw(geometry, materialKey, opts = {}) {
    return this.add(geometry, null, materialKey, opts);
  }

  /** Generate a geometry and register it for disposal if the builder is thrown away. */
  track(geometry) {
    this._disposables.push(geometry);
    return geometry;
  }

  /**
   * Merge every bucket into one mesh per material.
   * @param {THREE.Object3D} [parent]
   */
  build(parent) {
    const group = parent || new THREE.Group();
    for (const [key, bucket] of this.buckets) {
      if (bucket.geos.length === 0) continue;
      let merged;
      try {
        merged = bucket.geos.length === 1 ? bucket.geos[0] : mergeGeometries(bucket.geos, false);
      } catch (err) {
        console.error(`[meshbuilder] merge failed for material "${key}"`, err);
        merged = bucket.geos[0];
      }
      if (!merged) continue;
      // Free intermediates once merged.
      if (bucket.geos.length > 1) bucket.geos.forEach((g) => g.dispose());
      merged.computeBoundingSphere();
      merged.computeBoundingBox();

      const mesh = new THREE.Mesh(merged, this.materials.get(key));
      mesh.name = `merged:${key}`;
      mesh.castShadow = bucket.cast;
      mesh.receiveShadow = bucket.receive;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
    }
    this.buckets.clear();
    return group;
  }

  /** Number of buckets that would be produced (diagnostics). */
  bucketCount() {
    return this.buckets.size;
  }

  dispose() {
    for (const g of this._disposables) g.dispose();
    this._disposables.length = 0;
    for (const bucket of this.buckets.values()) bucket.geos.forEach((g) => g.dispose());
    this.buckets.clear();
  }
}

/**
 * A copy of `place()` that also takes a y offset, for readability at call sites.
 */
export function localPoint(a, p, y = 0) {
  return place(a, p, y);
}
