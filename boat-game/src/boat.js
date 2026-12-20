/**
 * boat.js — 小船模型 + 浮力/风浪物理
 *
 * 物理模型：
 *   · 船体设计水线位于局部 y=0，4 个采样点（艏/艉/左舷/右舷）位于 y=-0.6
 *   · 每点浮力 F = (M·g/4)·clamp(depth/0.6) + 与「水粒子速度」相关的阻尼
 *     —— 其中水粒子速度来自 Gerstner 波的解析时间导数（轨道速度），
 *        因此船会被真实地"推动"，而不只是被动跟随高度
 *   · 升力点位于船体下方 → 自然产生横摇/纵摇力矩
 *   · 风力作用在帆面（受风面法线方向的平板阻力）+ 顺风推力，作用点高于重心 → 产生横倾
 *   · 各向异性水阻（横向阻力 ≫ 纵向）、角阻尼、自扶正力矩
 */

import * as THREE from 'three';

const MASS = 1250;
const G = 9.8;
const RHO_AIR = 1.225;
const SAIL_AREA = 11.0;
const MAX_DRAFT = 0.6;

/* ================================ 船体建模 ================================ */

const L = 9.0;   // 船长
const B = 3.3;   // 船宽
const D = 1.12;  // 吃水

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

function halfWidth(t) {
  const base = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(2 * t - 1), 2.3)), 0.62) * (B / 2);
  return THREE.MathUtils.lerp(B * 0.36, base, smoothstep(0, 0.32, t));
}
function keelDraft(t) {
  return D * (0.48 + 0.52 * Math.pow(Math.max(0, 1 - Math.pow(2 * t - 1, 2)), 0.5));
}
function rimY(t) {
  return 0.12 + 0.72 * Math.pow(t, 2.6) - 0.06 * Math.pow(1 - t, 1.5);
}

/** 船体外壳：沿船长剖面放样，并按高度着色（防污红 / 蓝色涂装 / 白色舷侧） */
function createHullGeometry() {
  const segT = 30, segU = 16;
  const nT = segT + 1, nU = segU + 1;
  const pos = new Float32Array(nT * nU * 3);
  const col = new Float32Array(nT * nU * 3);
  const cTop = new THREE.Color('#eef3f6');
  const cStripe = new THREE.Color('#12385f');
  const cBot = new THREE.Color('#5e231a');
  const tmp = new THREE.Color();

  for (let i = 0; i < nT; i++) {
    const t = i / segT;
    const hw = halfWidth(t), kd = keelDraft(t), rim = rimY(t);
    for (let j = 0; j < nU; j++) {
      const u = j / segU, ang = u * Math.PI;
      const k = (i * nU + j) * 3;
      pos[k] = hw * Math.cos(ang);
      pos[k + 1] = rim - (rim + kd) * Math.pow(Math.sin(ang), 0.72);
      pos[k + 2] = -L / 2 + t * L;

      const y = pos[k + 1];
      if (y < -0.30) tmp.copy(cBot);
      else if (y < 0.05) tmp.copy(cStripe);
      else tmp.copy(cTop);
      col[k] = tmp.r; col[k + 1] = tmp.g; col[k + 2] = tmp.b;
    }
  }
  const idx = [];
  for (let i = 0; i < segT; i++) {
    for (let j = 0; j < segU; j++) {
      const a = i * nU + j, b = a + 1, c = a + nU, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  // 艉封板
  const sternCenter = nT * nU;
  const geo = new THREE.BufferGeometry();
  const verts = Array.from(pos);
  const cols = Array.from(col);
  verts.push(0, rimY(0) - keelDraft(0) * 0.45, -L / 2);
  cols.push(cBot.r, cBot.g, cBot.b);
  for (let j = 0; j < segU; j++) idx.push(sternCenter, j, j + 1);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** 甲板（可平铺木板色） */
function createDeckGeometry() {
  const segT = 26, segX = 8;
  const verts = [], cols = [], idx = [];
  const cWood = new THREE.Color('#6b4a2c');
  const tmp = new THREE.Color();
  for (let i = 0; i <= segT; i++) {
    const t = i / segT;
    const hw = halfWidth(t), rim = rimY(t);
    for (let j = 0; j <= segX; j++) {
      const s = j / segX * 2 - 1;
      const camber = (1 - s * s) * 0.055;
      verts.push(s * hw * 0.985, rim + camber, -L / 2 + t * L);
      const plank = 0.86 + 0.14 * Math.abs(Math.sin((-L / 2 + t * L) * 2.2));
      tmp.copy(cWood).multiplyScalar(plank * (0.75 + 0.25 * (1 - Math.abs(s))));
      cols.push(tmp.r, tmp.g, tmp.b);
    }
  }
  const w = segX + 1;
  for (let i = 0; i < segT; i++) {
    for (let j = 0; j < segX; j++) {
      const a = i * w + j, b = a + 1, c = a + w, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** 帆：网格顶点按风力鼓起（凹凸沿局部 x 轴） */
function createSail() {
  const SW = 3.4;  // 沿 z（帆宽）
  const SH = 4.3;  // 沿 y（帆高）
  const NZ = 10, NY = 12;
  const geo = new THREE.BufferGeometry();
  const n = (NZ + 1) * (NY + 1);
  const base = new Float32Array(n * 3);
  let p = 0;
  for (let j = 0; j <= NY; j++) {
    for (let i = 0; i <= NZ; i++) {
      base[p++] = 0;                    // x → 鼓起量，逐帧写入
      base[p++] = (j / NY) * SH;        // y
      base[p++] = -(i / NZ) * SW;       // z
    }
  }
  const idx = [];
  const w = NZ + 1;
  for (let j = 0; j < NY; j++) {
    for (let i = 0; i < NZ; i++) {
      const a = j * w + i, b = a + 1, c = a + w, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(base.slice(), 3));
  geo.setIndex(idx);
  return { geo, base, NZ, NY };
}

/* ================================ 船只对象 ================================ */

export function createBoat() {
  const group = new THREE.Group();
  group.name = 'boat';

  const matHull = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.05 });
  const matDeck = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
  const matWood = new THREE.MeshStandardMaterial({ color: '#4a3020', roughness: 0.7 });
  const matWhite = new THREE.MeshStandardMaterial({ color: '#e6e9ec', roughness: 0.5 });
  const matDark = new THREE.MeshStandardMaterial({ color: '#141a20', roughness: 0.35, metalness: 0.4 });
  const matMetal = new THREE.MeshStandardMaterial({ color: '#8d939a', roughness: 0.3, metalness: 0.85 });
  const matSail = new THREE.MeshStandardMaterial({ color: '#f3ede0', roughness: 0.86, side: THREE.DoubleSide });
  const matGlass = new THREE.MeshStandardMaterial({ color: '#0d2430', roughness: 0.12, metalness: 0.35 });
  const matLantern = new THREE.MeshStandardMaterial({ color: '#ffd79a', emissive: '#ffb347', emissiveIntensity: 2.0, roughness: 0.4 });
  const matFlag = new THREE.MeshStandardMaterial({ color: '#c8443a', roughness: 0.85, side: THREE.DoubleSide });

  const hull = new THREE.Mesh(createHullGeometry(), matHull);
  group.add(hull);
  group.add(new THREE.Mesh(createDeckGeometry(), matDeck));

  // 船舱
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.72, 2.0, 1, 1, 1), matWhite);
  cabin.position.set(0, 0.5, -1.35);
  group.add(cabin);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.62, 0.09, 2.1), matWood);
  roof.position.set(0, 0.895, -1.35);
  group.add(roof);
  for (const z of [-0.75, -1.35, -1.95]) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.26, 0.34), matGlass);
    win.position.set(0, 0.58, z);
    group.add(win);
  }

  // 桅杆 / 帆杠 / 帆
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 5.4, 10), matWood);
  mast.position.set(0, 3.0, 0.35);
  group.add(mast);
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 3.5, 8), matWood);
  boom.rotation.x = Math.PI / 2;
  boom.position.set(0, 0.95, -1.4);
  group.add(boom);

  const sailParts = createSail();
  const sail = new THREE.Mesh(sailParts.geo, matSail);
  sail.position.set(0, 1.02, 0.3);
  group.add(sail);

  const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.85, 0.5, 6, 2), matFlag);
  flag.position.set(0, 5.55, 0.85);
  group.add(flag);

  // 舵盘 / 舵 / 舷栏
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 8, 20), matMetal);
  wheel.position.set(0, 1.02, -0.35);
  wheel.rotation.y = Math.PI / 2;
  group.add(wheel);
  const rudder = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.95, 0.55), matDark);
  rudder.position.set(0, -0.62, -L / 2 - 0.15);
  group.add(rudder);
  for (let i = 0; i <= 6; i++) {
    const t = 0.1 + (i / 6) * 0.8;
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.42, 5), matMetal);
      post.position.set(s * halfWidth(t) * 0.9, rimY(t) - 0.1, -L / 2 + t * L);
      group.add(post);
    }
  }

  // 船首桅灯（夜间点亮）
  const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 10), matLantern);
  lantern.position.set(0, 1.18, 0.05);
  group.add(lantern);
  const lampLight = new THREE.PointLight(0xffb257, 0, 16, 2);
  lampLight.position.copy(lantern.position);
  group.add(lampLight);

  group.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });

  return {
    group, sail, sailParts, flag, lantern, lampLight, rudder, wheel,
    hullLat: 1.62, // 桅杆局部位置
  };
}

/* ================================ 物理 ================================ */

export class BoatPhysics {
  constructor(model, sampler) {
    this.model = model;
    this.sampler = sampler;

    this.pos = new THREE.Vector3(0, 0.4, 0);
    this.quat = new THREE.Quaternion();
    this.vel = new THREE.Vector3();
    this.angVel = new THREE.Vector3();

    this.throttle = 0;   // 目标油门 [-1, 1]
    this.rudder = 0;     // 目标舵角 [-1, 1]
    this.curThrottle = 0;
    this.curRudder = 0;
    this.sailBillow = 0;
    this.sailSide = 1;

    this.inertia = (MASS * (B * B + L * L + D * D) / 12) * 0.32;

    // 局部采样点：艏 / 艉 / 左舷 / 右舷
    this.points = [
      new THREE.Vector3(0, -MAX_DRAFT, 3.35),
      new THREE.Vector3(0, -MAX_DRAFT, -3.35),
      new THREE.Vector3(-1.25, -MAX_DRAFT, 0),
      new THREE.Vector3(1.25, -MAX_DRAFT, 0),
    ];

    this._tmp = {
      wp: new THREE.Vector3(), wv: new THREE.Vector3(), f: new THREE.Vector3(),
      r: new THREE.Vector3(), torque: new THREE.Vector3(), samp: { y: 0, nx: 0, ny: 1, nz: 0 },
      vel: { x: 0, y: 0, z: 0 }, normal: new THREE.Vector3(), up: new THREE.Vector3(),
      windDir: new THREE.Vector3(), force: new THREE.Vector3(),
    };
    this.avgNormal = new THREE.Vector3(0, 1, 0);
  }

  reset() {
    this.pos.set(0, 0.4, 0);
    this.quat.identity();
    this.vel.set(0, 0, 0);
    this.angVel.set(0, 0, 0);
    this.curThrottle = 0;
    this.curRudder = 0;
  }

  update(dt, time, sea, windVec) {
    const S = this.sampler;
    const tmp = this._tmp;

    // 输入平滑（舵与油门有惯性）
    this.curThrottle += (this.throttle - this.curThrottle) * Math.min(1, dt * 1.8);
    this.curRudder += (this.rudder - this.curRudder) * Math.min(1, dt * 4.0);

    const fwd = tmp.windDir.set(0, 0, 1).applyQuaternion(this.quat);
    const sideX = new THREE.Vector3(1, 0, 0).applyQuaternion(this.quat);

    let force = tmp.force.set(0, 0, 0);
    const torque = tmp.torque.set(0, 0, 0);

    /* -------- 浮力：四点采样 + 水粒子速度阻尼 -------- */
    const avgN = this.avgNormal.set(0, 0, 0);
    let submergedAny = 0;
    for (const lp of this.points) {
      tmp.wp.copy(lp).applyQuaternion(this.quat).add(this.pos);
      S.sample(tmp.wp.x, tmp.wp.z, time, sea, tmp.samp);
      const depth = tmp.samp.y - tmp.wp.y;
      if (depth > 0) {
        submergedAny += Math.min(depth / MAX_DRAFT, 1.4);

        // 水粒子轨道速度（解析时间导数）
        S.sampleVelocity(tmp.wp.x, tmp.wp.z, time, sea, tmp.vel);
        tmp.wv.set(tmp.vel.x, tmp.vel.y, tmp.vel.z);

        // 该点的实际速度 = 线速度 + ω × r
        tmp.r.copy(tmp.wp).sub(this.pos);
        const pointVel = new THREE.Vector3().copy(this.angVel).cross(tmp.r).add(this.vel);
        const rel = pointVel.sub(tmp.wv);
        // 阻尼在局部坐标系下做各向异性
        const lrel = rel.clone().applyQuaternion(this.quat.clone().invert());

        const ratio = Math.min(depth / MAX_DRAFT, 1.6);
        // 升力（浮力）
        const fb = (MASS * G / this.points.length) * ratio * 1.05;
        force.y += fb;
        // 附加质量（heave 阻尼），避免船在浪里弹跳
        force.y -= lrel.y * (MASS * 2.4 / this.points.length) * ratio;
        force.x -= lrel.x * (MASS * 3.6 / this.points.length) * ratio;
        force.z -= lrel.z * (MASS * 0.55 / this.points.length) * ratio;

        avgN.add(new THREE.Vector3(tmp.samp.nx, tmp.samp.ny, tmp.samp.nz));
      }
    }
    if (submergedAny > 0) avgN.normalize(); else avgN.set(0, 1, 0);

    /* -------- 重力 -------- */
    force.y -= MASS * G;

    /* -------- 风：平板阻力 + 顺风推力 -------- */
    const vrel = new THREE.Vector3().copy(windVec).sub(this.vel);
    const windSpeed = vrel.length();
    if (windSpeed > 0.01) {
      const wdir = vrel.clone().normalize();
      // 帆面法线（局部 ±x）朝向来风
      const sgn = Math.sign(vrel.dot(sideX)) || 1;
      const nrm = sideX.clone().multiplyScalar(-sgn);
      const perp = Math.max(0, vrel.dot(nrm));           // 垂直分量
      const drag = 0.5 * RHO_AIR * SAIL_AREA * 1.15 * perp * perp;
      const sailF = nrm.clone().multiplyScalar(-drag);
      // 顺风推力（帆的升力效应，简化）
      const align = Math.max(0, wdir.dot(fwd));
      const push = 0.5 * RHO_AIR * SAIL_AREA * 1.5 * windSpeed * windSpeed * align;
      sailF.add(fwd.clone().multiplyScalar(push));

      const mastLocal = new THREE.Vector3(0, 2.9, 0.35).applyQuaternion(this.quat).add(this.pos);
      tmp.r.copy(mastLocal).sub(this.pos);
      force.add(sailF);
      torque.add(new THREE.Vector3().copy(tmp.r).cross(sailF));
      this.sailSide = sgn > 0 ? -1 : 1;
      this.sailBillow += (Math.min(1, windSpeed / 16) * this.sailSide - this.sailBillow) * Math.min(1, dt * 3);
    }

    /* -------- 推进器（螺旋桨）-------- */
    const eng = this.curThrottle;
    const thrust = eng * (eng >= 0 ? 6200 : 3400);
    const thrustWorld = fwd.clone().multiplyScalar(thrust);
    force.add(thrustWorld);
    // 推进器位于水线以下 → 抬艏力矩
    const sternLocal = new THREE.Vector3(0, -0.35, -3.1).applyQuaternion(this.quat).add(this.pos);
    torque.add(new THREE.Vector3().copy(sternLocal).sub(this.pos).cross(thrustWorld));

    /* -------- 舵 -------- */
    const speed = this.vel.length();
    const steerAuth = THREE.MathUtils.clamp(speed / 3.0, 0, 1) * 2.6;
    torque.y += -this.curRudder * steerAuth * 900;
    torque.z += this.curRudder * steerAuth * 260;   // 转向诱导横倾

    /* -------- 角阻尼 + 自扶正 -------- */
    const lokal = new THREE.Vector3().copy(this.angVel).applyQuaternion(new THREE.Quaternion().copy(this.quat).invert());
    const dampedLocal = new THREE.Vector3(
      lokal.x * (1 - Math.min(0.4, dt * 2.6)),
      lokal.y * (1 - Math.min(0.4, dt * 1.1)),
      lokal.z * (1 - Math.min(0.4, dt * 2.2)),
    );
    this.angVel.copy(dampedLocal.applyQuaternion(this.quat));

    const up = tmp.up.set(0, 1, 0).applyQuaternion(this.quat);
    const righting = new THREE.Vector3().copy(avgN).cross(up).multiplyScalar(this.inertia * 1.6);
    torque.add(righting);

    /* -------- 积分 -------- */
    this.vel.addScaledVector(force, dt / MASS);
    // 限速（安全阀）
    const vmax = 16;
    if (this.vel.length() > vmax) this.vel.setLength(vmax);

    this.pos.addScaledVector(this.vel, dt);

    this.angVel.addScaledVector(torque, dt / this.inertia);
    const amax = 2.6;
    if (this.angVel.length() > amax) this.angVel.setLength(amax);

    // 四元数积分
    const q = this.quat;
    const { x: wx, y: wy, z: wz } = this.angVel;
    const h = 0.5 * dt;
    const dx = h * (wx * q.w + wy * q.z - wz * q.y);
    const dy = h * (-wx * q.z + wy * q.w + wz * q.x);
    const dz = h * (wx * q.y - wy * q.x + wz * q.w);
    const dw = h * (-wx * q.x - wy * q.y - wz * q.z);
    q.set(q.x + dx, q.y + dy, q.z + dz, q.w + dw).normalize();

    // 限制横摇/纵摇极端姿态（避免翻船穿模）
    const euler = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    euler.x = THREE.MathUtils.clamp(euler.x, -1.15, 1.15);
    euler.z = THREE.MathUtils.clamp(euler.z, -1.15, 1.15);
    q.setFromEuler(euler);

    this.vel.multiplyScalar(1 - Math.min(0.5, dt * 0.35)); // 全局水阻

    /* -------- 同步到显示对象 -------- */
    this.model.group.position.copy(this.pos);
    this.model.group.quaternion.copy(this.quat);
    this.model.rudder.rotation.y = this.curRudder * 0.6;
    this.model.wheel.rotation.z = -this.curRudder * 2.0;

    // 帆的鼓起
    const b = this.sailBillow * 0.85 * (0.5 + 0.5 * THREE.MathUtils.clamp(windSpeed / 14, 0, 1));
    const { geo, base, NZ, NY } = this.model.sailParts;
    const arr = geo.attributes.position.array;
    const amp = 0.35 + b * 1.55;
    for (let j = 0; j <= NY; j++) {
      for (let i = 0; i <= NZ; i++) {
        const k = (j * (NZ + 1) + i) * 3;
        const bulge = Math.sin((i / NZ) * Math.PI) * Math.sin((j / NY) * Math.PI) * amp;
        arr[k] = bulge;
      }
    }
    geo.attributes.position.needsUpdate = true;
    geo.computeVertexNormals();

    // 旗帜飘动
    const fa = this.model.flag.geometry.attributes.position.array;
    for (let i = 0; i < fa.length; i += 3) {
      const u = (fa[i] + 0.425) / 0.85;
      fa[i + 2] = Math.sin(u * 6.0 - time * 7.0) * 0.10 * u + b * 0.22 * u;
      fa[i + 1] = Math.cos(u * 4.0 - time * 6.0) * 0.05 * u;
    }
    this.model.flag.geometry.attributes.position.needsUpdate = true;

    // 夜间桅灯
    this.model.lampLight.intensity = this._lampTarget || 0;
  }

  setLamp(v) { this._lampTarget = v; }
}
