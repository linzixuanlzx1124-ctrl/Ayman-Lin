/**
 * boat.js — 帆船建模 + 浮力物理
 *
 * 物理要点：
 *  · 四点浮力（艏/艉/左舷/右舷）在 -MAX_DRAFT 处采样水面高度
 *  · 每个采样点用「船体点速度 − 水粒子轨道速度」做各向异性阻尼 → 被浪推着走
 *  · 升力点低于重心 + 帆力作用点高于重心 → 自然产生横摇 / 纵摇力矩
 *  · 角阻尼 + 自扶正；四元数积分后限制总倾角
 */

import * as THREE from 'three';

export const MAX_DRAFT = 0.6;

const MASS = 1250;
const GRAV = 9.8;
const RHO_AIR = 1.225;
const SAIL_AREA = 11.0;

const L = 9.0;   // 船长
const B = 3.3;   // 船宽
const D = 1.12;  // 型深

const Y_TOP = D - MAX_DRAFT;  // 甲板高度（+0.52）
const Y_BOT = -MAX_DRAFT;     // 龙骨（-0.6）

const INERTIA = 2800;         // 标量转动惯量（游戏用）
const MAX_TILT = 1.15;        // 总倾角上限（rad）

const WORLD_UP = new THREE.Vector3(0, 1, 0);

/* ------------------------------------------------------------------ *
 *  船体几何：沿船长放样，按高度着色（防污红 / 蓝色水线条纹 / 白色舷侧）
 * ------------------------------------------------------------------ */
function hullStationBeam(z) {
  const zb = z / (L / 2);
  const taper = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(zb), 1.9)), 0.55);
  return (B / 2) * taper;
}

function hullColor(y, out) {
  const t = (y - Y_BOT) / (Y_TOP - Y_BOT);
  if (t < 0.42) out.setRGB(0.50, 0.09, 0.08);        // 防污漆红
  else if (t < 0.50) out.setRGB(0.05, 0.15, 0.42);   // 蓝色水线条纹
  else out.setRGB(0.90, 0.91, 0.90);                 // 白色舷侧
  return out;
}

function createHullGeometry() {
  const NS = 22;   // 沿船长的站位
  const NK = 8;    // 半个横剖面的点数
  const ringN = 2 * NK + 1;
  const verts = (NS + 1) * ringN;
  const pos = new Float32Array(verts * 3);
  const col = new Float32Array(verts * 3);
  const idx = [];
  const c = new THREE.Color();

  let v = 0;
  for (let i = 0; i <= NS; i++) {
    const z = -L / 2 + (i / NS) * L;
    const bS = hullStationBeam(z);
    for (let j = 0; j < ringN; j++) {
      const side = j <= NK ? -1 : 1;
      const s = j <= NK ? j : 2 * NK - j;
      const t = s / NK;                       // 0 甲板 → 1 龙骨
      const x = side * bS * Math.sqrt(Math.max(0, 1 - t));
      const y = Y_TOP - (Y_TOP - Y_BOT) * t;
      const k = (i * ringN + j) * 3;
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;
      hullColor(y, c);
      col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
    }
  }
  for (let i = 0; i < NS; i++) {
    for (let j = 0; j < ringN - 1; j++) {
      const a = i * ringN + j;
      const b = a + 1;
      const cc = (i + 1) * ringN + j;
      const d = cc + 1;
      idx.push(a, cc, b, b, cc, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function createDeckGeometry() {
  const NS = 20, NC = 7;
  const pos = new Float32Array((NS + 1) * NC * 3);
  const col = new Float32Array((NS + 1) * NC * 3);
  const idx = [];
  const c = new THREE.Color();
  for (let i = 0; i <= NS; i++) {
    const z = -L / 2 + (i / NS) * L;
    const bS = hullStationBeam(z);
    for (let j = 0; j < NC; j++) {
      const u = j / (NC - 1);
      const x = (u - 0.5) * 2 * bS * 0.94;
      const camber = 0.05 * (1 - Math.pow((u - 0.5) * 2, 2));
      const y = Y_TOP + camber;
      const k = (i * NC + j) * 3;
      pos[k] = x; pos[k + 1] = y; pos[k + 2] = z;
      const shade = 0.85 + 0.15 * ((i * 7 + j * 13) % 3) / 2;
      c.setRGB(0.42 * shade, 0.28 * shade, 0.16 * shade);
      col[k] = c.r; col[k + 1] = c.g; col[k + 2] = c.b;
    }
  }
  for (let i = 0; i < NS; i++) {
    for (let j = 0; j < NC - 1; j++) {
      const a = i * NC + j, b = a + 1, cc = a + NC, d = cc + 1;
      idx.push(a, b, cc, b, d, cc);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function createSail() {
  const geo = new THREE.PlaneGeometry(3.0, 4.4, 10, 12);
  geo.rotateY(Math.PI / 2);  // 帆面法线 → 沿 X（横风方向）
  const pos = geo.attributes.position;
  const base = new Float32Array(pos.array.length);
  base.set(pos.array);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xf3f1e6, roughness: 0.7, metalness: 0.0, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0.0, Y_TOP + 2.55, -0.35);
  mesh.name = 'sail';
  return { mesh, geo, base };
}

function createFlag() {
  const geo = new THREE.PlaneGeometry(1.0, 0.55, 8, 5);
  const pos = geo.attributes.position;
  const base = new Float32Array(pos.array.length);
  base.set(pos.array);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xd63b2e, roughness: 0.8, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0.0, Y_TOP + 5.55, 0.35);
  return { mesh, geo, base };
}

export function createBoat() {
  const group = new THREE.Group();
  group.name = 'boat';

  const hull = new THREE.Mesh(
    createHullGeometry(),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.05 })
  );
  hull.castShadow = true;
  hull.receiveShadow = true;
  group.add(hull);

  const deck = new THREE.Mesh(
    createDeckGeometry(),
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 })
  );
  deck.castShadow = true;
  group.add(deck);

  // 舱室
  const cabin = new THREE.Mesh(
    new THREE.BoxGeometry(1.7, 0.5, 2.5),
    new THREE.MeshStandardMaterial({ color: 0xdad6c8, roughness: 0.6 })
  );
  cabin.position.set(0, Y_TOP + 0.25, -0.5);
  cabin.castShadow = true;
  cabin.receiveShadow = true;
  group.add(cabin);
  const cabinWin = new THREE.Mesh(
    new THREE.BoxGeometry(1.74, 0.18, 2.1),
    new THREE.MeshStandardMaterial({ color: 0x11202b, roughness: 0.25, metalness: 0.2 })
  );
  cabinWin.position.set(0, Y_TOP + 0.34, -0.5);
  group.add(cabinWin);

  const wood = new THREE.MeshStandardMaterial({ color: 0x5b3d24, roughness: 0.6 });

  // 桅杆
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.10, 5.7, 10), wood);
  mast.position.set(0, Y_TOP + 2.85, 0.35);
  mast.castShadow = true;
  group.add(mast);

  // 帆桁
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 3.1, 8), wood);
  boom.rotation.x = Math.PI / 2;
  boom.position.set(0, Y_TOP + 0.45, -0.85);
  group.add(boom);

  const sail = createSail();
  group.add(sail.mesh);

  const flag = createFlag();
  group.add(flag.mesh);

  // 舵
  const rudder = new THREE.Mesh(
    new THREE.BoxGeometry(0.09, 0.95, 0.5),
    new THREE.MeshStandardMaterial({ color: 0x4a3018, roughness: 0.6 })
  );
  rudder.position.set(0, -0.34, -L / 2 + 0.05);
  rudder.castShadow = true;
  group.add(rudder);

  // 舵盘
  const wheel = new THREE.Mesh(
    new THREE.TorusGeometry(0.26, 0.045, 8, 20),
    new THREE.MeshStandardMaterial({ color: 0x3a2412, roughness: 0.5, metalness: 0.2 })
  );
  wheel.position.set(0, Y_TOP + 0.5, -2.35);
  wheel.rotation.y = Math.PI / 2;
  group.add(wheel);

  // 桅灯
  const lantern = new THREE.Mesh(
    new THREE.SphereGeometry(0.13, 12, 10),
    new THREE.MeshStandardMaterial({ color: 0xffe6b0, emissive: 0xffcc66, emissiveIntensity: 0.0, roughness: 0.4 })
  );
  lantern.position.set(0, Y_TOP + 5.75, 0.35);
  group.add(lantern);

  const lampLight = new THREE.PointLight(0xffc077, 0, 26, 1.6);
  lampLight.position.copy(lantern.position);
  group.add(lampLight);

  const wheels = { lantern, lampLight };

  return { group, hull, deck, cabin, sail, flag, rudder, wheel, mast, boom, ...wheels };
}

/* ------------------------------------------------------------------ *
 *  船体物理
 * ------------------------------------------------------------------ */
export class BoatPhysics {
  constructor(model) {
    this.model = model;
    this.group = model.group;

    this.pos = new THREE.Vector3(0, 0, 0);
    this.vel = new THREE.Vector3();
    this.quat = new THREE.Quaternion();
    this.angVel = new THREE.Vector3();

    this.throttle = 0;
    this.rudder = 0;
    this.steerInput = 0;
    this.anchored = false;

    // 浮力采样点（局部坐标）
    this.points = [
      new THREE.Vector3(0, -MAX_DRAFT, L * 0.40),       // 艏
      new THREE.Vector3(0, -MAX_DRAFT, -L * 0.40),      // 艉
      new THREE.Vector3(-B * 0.45, -MAX_DRAFT, 0),      // 左舷
      new THREE.Vector3(B * 0.45, -MAX_DRAFT, 0),       // 右舷
    ];

    // 临时向量
    this._wp = new THREE.Vector3();
    this._wv = new THREE.Vector3();
    this._f = new THREE.Vector3();
    this._t = new THREE.Vector3();
    this._r = new THREE.Vector3();
    this._tmp = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up = new THREE.Vector3();
    this._sample = { y: 0, nx: 0, ny: 1, nz: 0 };
    this._wvel = { x: 0, y: 0, z: 0 };
    this._omegaQ = new THREE.Quaternion();

    this._windAmt = 0;
    this._sailSign = 1;
    this.time = 0;
  }

  /** 船体在世界坐标下的朝向 */
  axes() {
    this._fwd.set(0, 0, 1).applyQuaternion(this.quat);
    this._right.set(1, 0, 0).applyQuaternion(this.quat);
    this._up.set(0, 1, 0).applyQuaternion(this.quat);
    return this;
  }

  /** 局部点 → 世界坐标（含旋转与平移） */
  toWorld(local, out) {
    return out.copy(local).applyQuaternion(this.quat).add(this.pos);
  }

  speed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  setLamp(v) {
    this.model.lampLight.intensity = v;
    this.model.lantern.material.emissiveIntensity = 0.5 + v * 0.2;
  }

  reset() {
    this.pos.set(0, 0, 0);
    this.vel.set(0, 0, 0);
    this.quat.identity();
    this.angVel.set(0, 0, 0);
    this.throttle = 0;
    this.rudder = 0;
  }

  update(dt, sampler, sea, wind, time) {
    this.time = time;
    const f = this._f.set(0, 0, 0);
    const t = this._t.set(0, 0, 0);

    this.axes();
    const fwd = this._fwd, right = this._right, up = this._up;

    // 重力
    f.y -= MASS * GRAV;

    // ---- 四点浮力 + 各向异性水阻 ----
    const perPoint = (MASS * GRAV) / 4;
    for (let i = 0; i < this.points.length; i++) {
      const wp = this.toWorld(this.points[i], this._wp);
      sampler.sample(wp.x, wp.z, time, sea, this._sample);
      const depth = this._sample.y - wp.y;
      const ratio = Math.max(0, Math.min(1, depth / MAX_DRAFT));

      // 浮力（略大于 1 以留出干舷）
      let fy = perPoint * ratio * 1.05;

      // 该点的船体速度 vs 水粒子速度
      this._r.copy(wp).sub(this.pos);
      const vP = this._wv.copy(this.angVel).cross(this._r).add(this.vel);
      sampler.sampleVelocity(wp.x, wp.z, time, sea, this._wvel);
      const rx = vP.x - this._wvel.x;
      const ry = vP.y - this._wvel.y;
      const rz = vP.z - this._wvel.z;

      // 各向异性阻尼：竖直 > 横向 ≫ 纵向
      const alongF = rx * fwd.x + ry * fwd.y + rz * fwd.z;
      const alongR = rx * right.x + ry * right.y + rz * right.z;
      const alongU = rx * up.x + ry * up.y + rz * up.z;

      const kU = 1500, kR = 2600, kF = 500;
      fy -= alongU * kU * ratio;
      const fr = -alongR * kR * ratio;
      const ff = -alongF * kF * ratio;

      f.x += fwd.x * ff + right.x * fr;
      f.y += fy + (fwd.y * ff + right.y * fr);
      f.z += fwd.z * ff + right.z * fr;

      // 力矩 = r × F
      t.x += this._r.y * (fwd.z * ff + right.z * fr) - this._r.z * (fy + fwd.y * ff + right.y * fr);
      t.y += this._r.z * (fwd.x * ff + right.x * fr) - this._r.x * (fwd.z * ff + right.z * fr);
      t.z += this._r.x * (fy + fwd.y * ff + right.y * fr) - this._r.y * (fwd.x * ff + right.x * fr);
    }

    // ---- 帆：平板风阻 + 顺风推力 ----
    const app = this._tmp.copy(wind).sub(this.vel);
    app.y *= 0.2;
    const vf = app.dot(fwd);
    const vr = app.dot(right);
    const q = 0.5 * RHO_AIR * SAIL_AREA;
    const sailF = right.clone().multiplyScalar(q * 1.35 * vr * Math.abs(vr))
      .add(fwd.clone().multiplyScalar(q * 0.55 * vf * Math.abs(vf)));
    // 作用点在帆心（高于重心） → 产生横倾/纵倾
    const sailPt = this.toWorld(this._r.set(0, Y_TOP + 2.2, 0.35), this._wp);
    this._applyAt(f, t, sailF, sailPt);

    this._windAmt = Math.min(1, Math.abs(vr) * 0.055 + Math.abs(vf) * 0.03);
    this._sailSign = vr >= 0 ? 1 : -1;

    // ---- 推进器（螺旋桨）：作用点低且靠后 → 抬艏 ----
    if (!this.anchored) {
      const thrustF = 12000 * this.throttle;
      const tp = this.toWorld(this._r.set(0, Y_BOT + 0.2, -L / 2 + 0.3), this._wp);
      this._applyAt(f, t, fwd.clone().multiplyScalar(thrustF), tp);
    }

    // ---- 舵 ----
    const spd = this.speed();
    const steerAuth = Math.min(1, spd / 5.0);
    const curRudder = this.rudder;
    t.y += -curRudder * steerAuth * 900;
    // 转向诱导横倾
    t.z += -curRudder * steerAuth * 900 * 0.35;

    // ---- 角阻尼 + 自扶正 ----
    this.angVel.multiplyScalar(Math.max(0, 1 - 0.9 * dt));
    const uprightAxis = this._wv.crossVectors(up, WORLD_UP);
    t.addScaledVector(uprightAxis, INERTIA * 1.6);

    // ---- 积分 ----
    const ax = f.x / MASS, ay = f.y / MASS, az = f.z / MASS;
    this.vel.x += ax * dt; this.vel.y += ay * dt; this.vel.z += az * dt;
    // 水平速度阻尼（水阻）
    this.vel.x -= this.vel.x * 0.18 * dt;
    this.vel.z -= this.vel.z * 0.18 * dt;
    this.pos.addScaledVector(this.vel, dt);

    this.angVel.x += (t.x / INERTIA) * dt;
    this.angVel.y += (t.y / INERTIA) * dt;
    this.angVel.z += (t.z / INERTIA) * dt;

    const wq = this._omegaQ.set(this.angVel.x, this.angVel.y, this.angVel.z, 0);
    wq.multiply(this.quat);
    this.quat.x += 0.5 * dt * wq.x;
    this.quat.y += 0.5 * dt * wq.y;
    this.quat.z += 0.5 * dt * wq.z;
    this.quat.w += 0.5 * dt * wq.w;
    this.quat.normalize();

    // 限制总倾角
    const upNow = this._wv.set(0, 1, 0).applyQuaternion(this.quat);
    const tilt = Math.acos(Math.max(-1, Math.min(1, upNow.y)));
    if (tilt > MAX_TILT) {
      const axis = this._tmp.crossVectors(upNow, WORLD_UP);
      if (axis.lengthSq() > 1e-6) {
        axis.normalize();
        const corr = new THREE.Quaternion().setFromAxisAngle(axis, tilt - MAX_TILT);
        this.quat.premultiply(corr);
      }
    }

    this._syncModel(dt);
  }

  _applyAt(f, t, force, point) {
    f.add(force);
    this._r.copy(point).sub(this.pos);
    t.x += this._r.y * force.z - this._r.z * force.y;
    t.y += this._r.z * force.x - this._r.x * force.z;
    t.z += this._r.x * force.y - this._r.y * force.x;
  }

  _syncModel(dt) {
    const m = this.model;
    m.group.position.copy(this.pos);
    m.group.quaternion.copy(this.quat);

    // 帆受风鼓起（旋转后：帆宽沿 Z，帆高沿 Y，法线沿 X）
    const sail = m.sail;
    const bulge = (0.25 + 1.15 * this._windAmt) * (this._sailSign || 1);
    const p = sail.geo.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const bx = sail.base[i * 3 + 0];
      const by = sail.base[i * 3 + 1];
      const bz = sail.base[i * 3 + 2];
      const u = bz / 1.5;                       // -1..1 帆宽
      const v = (by + 2.2) / 4.4;               // 0 底 → 1 顶
      const shape = (1 - Math.min(1, u * u)) * (0.35 + 0.65 * (1 - v));
      p.array[i * 3] = bx + bulge * shape;
    }
    p.needsUpdate = true;

    // 旗帜飘动
    const fl = m.flag;
    const fp = fl.geo.attributes.position;
    for (let i = 0; i < fp.count; i++) {
      const bx = fl.base[i * 3], by = fl.base[i * 3 + 1];
      const u = (bx + 0.5) / 1.0;
      const w = Math.sin(this.time * 6 + u * 7.0) * 0.16 * u;
      fp.array[i * 3 + 2] = fl.base[i * 3 + 2] + w * (0.4 + 0.6 * this._windAmt);
    }
    fp.needsUpdate = true;

    // 舵 / 舵盘
    m.rudder.rotation.y = -this.rudder * 0.6;
    m.wheel.rotation.x = this.rudder * 6.0;
  }
}
