/**
 * AirportLife.js — PHASE 07: pedestrians, vehicles, buses and aircraft.
 *
 * Every agent is an InstancedMesh driven by a shared polyline path sampler, so
 * hundreds of moving objects cost a handful of draw calls and zero per-object
 * scene-graph churn. Positions are advanced on the CPU but only the instance
 * matrices are uploaded (one buffer per group).
 *
 * Behaviour is confined to designated areas, as the brief requires:
 *   - cars / buses  follow the Layout.ROADS polylines only,
 *   - pedestrians   loop the Jewel ring road and the terminal kerbsides,
 *   - aircraft      occupy the apron stands, with a few taxiing on the
 *                   parallel taxiway inside the manoeuvring area.
 *
 * This does NOT simulate real operations or real flight data.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { APRONS, ROADS, TAXIWAYS, place, RUNWAY_ROT_Y } from '../world/Layout.js';
import { toWorldPoints } from '../world/GeoUtil.js';

/* ------------------------------------------------------------------ */
/* path sampling                                                       */
/* ------------------------------------------------------------------ */

function makePath(points, closed) {
  const segs = [];
  let total = 0;
  const n = points.length;
  const last = closed ? n : n - 1;
  for (let i = 0; i < last; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) continue;
    segs.push({ a, b, len, tx: dx / len, tz: dz / len });
    total += len;
  }
  return { segs, total, closed };
}

const _tmpPos = new THREE.Vector3();
const _tmpTan = new THREE.Vector3();

function samplePath(path, d, outPos, outTan) {
  let m = d % path.total;
  if (m < 0) m += path.total;
  if (!path.closed) {
    const span = path.total;
    const p = d % (span * 2);
    m = p > span ? span * 2 - p : p;
  }
  let acc = 0;
  for (let i = 0; i < path.segs.length; i++) {
    const s = path.segs[i];
    if (acc + s.len >= m) {
      const t = (m - acc) / s.len;
      outPos.set(s.a.x + (s.b.x - s.a.x) * t, 0, s.a.z + (s.b.z - s.a.z) * t);
      outTan.set(s.tx, 0, s.tz);
      return;
    }
    acc += s.len;
  }
  const s = path.segs[path.segs.length - 1];
  if (s) {
    outPos.set(s.b.x, 0, s.b.z);
    outTan.set(s.tx, 0, s.tz);
  }
}

function mergeParts(parts) {
  const geos = [];
  for (const p of parts) {
    const g = p.geo.clone();
    g.applyMatrix4(p.matrix);
    geos.push(g);
  }
  const merged = geos.length === 1 ? geos[0] : mergeGeometries(geos, false);
  merged.computeBoundingSphere();
  return merged;
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (r1, r2, h, s = 10) => new THREE.CylinderGeometry(r1, r2, h, s, 1, false);
const at = (x, y, z, rx = 0, ry = 0, rz = 0) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
    new THREE.Vector3(1, 1, 1)
  );

/* ------------------------------------------------------------------ */
/* agent geometry (low-poly but recognisable silhouettes)              */
/* ------------------------------------------------------------------ */

function carGeometry() {
  return mergeParts([
    { geo: box(4.4, 0.85, 1.9), matrix: at(0, 0.6, 0) },
    { geo: box(2.3, 0.72, 1.72), matrix: at(-0.15, 1.28, 0) },
    { geo: cyl(0.34, 0.34, 0.26, 10), matrix: at(1.35, 0.36, 0.95, Math.PI / 2, 0, 0) },
    { geo: cyl(0.34, 0.34, 0.26, 10), matrix: at(1.35, 0.36, -0.95, Math.PI / 2, 0, 0) },
    { geo: cyl(0.34, 0.34, 0.26, 10), matrix: at(-1.4, 0.36, 0.95, Math.PI / 2, 0, 0) },
    { geo: cyl(0.34, 0.34, 0.26, 10), matrix: at(-1.4, 0.36, -0.95, Math.PI / 2, 0, 0) },
  ]);
}

function busGeometry() {
  return mergeParts([
    { geo: box(11.0, 2.9, 2.55), matrix: at(0, 1.75, 0) },
    { geo: box(10.2, 1.0, 2.62), matrix: at(0, 2.35, 0) }, // glazing band (same mat, silhouette)
    { geo: cyl(0.5, 0.5, 0.32, 10), matrix: at(3.6, 0.55, 1.2, Math.PI / 2, 0, 0) },
    { geo: cyl(0.5, 0.5, 0.32, 10), matrix: at(3.6, 0.55, -1.2, Math.PI / 2, 0, 0) },
    { geo: cyl(0.5, 0.5, 0.32, 10), matrix: at(-3.6, 0.55, 1.2, Math.PI / 2, 0, 0) },
    { geo: cyl(0.5, 0.5, 0.32, 10), matrix: at(-3.6, 0.55, -1.2, Math.PI / 2, 0, 0) },
  ]);
}

function personGeometry() {
  return mergeParts([
    { geo: box(0.42, 0.78, 0.26), matrix: at(0, 1.16, 0) },   // torso
    { geo: box(0.46, 0.5, 0.3), matrix: at(0, 0.5, 0) },      // legs
    { geo: cyl(0.15, 0.15, 0.24, 8), matrix: at(0, 1.72, 0) }, // head
    { geo: box(0.16, 0.66, 0.16), matrix: at(0, 1.16, 0.24) }, // arms hint
  ]);
}

/** A recognisable twin-jet airliner silhouette (fuselage + wings + tail). */
function aircraftGeometry() {
  const R = Math.PI / 2;
  return mergeParts([
    { geo: cyl(3.0, 3.4, 44, 14), matrix: at(0, 4.2, 0, 0, 0, R) },      // fuselage along X
    { geo: cyl(0.4, 3.0, 6, 14), matrix: at(24, 4.2, 0, 0, 0, -R) },     // nose
    { geo: box(12, 1.3, 62), matrix: at(1, 3.4, 0) },                    // wing
    { geo: box(8.5, 0.9, 24), matrix: at(-18, 4.6, 0) },                 // tailplane
    { geo: box(9, 12, 0.9), matrix: at(-19, 9.6, 0) },                   // fin
    { geo: cyl(1.7, 1.7, 5.2, 12), matrix: at(6, 2.6, 15, 0, 0, R) },    // engine
    { geo: cyl(1.7, 1.7, 5.2, 12), matrix: at(6, 2.6, -15, 0, 0, R) },   // engine
  ]);
}

/* ------------------------------------------------------------------ */
/* system                                                             */
/* ------------------------------------------------------------------ */

export class AirportLife {
  constructor() {
    this.name = 'life';
    this.time = 0;
    this.agents = [];
  }

  init(engine) {
    this.engine = engine;
    const preset = engine.preset;
    const mats = engine.materials;

    this.group = new THREE.Group();
    this.group.name = 'airport-life';
    engine.scene.add(this.group);

    // Deterministic RNG, created before anything that draws from it.
    let s = 24680;
    this._rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };

    /* ---- driving / walking paths ---- */
    this.roadPaths = ROADS.map((r) => makePath(toWorldPoints(r.points), !!r.closed)).filter((p) => p.total > 1);

    // Pedestrian routes: the Jewel ring + the four terminal kerbsides.
    const pedRoads = ROADS.filter((r) => r.id === 'jewel-ring' || r.id.endsWith('-kerbside'));
    this.pedPaths = pedRoads.map((r) => makePath(toWorldPoints(r.points), !!r.closed)).filter((p) => p.total > 1);

    /* ---- cars ---- */
    this.cars = this._makeFleet({
      name: 'cars',
      geometry: carGeometry(),
      material: mats.get('carBody'),
      count: preset.vehicleCount,
      colors: [0xd8dde2, 0x2b3a4a, 0x8f2f2f, 0x27424f, 0x1c1f22, 0xd8c58a, 0x35507a],
      scale: 1,
      yOffset: 0,
      tint: true,
    });

    /* ---- buses ---- */
    const busCount = Math.max(1, Math.round(preset.vehicleCount / 4));
    this.buses = this._makeFleet({
      name: 'buses',
      geometry: busGeometry(),
      material: mats.get('liveryWhite'),
      count: busCount,
      colors: [0xf2f4f6, 0xe8e2d4, 0xdfe6ec],
      scale: 1,
      tint: true,
    });

    /* ---- pedestrians ---- */
    this.people = this._makeFleet({
      name: 'pedestrians',
      geometry: personGeometry(),
      material: mats.get('cloth'),
      count: preset.pedestrianCount,
      colors: [0x2b3a52, 0x6d3a3a, 0x37474f, 0x7a6a52, 0x40534a, 0x8a8f96],
      tint: true,
    });

    /* ---- aircraft ---- */
    this.aircraft = this._makeFleet({
      name: 'aircraft',
      geometry: aircraftGeometry(),
      material: mats.get('liveryWhite'),
      count: preset.aircraftCount,
      colors: [0xf5f7f9, 0xeef1f4, 0xe8edf1],
      tint: true,
    });
    this._placeAircraft();

    // Give each agent a deterministic lane offset + phase.
    this._seedRoutes();
  }

  _makeFleet({ name, geometry, material, count, colors, scale = 1, yOffset = 0, tint = false }) {
    const n = Math.max(1, count | 0);
    const mesh = new THREE.InstancedMesh(geometry, material, n);
    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      if (tint) {
        c.setHex(colors[i % colors.length]);
        mesh.setColorAt(i, c);
      }
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.group.add(mesh);
    return mesh;
  }

  _seedRoutes() {
    this.carAgents = this._agentsOnPaths(this.cars.count, this.roadPaths, 12, 26, 3.5);
    this.busAgents = this._agentsOnPaths(this.buses.count, this.roadPaths, 9, 16, 7);
    this.pedAgents = this._agentsOnPaths(this.people.count, this.pedPaths, 1.1, 1.9, 2.6);
  }

  _agentsOnPaths(count, paths, vmin, vmax, lane) {
    const out = [];
    if (!paths.length) return out;
    for (let i = 0; i < count; i++) {
      out.push({
        path: paths[i % paths.length],
        d: this._rand() * 1000,
        speed: vmin + this._rand() * (vmax - vmin),
        lane: (this._rand() * 2 - 1) * lane,
        yOffset: 0,
      });
    }
    return out;
  }

  /** Park aircraft on apron stands; taxi a couple along the parallel taxiway. */
  _placeAircraft() {
    const stands = [];
    for (const ap of APRONS) {
      const cols = Math.max(2, Math.round(ap.along / 120));
      const rows = Math.max(1, Math.round(ap.across / 150));
      for (let r = 0; r < rows; r++) {
        for (let i = 0; i < cols; i++) {
          const a = ap.a - ap.along / 2 + ((i + 0.5) / cols) * ap.along;
          const p = ap.p - ap.across / 2 + ((r + 0.5) / rows) * ap.across;
          stands.push(place(a, p, 0));
        }
      }
    }
    this._stands = stands;

    // The taxiway to move along (first parallel one).
    const tw = TAXIWAYS.find((t) => t.style === 'parallel');
    if (tw) {
      const a0 = tw.a - tw.length / 2;
      const a1 = tw.a + tw.length / 2;
      const pts = toWorldPoints([
        [a0, tw.p],
        [a0 + (a1 - a0) * 0.5, tw.p],
        [a1, tw.p],
      ]);
      this.taxiPath = makePath(pts, false);
    }

    const n = this.aircraft.count;
    this.aircraftAgents = [];
    for (let i = 0; i < n; i++) {
      const taxiing = i % 5 === 0 && this.taxiPath; // ~20% taxi
      if (taxiing) {
        this.aircraftAgents.push({
          taxi: true,
          path: this.taxiPath,
          d: this._rand() * this.taxiPath.total,
          speed: 7,
        });
      } else {
        const st = stands[i % Math.max(1, stands.length)] || place(0, 0, 0);
        this.aircraftAgents.push({ taxi: false, pos: st, yaw: RUNWAY_ROT_Y + (this._rand() < 0.5 ? 0 : Math.PI) });
      }
    }
    // Parked aircraft are static — write their matrices once.
    this._updateAircraft(0);
  }

  _composeMatrix(mesh, i, pos, yaw, yOffset) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(pos.x, yOffset, pos.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw),
      new THREE.Vector3(1, 1, 1)
    );
    mesh.setMatrixAt(i, m);
  }

  _updateGroundFleet(mesh, agents, dt) {
    for (let i = 0; i < agents.length; i++) {
      const ag = agents[i];
      ag.d += ag.speed * dt;
      samplePath(ag.path, ag.d, _tmpPos, _tmpTan);
      // Lane offset perpendicular to the tangent.
      const nx = -_tmpTan.z;
      const nz = _tmpTan.x;
      _tmpPos.x += nx * ag.lane;
      _tmpPos.z += nz * ag.lane;
      const yaw = Math.atan2(_tmpTan.x, _tmpTan.z);
      this._composeMatrix(mesh, i, _tmpPos, yaw, ag.yOffset || 0);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  _updateAircraft(dt) {
    const mesh = this.aircraft;
    for (let i = 0; i < this.aircraftAgents.length; i++) {
      const ag = this.aircraftAgents[i];
      if (ag.taxi) {
        ag.d += ag.speed * dt;
        samplePath(ag.path, ag.d, _tmpPos, _tmpTan);
        this._composeMatrix(mesh, i, _tmpPos, Math.atan2(_tmpTan.x, _tmpTan.z), 0);
      } else {
        this._composeMatrix(mesh, i, ag.pos, ag.yaw, 0);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  update(dt) {
    this.time += dt;
    if (!this.group) return;
    this._updateGroundFleet(this.cars, this.carAgents, dt);
    this._updateGroundFleet(this.buses, this.busAgents, dt);
    this._updateGroundFleet(this.people, this.pedAgents, dt);
    this._updateAircraft(dt);
  }

  dispose() {
    if (!this.group) return;
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
    });
    this.engine.scene.remove(this.group);
    this.group = null;
  }
}
