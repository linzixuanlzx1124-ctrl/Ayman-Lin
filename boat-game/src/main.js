/**
 * main.js — 主循环 / 相机 / 输入 / 环境整合
 */

import * as THREE from 'three';
import { OceanSampler, SEA_STATES } from './waves.js';
import { createSky, celestial, horizonColorJS } from './sky.js';
import { createOcean } from './ocean.js';
import { createBoat, BoatPhysics } from './boat.js';

const DAY_LENGTH = 240;        // 一整天（秒，实时）
const clock = new THREE.Clock();

/* ------------------------------------------------------------------ *
 *  渲染器 / 场景 / 相机
 * ------------------------------------------------------------------ */
const app = document.getElementById('app');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x8899aa, 0.00175);

const camera = new THREE.PerspectiveCamera(52, innerWidth / innerHeight, 0.5, 16000);
camera.position.set(0, 6, -16);

/* ------------------------------------------------------------------ *
 *  世界构成
 * ------------------------------------------------------------------ */
const sky = createSky();
scene.add(sky.mesh);
sky.mesh.layers.enable(1);        // 供环境立方体贴图单独渲染

const ocean = createOcean();
scene.add(ocean.mesh);

const sampler = new OceanSampler();
const boatModel = createBoat();
scene.add(boatModel.group);
const boat = new BoatPhysics(boatModel, sampler);

/* ---------- 光照 ---------- */
const sunLight = new THREE.DirectionalLight(0xffffff, 3.0);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
const SH = 11;
const sc = sunLight.shadow.camera;
sc.near = 1; sc.far = 70;
sc.left = -SH; sc.right = SH; sc.top = SH; sc.bottom = -SH;
sc.updateProjectionMatrix();
sunLight.shadow.bias = -0.0009;
sunLight.shadow.normalBias = 0.03;
scene.add(sunLight);
scene.add(sunLight.target);

const moonLight = new THREE.DirectionalLight(0x9dc0ff, 0.0);
scene.add(moonLight);

const hemi = new THREE.HemisphereLight(0x8fb8e8, 0x0a1420, 0.5);
scene.add(hemi);

const ambient = new THREE.AmbientLight(0xffffff, 0.12);
scene.add(ambient);

/* ---------- 环境反射（只渲染天空的一层，用于船体漆面反光） ---------- */
const cubeRT = new THREE.WebGLCubeRenderTarget(256, {
  generateMipmaps: true,
  minFilter: THREE.LinearMipmapLinearFilter,
  type: THREE.HalfFloatType,
});
const cubeCam = new THREE.CubeCamera(1, 6000, cubeRT);
cubeCam.layers.set(1);
scene.add(cubeCam);
scene.environment = cubeRT.texture;

/* ------------------------------------------------------------------ *
 *  浪花粒子
 * ------------------------------------------------------------------ */
const SPRAY_MAX = 460;
const sprayPos = new Float32Array(SPRAY_MAX * 3);
const spraySize = new Float32Array(SPRAY_MAX);
const sprayAlpha = new Float32Array(SPRAY_MAX);
const sprayState = [];
for (let i = 0; i < SPRAY_MAX; i++) sprayState.push({ life: 0, max: 1, vel: new THREE.Vector3() });
let sprayCursor = 0;

const sprayGeo = new THREE.BufferGeometry();
sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3).setUsage(THREE.DynamicDrawUsage));
sprayGeo.setAttribute('aSize', new THREE.BufferAttribute(spraySize, 1).setUsage(THREE.DynamicDrawUsage));
sprayGeo.setAttribute('aAlpha', new THREE.BufferAttribute(sprayAlpha, 1).setUsage(THREE.DynamicDrawUsage));
sprayGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);

const sprayMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  vertexShader: /* glsl */ `
    attribute float aSize;
    attribute float aAlpha;
    varying float vA;
    void main(){
      vA = aAlpha;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * 260.0 / max(1.0, -mv.z);
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: /* glsl */ `
    varying float vA;
    void main(){
      vec2 d = gl_PointCoord - 0.5;
      float a = smoothstep(0.5, 0.06, length(d)) * vA;
      if (a < 0.01) discard;
      gl_FragColor = vec4(0.93, 0.97, 1.0, a * 0.8);
    }
  `,
});
const sprayPoints = new THREE.Points(sprayGeo, sprayMat);
sprayPoints.frustumCulled = false;
scene.add(sprayPoints);

/* ------------------------------------------------------------------ *
 *  雨（风暴海况）
 * ------------------------------------------------------------------ */
const RAIN_MAX = 2200;
const rainPos = new Float32Array(RAIN_MAX * 6);
const rainSeed = new Float32Array(RAIN_MAX * 3);
for (let i = 0; i < RAIN_MAX; i++) {
  rainSeed[i * 3] = (Math.random() - 0.5) * 70;
  rainSeed[i * 3 + 1] = Math.random() * 34;
  rainSeed[i * 3 + 2] = (Math.random() - 0.5) * 70;
}
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3).setUsage(THREE.DynamicDrawUsage));
rainGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
const rainMat = new THREE.LineBasicMaterial({ color: 0xbcd8ee, transparent: true, opacity: 0.0, depthWrite: false });
const rainLines = new THREE.LineSegments(rainGeo, rainMat);
rainLines.frustumCulled = false;
scene.add(rainLines);

/* ------------------------------------------------------------------ *
 *  输入
 * ------------------------------------------------------------------ */
const keys = {};
let dragging = false, lastX = 0, lastY = 0;
let camAz = Math.PI, camEl = 0.20, camDist = 19;
let camMode = 0;
let hudVisible = true;
let started = false;
let timeScale = 1;

addEventListener('keydown', (e) => {
  keys[e.code] = true;
  if (e.code === 'KeyC') { camMode = (camMode + 1) % 2; toast(camMode ? '电影镜头' : '跟随镜头'); }
  if (e.code === 'KeyR') { boat.reset(); toast('已复位'); }
  if (e.code === 'KeyH') {
    hudVisible = !hudVisible;
    document.getElementById('hud').style.opacity = hudVisible ? '' : '0';
  }
  if (e.code === 'KeyN') { /* reserved */ }
  if (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3' || e.code === 'Digit4') {
    setSeaState(+e.code.slice(5) - 1);
  }
  if (e.code === 'Comma') timeScale = Math.max(0.25, timeScale * 0.5);
  if (e.code === 'Period') timeScale = Math.min(24, timeScale * 2);
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });

renderer.domElement.addEventListener('pointerdown', (e) => {
  dragging = true; lastX = e.clientX; lastY = e.clientY;
  renderer.domElement.setPointerCapture(e.pointerId);
});
addEventListener('pointerup', () => { dragging = false; });
addEventListener('pointermove', (e) => {
  if (!dragging) return;
  camAz -= (e.clientX - lastX) * 0.0055;
  camEl = THREE.MathUtils.clamp(camEl + (e.clientY - lastY) * 0.004, -0.12, 1.15);
  lastX = e.clientX; lastY = e.clientY;
});
renderer.domElement.addEventListener('wheel', (e) => {
  camDist = THREE.MathUtils.clamp(camDist + e.deltaY * 0.016, 7, 90);
  e.preventDefault();
}, { passive: false });

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

/* ---------- 海况切换 ---------- */
let seaIndex = 1;
function setSeaState(i) {
  seaIndex = THREE.MathUtils.clamp(i, 0, SEA_STATES.length - 1);
  const st = SEA_STATES[seaIndex];
  ocean.uniforms.uSea.value = st.factor;
  ocean.uniforms.uFogDensity.value = st.fog;
  scene.fog.density = st.fog;
  document.querySelectorAll('.sbtn').forEach((b) => b.classList.toggle('active', +b.dataset.sea === seaIndex));
  document.getElementById('vSea').textContent = st.name;
  toast(st.name);
}
document.querySelectorAll('.sbtn').forEach((b) => {
  b.addEventListener('click', (e) => { e.stopPropagation(); setSeaState(+b.dataset.sea); });
});
document.getElementById('startBtn').addEventListener('click', () => {
  started = true;
  document.getElementById('overlay').classList.add('hidden');
  document.getElementById('hud').classList.add('show');
  toast(SEA_STATES[seaIndex].name + ' · 起航');
});

let toastTimer = 0;
function toast(text) {
  const el = document.getElementById('banner');
  el.textContent = text;
  el.classList.add('show');
  toastTimer = 2.0;
}

/* ------------------------------------------------------------------ *
 *  风场（基础风 + 阵风）
 * ------------------------------------------------------------------ */
const windVec = new THREE.Vector3();
const windDir = new THREE.Vector3(1, 0, 0);
function updateWind(t) {
  const angle = 1.15 + 0.30 * Math.sin(t * 0.021) + 0.13 * Math.sin(t * 0.077 + 1.2);
  windDir.set(Math.cos(angle), 0, Math.sin(angle)).normalize();
  const gust = 0.70 + 0.30 * Math.sin(t * 0.47) + 0.16 * Math.sin(t * 1.31 + 1.7) + 0.08 * Math.sin(t * 2.9);
  const st = SEA_STATES[seaIndex];
  windVec.copy(windDir).multiplyScalar(Math.max(1.2, st.wind * gust));
  // 风暴时阵风更强
  if (seaIndex >= 2) windVec.multiplyScalar(1.0 + 0.25 * Math.sin(t * 0.83));
}

/* ------------------------------------------------------------------ *
 *  时间 / 昼夜
 * ------------------------------------------------------------------ */
let timeOfDay = 0.615;
const tmpColor = new THREE.Color();
const sunColorHorizon = new THREE.Color().setRGB(1.0, 0.42, 0.18);
const sunColorHigh = new THREE.Color().setRGB(1.0, 0.97, 0.92);

function updateDayNight(dt) {
  timeOfDay = (timeOfDay + (dt * timeScale) / DAY_LENGTH) % 1;
  const { sunDir, moonDir, day, elevation } = celestial(timeOfDay);
  const st = SEA_STATES[seaIndex];
  const cloud = THREE.MathUtils.clamp(st.cloud, 0, 1);

  // 天空
  sky.uniforms.uSunDir.value.copy(sunDir);
  sky.uniforms.uMoonDir.value.copy(moonDir);
  sky.uniforms.uDay.value = day;
  sky.uniforms.uCloud.value = cloud;

  // 水面
  const o = ocean.uniforms;
  o.uSunDir.value.copy(sunDir);
  o.uMoonDir.value.copy(moonDir);
  o.uDay.value = day;
  o.uCloud.value = cloud;

  // 太阳色温
  const warm = THREE.MathUtils.smoothstep(elevation, 0.0, 0.35);
  tmpColor.copy(sunColorHorizon).lerp(sunColorHigh, warm);
  const sunI = THREE.MathUtils.smoothstep(elevation, -0.06, 0.14) * 3.4;
  o.uSunColor.value.copy(tmpColor);
  o.uSunIntensity.value = sunI;
  sunLight.color.copy(tmpColor);
  sunLight.intensity = sunI;

  moonLight.intensity = (1 - day) * 0.42;
  moonLight.position.copy(moonDir).multiplyScalar(200).add(boat.pos);
  o.uMoonIntensity.value = (1 - day) * 0.5;

  // 环境光
  const hemiDay = new THREE.Color().setRGB(0.42, 0.62, 0.95);
  const hemiNight = new THREE.Color().setRGB(0.05, 0.09, 0.20);
  hemi.color.copy(hemiNight).lerp(hemiDay, day);
  hemi.intensity = 0.20 + 0.75 * day;
  ambient.intensity = 0.10 + 0.14 * day;

  // 雾色与天空地平线一致
  horizonColorJS(day, elevation, tmpColor);
  // 风暴时雾更灰
  tmpColor.multiplyScalar(1 - st.tint * 0.35).lerp(new THREE.Color().setRGB(0.30, 0.32, 0.35), st.tint * 0.5);
  o.uFogColor.value.copy(tmpColor);
  scene.fog.color.copy(tmpColor);

  // 太阳位置（跟随船，保证阴影贴图覆盖）
  sunLight.position.copy(sunDir).multiplyScalar(160).add(boat.pos);
  sunLight.target.position.copy(boat.pos);
  sunLight.target.updateMatrixWorld();

  // 桅灯：日落点亮
  const lamp = 1 - THREE.MathUtils.smoothstep(elevation, -0.04, 0.14);
  boat.setLamp(lamp * 15);
  boatModel.lantern.material.emissiveIntensity = 0.6 + 3.2 * lamp;

  return { day, elevation, sunDir, mood: st };
}

/* ------------------------------------------------------------------ *
 *  浪花生成
 * ------------------------------------------------------------------ */
const _s = { y: 0, nx: 0, ny: 1, nz: 0 };
const _v3a = new THREE.Vector3(), _v3b = new THREE.Vector3(), _v3c = new THREE.Vector3();
let sprayAcc = 0;

function spawnSpray(dt, oceanTime) {
  const st = SEA_STATES[seaIndex];
  const speed = boat.vel.length();
  const up = _v3a.set(0, 1, 0).applyQuaternion(boat.quat);
  const fwd = _v3b.set(0, 0, 1).applyQuaternion(boat.quat);

  // 采样艏部与两舷吃水
  const probes = [
    [0, -0.35, 3.3],
    [-1.2, -0.35, 1.2],
    [1.2, -0.35, 1.2],
  ];
  let impact = 0;
  for (const p of probes) {
    _v3c.set(p[0], p[1], p[2]).applyQuaternion(boat.quat).add(boat.pos);
    sampler.sample(_v3c.x, _v3c.z, oceanTime, st.factor, _s);
    impact += Math.max(0, _s.y - _v3c.y);
  }
  impact = impact * 1.2;

  const rate = (speed * 1.9 + impact * 26 + (seaIndex >= 2 ? 12 : 0)) * (speed > 0.7 || impact > 0.4 ? 1 : 0);
  sprayAcc += rate * dt;
  const n = Math.min(14, Math.floor(sprayAcc));
  sprayAcc -= n;

  for (let i = 0; i < n; i++) {
    const idx = sprayCursor;
    sprayCursor = (sprayCursor + 1) % SPRAY_MAX;
    const stt = sprayState[idx];

    const side = (Math.random() - 0.5) * 2;
    const local = _v3c.set(side * 1.3, -0.2, 3.1 * Math.random() + 0.2).applyQuaternion(boat.quat);
    sprayPos[idx * 3] = boat.pos.x + local.x;
    sprayPos[idx * 3 + 1] = boat.pos.y + local.y;
    sprayPos[idx * 3 + 2] = boat.pos.z + local.z;

    stt.vel.copy(fwd).multiplyScalar(speed * (0.25 + Math.random() * 0.30));
    stt.vel.addScaledVector(up, 1.6 + Math.random() * 3.4 + scoreMultiply(impact));
    stt.vel.x += (Math.random() - 0.5) * 3.4;
    stt.vel.z += (Math.random() - 0.5) * 3.4;
    stt.life = stt.max = 0.65 + Math.random() * 0.75;
    spraySize[idx] = 0.35 + Math.random() * 0.65;
  }
}
function scoreMultiply(impact) { return Math.min(4.5, impact * 1.4); }

function updateSpray(dt, oceanTime) {
  const st = SEA_STATES[seaIndex];
  const nrm = _v3b.set(0, 1, 0);
  for (let i = 0; i < SPRAY_MAX; i++) {
    const s = sprayState[i];
    if (s.life <= 0) { sprayAlpha[i] = 0; continue; }
    s.life -= dt;
    s.vel.y -= 9.8 * dt;
    s.vel.multiplyScalar(1 - dt * 0.9);
    sprayPos[i * 3] += s.vel.x * dt;
    sprayPos[i * 3 + 1] += s.vel.y * dt;
    sprayPos[i * 3 + 2] += s.vel.z * dt;
    sampler.sample(sprayPos[i * 3], sprayPos[i * 3 + 2], oceanTime, st.factor, _s);
    if (sprayPos[i * 3 + 1] < _s.y) {
      sprayPos[i * 3 + 1] = _s.y;
      if (s.vel.y < 0) s.life = Math.min(s.life, 0.12);
      s.vel.multiplyScalar(0.25);
    }
    const k = Math.max(0, s.life / s.max);
    sprayAlpha[i] = Math.sin(Math.min(1, k * 1.6) * Math.PI * 0.5) * Math.min(1, k * 3);
  }
  sprayGeo.attributes.position.needsUpdate = true;
  sprayGeo.attributes.aSize.needsUpdate = true;
  sprayGeo.attributes.aAlpha.needsUpdate = true;
}

/* ------------------------------------------------------------------ *
 *  雨更新
 * ------------------------------------------------------------------ */
function updateRain(dt, camPos, enabled) {
  if (!enabled) return;
  const fall = 26;
  const windX = windVec.x, windZ = windVec.z;
  for (let i = 0; i < RAIN_MAX; i++) {
    rainSeed[i * 3 + 1] -= fall * dt;
    rainSeed[i * 3] += windX * dt * 0.8;
    rainSeed[i * 3 + 2] += windZ * dt * 0.8;
    if (rainSeed[i * 3 + 1] < -6) {
      rainSeed[i * 3 + 1] += 34;
      rainSeed[i * 3] = (Math.random() - 0.5) * 70;
      rainSeed[i * 3 + 2] = (Math.random() - 0.5) * 70;
    }
    const x = camPos.x + rainSeed[i * 3];
    const y = camPos.y + rainSeed[i * 3 + 1] - 8;
    const z = camPos.z + rainSeed[i * 3 + 2];
    const o = i * 6;
    rainPos[o] = x; rainPos[o + 1] = y; rainPos[o + 2] = z;
    rainPos[o + 3] = x + windX * 0.03; rainPos[o + 4] = y + 0.85; rainPos[o + 5] = z + windZ * 0.03;
  }
  rainGeo.attributes.position.needsUpdate = true;
}

/* ------------------------------------------------------------------ *
 *  相机
 * ------------------------------------------------------------------ */
const camTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();
const smoothTarget = new THREE.Vector3();
function updateCamera(dt, t) {
  const fwd = _v3a.set(0, 0, 1).applyQuaternion(boat.quat);
  const heading = Math.atan2(fwd.x, fwd.z);
  const speed = boat.vel.length();

  if (camMode === 0 && !dragging && speed > 0.8) {
    let d = ((heading + Math.PI) - camAz + Math.PI * 3) % (Math.PI * 2) - Math.PI;
    camAz += d * Math.min(1, dt * 0.55);
  }
  if (camMode === 1) {
    camAz += dt * 0.10;
    camEl = 0.22 + 0.10 * Math.sin(t * 0.07);
  }

  const dist = camMode === 1 ? camDist * 1.5 + 6 : camDist;
  const ce = Math.cos(camEl), se = Math.sin(camEl);
  camPos.set(
    Math.sin(camAz) * ce,
    se + 0.16,
    Math.cos(camAz) * ce
  ).multiplyScalar(dist);
  camPos.add(boat.pos);

  // 相机不要入水
  sampler.sample(camPos.x, camPos.z, oceanTime, SEA_STATES[seaIndex].factor, _s);
  const minY = _s.y + 1.6;
  if (camPos.y < minY) camPos.y = minY;

  camTarget.copy(boat.pos).add(_v3b.set(0, 1.0, 0));
  smoothTarget.lerp(camTarget, Math.min(1, dt * 6));
  camera.position.lerp(camPos, Math.min(1, dt * 4.5));
  camera.lookAt(smoothTarget);

  // 速度感：FOV 随速度轻微变化
  const targetFov = 52 + Math.min(10, speed * 0.7);
  camera.fov += (targetFov - camera.fov) * Math.min(1, dt * 2);
  camera.updateProjectionMatrix();
}

/* ------------------------------------------------------------------ *
 *  HUD
 * ------------------------------------------------------------------ */
const $ = (id) => document.getElementById(id);
const needleEl = $('needle'), windArrowEl = $('windArrow'), compassValEl = $('compassVal');
let fpsAcc = 0, fpsCount = 0, fpsTimer = 0;

function phaseName(t) {
  if (t < 0.20) return '深夜 · NIGHT';
  if (t < 0.29) return '拂晓 · DAWN';
  if (t < 0.44) return '上午 · MORNING';
  if (t < 0.56) return '正午 · NOON';
  if (t < 0.70) return '午后 · AFTERNOON';
  if (t < 0.80) return '黄昏 · SUNSET';
  return '夜晚 · NIGHT';
}

function updateHUD(dt, info) {
  const t = timeOfDay;
  const hh = Math.floor(t * 24);
  const mm = Math.floor((t * 24 - hh) * 60);
  $('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  $('phaseLabel').textContent = phaseName(t);

  const knots = boat.vel.length() * 1.94384;
  $('vSpeed').textContent = `${knots.toFixed(1)} kn`;
  $('vWind').textContent = `${(windVec.length() * 3.6).toFixed(0)} km/h`;
  const st = SEA_STATES[seaIndex];
  $('vWave').textContent = `${sampler.significantHeight(st.factor).toFixed(1)} m`;

  const euler = new THREE.Euler().setFromQuaternion(boat.quat, 'YXZ');
  const right = _v3a.set(1, 0, 0).applyQuaternion(boat.quat);
  const rollDeg = Math.asin(THREE.MathUtils.clamp(right.y, -1, 1)) * 180 / Math.PI;
  $('vRoll').textContent = `${rollDeg.toFixed(0)}°`;

  const fwd = _v3b.set(0, 0, 1).applyQuaternion(boat.quat);
  const headingDeg = (Math.atan2(fwd.x, fwd.z) * 180 / Math.PI + 360) % 360;
  needleEl.style.transform = `rotate(${headingDeg}deg)`;
  const windAngle = (Math.atan2(-windVec.x, -windVec.z) * 180 / Math.PI + 360) % 360;
  windArrowEl.style.transform = `rotate(${windAngle - headingDeg}deg)`;
  compassValEl.textContent = `HDG ${String(Math.round(headingDeg)).padStart(3, '0')}°`;

  fpsAcc += 1 / Math.max(dt, 1e-4); fpsCount++; fpsTimer += dt;
  if (fpsTimer > 0.5) {
    $('fps').textContent = `${Math.round(fpsAcc / fpsCount)} FPS · ${timeScale.toFixed(2)}×`;
    fpsAcc = 0; fpsCount = 0; fpsTimer = 0;
  }

  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) $('banner').classList.remove('show');
  }
}

/* ------------------------------------------------------------------ *
 *  主循环
 * ------------------------------------------------------------------ */
let oceanTime = 0;
let envTimer = 0;
let elapsed = 0;

function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;

  oceanTime += dt;

  // 输入 → 船
  if (started) {
    const thr = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
    const rud = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
    if (keys.Space) { boat.throttle = 0; boat.rudder = 0; boat.vel.multiplyScalar(1 - Math.min(0.6, dt * 2)); }
    else { boat.throttle = thr; boat.rudder = rud; }
  } else {
    boat.throttle = 0; boat.rudder = 0;
  }

  updateWind(elapsed);
  const info = updateDayNight(dt);

  // 物理
  boat.update(dt, oceanTime, SEA_STATES[seaIndex].factor, windVec);

  updateCamera(dt, elapsed);

  // 海面：跟随相机（世界坐标取整，减少顶点抖动）
  const c = camera.position;
  ocean.uniforms.uCenter.value.set(Math.round(c.x), Math.round(c.z));
  ocean.uniforms.uTime.value = oceanTime;

  // 尾迹与投影
  ocean.uniforms.uBoatPos.value.copy(boat.pos);
  ocean.uniforms.uBoatVel.value.copy(boat.vel);

  sky.mesh.position.copy(camera.position);

  spawnSpray(dt, oceanTime);
  updateSpray(dt, oceanTime);
  updateRain(dt, camera.position, SEA_STATES[seaIndex].rain > 0.5);
  rainLines.visible = SEA_STATES[seaIndex].rain > 0.5;
  rainLines.material.opacity = SEA_STATES[seaIndex].rain * 0.30;

  // 环境立方图（低频更新）
  envTimer += dt;
  if (envTimer > 0.12) {
    envTimer = 0;
    cubeCam.position.copy(boat.pos);
    cubeCam.update(renderer, scene);
  }

  updateHUD(dt, info);
  renderer.render(scene, camera);
}

setSeaState(1);
frame();

// 调试/二次开发入口
window.__nb = {
  scene, camera, renderer, boat, ocean, sky, sampler, setSeaState,
  get timeOfDay() { return timeOfDay; },
  set timeOfDay(v) { timeOfDay = ((v % 1) + 1) % 1; },
};
