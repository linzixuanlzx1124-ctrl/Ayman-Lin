/**
 * main.js — 整合层
 *  场景 / 光照 / 昼夜 / 环境反射 / 输入 / 浪花 / 雨 / HUD
 */

import * as THREE from 'three';
import { createSky, celestial, horizonColorJS } from './sky.js';
import { createOcean } from './ocean.js';
import { OceanSampler, SEA_STATES } from './waves.js';
import { createBoat, BoatPhysics } from './boat.js';

const DAY_LENGTH = 240;  // 一整天所需的实时秒数
const clamp = THREE.MathUtils.clamp;

/* ------------------------------------------------------------------ *
 *  渲染器 / 场景 / 相机
 * ------------------------------------------------------------------ */
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.getElementById('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x88a6c8, 0.00175);

const camera = new THREE.PerspectiveCamera(52, window.innerWidth / window.innerHeight, 0.5, 16000);
camera.position.set(0, 8, -22);

/* ------------------------------------------------------------------ *
 *  世界
 * ------------------------------------------------------------------ */
const sky = createSky();
sky.mesh.layers.enable(1);
scene.add(sky.mesh);

const ocean = createOcean();
scene.add(ocean.mesh);

const sampler = new OceanSampler();

const boatModel = createBoat();
scene.add(boatModel.group);
const boat = new BoatPhysics(boatModel);

/* ------------------------------------------------------------------ *
 *  光照
 * ------------------------------------------------------------------ */
const sunLight = new THREE.DirectionalLight(0xfff2e0, 3.0);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
{
  const sc = sunLight.shadow.camera;
  sc.near = 1; sc.far = 70;
  sc.left = -11; sc.right = 11; sc.top = 11; sc.bottom = -11;
  sc.updateProjectionMatrix();
}
sunLight.shadow.bias = -0.0006;
scene.add(sunLight);
scene.add(sunLight.target);

const moonLight = new THREE.DirectionalLight(0x93a8ff, 0.0);
scene.add(moonLight);

const hemi = new THREE.HemisphereLight(0xbcd6ff, 0x0a1a2a, 0.5);
scene.add(hemi);

const ambient = new THREE.AmbientLight(0xffffff, 0.12);
scene.add(ambient);

/* ------------------------------------------------------------------ *
 *  环境反射（仅渲染天空层）
 * ------------------------------------------------------------------ */
const cubeRT = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType });
const cubeCam = new THREE.CubeCamera(1, 6000, cubeRT);
cubeCam.layers.set(1);
scene.add(cubeCam);
scene.environment = cubeRT.texture;

/* ------------------------------------------------------------------ *
 *  浪花粒子
 * ------------------------------------------------------------------ */
const SPRAY_N = 460;
const sprayPos = new Float32Array(SPRAY_N * 3);
const sprayVel = new Float32Array(SPRAY_N * 3);
const sprayLife = new Float32Array(SPRAY_N);
const spraySize = new Float32Array(SPRAY_N);
const sprayAlpha = new Float32Array(SPRAY_N);
const sprayGeo = new THREE.BufferGeometry();
sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
sprayGeo.setAttribute('aLife', new THREE.BufferAttribute(sprayAlpha, 1));
sprayGeo.setAttribute('aSize', new THREE.BufferAttribute(spraySize, 1));
const sprayMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  vertexShader: /* glsl */ `
    attribute float aLife; attribute float aSize;
    varying float vLife;
    void main(){
      vLife = aLife;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = aSize * (260.0 / max(-mv.z, 1.0));
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: /* glsl */ `
    varying float vLife;
    void main(){
      vec2 c = gl_PointCoord - 0.5;
      float a = smoothstep(0.5, 0.08, length(c)) * clamp(vLife, 0.0, 1.0) * 0.85;
      if (a < 0.01) discard;
      gl_FragColor = vec4(0.93, 0.97, 1.0, a);
    }
  `,
});
const spray = new THREE.Points(sprayGeo, sprayMat);
spray.frustumCulled = false;
spray.renderOrder = 5;
scene.add(spray);

let sprayCursor = 0;
const _sp = new THREE.Vector3();
function spawnSpray(dt) {
  const spd = boat.speed();
  const rate = clamp((spd - 2.2) * 9.0, 0, 90) + clamp((seaFactor - 0.4) * 30, 0, 60);
  const n = Math.min(SPRAY_N, Math.floor(rate * dt + Math.random() * 2));
  boat.axes();
  const bow = _sp.copy(boat._fwd).multiplyScalar(4.0).add(boat.pos);
  for (let i = 0; i < n; i++) {
    const idx = sprayCursor = (sprayCursor + 1) % SPRAY_N;
    const sx = bow.x + (Math.random() - 0.5) * 6;
    const sz = bow.z + (Math.random() - 0.5) * 6;
    const h = sampler.sample(sx, sz, oceanTime, seaFactor, { y: 0 });
    sprayPos[idx * 3] = sx;
    sprayPos[idx * 3 + 1] = h.y + Math.random() * 0.4;
    sprayPos[idx * 3 + 2] = sz;
    const up = 2.5 + Math.random() * 4.5 * (0.6 + seaFactor);
    sprayVel[idx * 3] = (Math.random() - 0.5) * 4 - boat._fwd.x * spd * 0.3;
    sprayVel[idx * 3 + 1] = up;
    sprayVel[idx * 3 + 2] = (Math.random() - 0.5) * 4 - boat._fwd.z * spd * 0.3;
    sprayLife[idx] = 1;
    spraySize[idx] = 0.5 + Math.random() * 0.9;
  }
}
function updateSpray(dt) {
  for (let i = 0; i < SPRAY_N; i++) {
    if (sprayLife[i] <= 0) { sprayAlpha[i] = 0; continue; }
    sprayLife[i] -= dt * 0.9;
    sprayVel[i * 3 + 1] -= 9.8 * dt;
    sprayPos[i * 3] += sprayVel[i * 3] * dt;
    sprayPos[i * 3 + 1] += sprayVel[i * 3 + 1] * dt;
    sprayPos[i * 3 + 2] += sprayVel[i * 3 + 2] * dt;
    sprayAlpha[i] = Math.max(0, sprayLife[i]);
  }
  sprayGeo.attributes.position.needsUpdate = true;
  sprayGeo.attributes.aLife.needsUpdate = true;
  sprayGeo.attributes.aSize.needsUpdate = true;
}

/* ------------------------------------------------------------------ *
 *  雨
 * ------------------------------------------------------------------ */
const RAIN_N = 2200;
const rainPos = new Float32Array(RAIN_N * 2 * 3);
const rainVel = new Float32Array(RAIN_N);
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rainMat = new THREE.LineBasicMaterial({ color: 0xa9c0d6, transparent: true, opacity: 0.32, depthWrite: false });
const rain = new THREE.LineSegments(rainGeo, rainMat);
rain.frustumCulled = false;
scene.add(rain);
let rainOn = 0;

function seedRain() {
  for (let i = 0; i < RAIN_N; i++) {
    const x = (Math.random() - 0.5) * 160;
    const y = Math.random() * 90;
    const z = (Math.random() - 0.5) * 160;
    rainPos[i * 6] = x; rainPos[i * 6 + 1] = y; rainPos[i * 6 + 2] = z;
    rainPos[i * 6 + 3] = x; rainPos[i * 6 + 4] = y + 2.2; rainPos[i * 6 + 5] = z;
    rainVel[i] = 34 + Math.random() * 22;
  }
}
seedRain();

function updateRain(dt) {
  const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
  for (let i = 0; i < RAIN_N; i++) {
    const dy = rainVel[i] * dt;
    rainPos[i * 6] += 3.0 * dt;
    rainPos[i * 6 + 1] -= dy;
    rainPos[i * 6 + 3] += 3.0 * dt;
    rainPos[i * 6 + 4] -= dy;
    // 相对相机回收
    if (rainPos[i * 6 + 1] < cy - 15) {
      const x = cx + (Math.random() - 0.5) * 160;
      const z = cz + (Math.random() - 0.5) * 160;
      const y = cy + 55 + Math.random() * 35;
      rainPos[i * 6] = x; rainPos[i * 6 + 1] = y; rainPos[i * 6 + 2] = z;
      rainPos[i * 6 + 3] = x; rainPos[i * 6 + 4] = y + 2.2; rainPos[i * 6 + 5] = z;
    }
  }
  rainGeo.attributes.position.needsUpdate = true;
}

/* ------------------------------------------------------------------ *
 *  状态与海况
 * ------------------------------------------------------------------ */
let seaIndex = 1;
let seaFactor = SEA_STATES[seaIndex].factor;
let timeOfDay = 0.5;
let timeScale = 1;
let oceanTime = 0;
let elapsed = 0;
let running = false;

const wind = new THREE.Vector3(0, 0, 8);
const _wind = new THREE.Vector3();

function setSeaState(i) {
  seaIndex = clamp(i | 0, 0, SEA_STATES.length - 1);
  const s = SEA_STATES[seaIndex];
  seaFactor = s.factor;
  ocean.uniforms.uSea.value = s.factor;
  ocean.uniforms.uCloud.value = s.cloud;
  ocean.uniforms.uFogDensity.value = s.fog;
  scene.fog.density = s.fog;
  rainOn = s.rain;
  for (const el of document.querySelectorAll('[data-sea]')) {
    el.classList.toggle('active', +el.dataset.sea === seaIndex);
  }
  const b = document.getElementById('banner');
  if (b) {
    b.textContent = s.name;
    b.classList.add('show');
    clearTimeout(setSeaState._t);
    setSeaState._t = setTimeout(() => b.classList.remove('show'), 1600);
  }
  if (elSea) elSea.textContent = s.name;
}

function updateWind(t) {
  const base = SEA_STATES[seaIndex].wind * 0.514;  // kn → m/s
  const gust = 1 + 0.16 * Math.sin(t * 0.23) + 0.11 * Math.sin(t * 0.71 + 1.3) + 0.07 * Math.sin(t * 1.93 + 2.1);
  const dir = 0.6 + 0.25 * Math.sin(t * 0.037) + 0.12 * Math.sin(t * 0.11 + 2.0);
  _wind.set(Math.cos(dir), 0, Math.sin(dir)).multiplyScalar(base * gust);
  wind.lerp(_wind, 1 - Math.exp(-1.5 * lastDt));
}

/* ------------------------------------------------------------------ *
 *  昼夜
 * ------------------------------------------------------------------ */
const _fogCol = new THREE.Color();
const sunColLow = new THREE.Color(0xff8a3c);
const sunColHigh = new THREE.Color(0xfff3e2);

function updateDayNight(dt) {
  if (running) {
    timeOfDay = (timeOfDay + dt / DAY_LENGTH * timeScale) % 1;
  }
  const { sunDir, moonDir, day } = celestial(timeOfDay);

  sky.uniforms.uSunDir.value.copy(sunDir);
  sky.uniforms.uMoonDir.value.copy(moonDir);
  sky.uniforms.uDay.value = day;
  sky.uniforms.uTime.value = elapsed;
  sky.uniforms.uCloud.value = SEA_STATES[seaIndex].cloud;

  const o = ocean.uniforms;
  o.uSunDir.value.copy(sunDir);
  o.uMoonDir.value.copy(moonDir);
  o.uDay.value = day;
  o.uSunIntensity.value = 3.0 * clamp(sunDir.y * 3.0 + 0.15, 0.0, 1.0);
  o.uMoonIntensity.value = 0.32 * (1 - day) * clamp(-moonDir.y * 2.0, 0.0, 1.0);

  // 太阳色温
  const warm = clamp(1 - sunDir.y * 3.0, 0, 1);
  sunLight.color.copy(sunColHigh).lerp(sunColLow, warm);
  sunLight.intensity = 3.2 * THREE.MathUtils.smoothstep(sunDir.y, -0.06, 0.16);
  sunLight.position.copy(boat.pos).addScaledVector(sunDir, 40);
  sunLight.target.position.copy(boat.pos);
  sunLight.target.updateMatrixWorld();

  moonLight.intensity = 0.35 * (1 - day) * clamp(-moonDir.y * 2.0, 0, 1);
  moonLight.position.copy(boat.pos).addScaledVector(moonDir, 40);

  hemi.intensity = 0.15 + 0.55 * day;
  ambient.intensity = 0.05 + 0.13 * day;

  // 雾色随天光
  horizonColorJS(timeOfDay, _fogCol);
  ocean.uniforms.uFogColor.value.copy(_fogCol);
  scene.fog.color.copy(_fogCol);

  // 桅灯：日落点亮
  const lamp = 1 - THREE.MathUtils.smoothstep(sunDir.y, -0.04, 0.14);
  boat.setLamp(lamp * 15);

  return { sunDir, day };
}

/* ------------------------------------------------------------------ *
 *  相机
 * ------------------------------------------------------------------ */
let orbitYaw = 0, orbitPitch = 0.30, camDist = 20;
let camMode = 0;
const _desired = new THREE.Vector3();
const _look = new THREE.Vector3();

function boatYaw() {
  boat.axes();
  return Math.atan2(boat._fwd.x, boat._fwd.z);
}

function updateCamera(dt) {
  let yaw;
  if (camMode === 0) yaw = boatYaw() + Math.PI + orbitYaw;   // 追尾
  else if (camMode === 1) yaw = Math.PI * 0.5 + orbitYaw;    // 侧视
  else yaw = orbitYaw;                                       // 自由环绕
  const cp = Math.cos(orbitPitch), sp = Math.sin(orbitPitch);
  _desired.set(Math.sin(yaw) * cp, sp, Math.cos(yaw) * cp).multiplyScalar(camDist).add(boat.pos);
  _desired.y += 1.6;
  // 防止穿到水面以下
  const h = sampler.sample(_desired.x, _desired.z, oceanTime, seaFactor, { y: 0 }).y;
  if (_desired.y < h + 1.2) _desired.y = h + 1.2;

  const k = 1 - Math.exp(-7.0 * dt);
  camera.position.lerp(_desired, k);
  _look.copy(boat.pos); _look.y += 1.4;
  camera.lookAt(_look);
}

/* ------------------------------------------------------------------ *
 *  输入
 * ------------------------------------------------------------------ */
const keys = {};
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (k >= '1' && k <= '4') setSeaState(+k - 1);
  if (k === 'c') camMode = (camMode + 1) % 3;
  if (k === 'r') { boat.reset(); }
  if (k === 'h') document.getElementById('hud').classList.toggle('hidden');
  if (k === ',') timeScale = Math.max(0.25, timeScale / 2);
  if (k === '.') timeScale = Math.min(64, timeScale * 2);
  if (e.key === ' ') { boat.anchored = !boat.anchored; e.preventDefault(); }
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });

let dragging = false, lastX = 0, lastY = 0;
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
window.addEventListener('pointerup', () => { dragging = false; });
window.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  orbitYaw -= (e.clientX - lastX) * 0.006;
  orbitPitch = clamp(orbitPitch + (e.clientY - lastY) * 0.004, 0.02, 1.35);
  lastX = e.clientX; lastY = e.clientY;
});
canvas.addEventListener('wheel', (e) => {
  camDist = clamp(camDist + e.deltaY * 0.02, 8, 70);
  e.preventDefault();
}, { passive: false });

function applyInput(dt) {
  const tT = (keys['w'] ? 1 : 0) + (keys['s'] ? -0.35 : 0);
  const tR = (keys['a'] ? 1 : 0) + (keys['d'] ? -1 : 0);
  boat.throttle += (tT - boat.throttle) * Math.min(1, dt * 2.2);
  boat.rudder += (tR - boat.rudder) * Math.min(1, dt * 3.5);
  if (boat.anchored) boat.throttle *= 0.9;
}

/* ------------------------------------------------------------------ *
 *  HUD
 * ------------------------------------------------------------------ */
const elClock = document.getElementById('clock');
const elStage = document.getElementById('stage');
const elSpeed = document.getElementById('vSpeed');
const elWind = document.getElementById('vWind');
const elWave = document.getElementById('vWave');
const elRoll = document.getElementById('vRoll');
const elSea = document.getElementById('vSea');
const elFps = document.getElementById('fps');
const elNeedle = document.getElementById('compassNeedle');
let hudAcc = 0, fpsAcc = 0, fpsN = 0;

function stageName(sunDir) {
  const y = sunDir.y;
  const rising = timeOfDay < 0.5; // 0.5 之前太阳在升，之后在落
  if (y < -0.15) return '深夜 · NIGHT';
  if (y < -0.02) return rising ? '破晓 · DAWN' : '黄昏 · DUSK';
  if (y < 0.12) return rising ? '清晨 · MORNING' : '傍晚 · EVENING';
  if (y < 0.55) return rising ? '上午 · AM' : '午后 · PM';
  return '正午 · NOON';
}

function updateHUD(dt) {
  fpsAcc += dt; fpsN++;
  hudAcc += dt;
  if (fpsAcc > 0.5) { if (elFps) elFps.textContent = Math.round(fpsN / fpsAcc) + ' FPS'; fpsAcc = 0; fpsN = 0; }
  if (hudAcc < 0.12) return;
  hudAcc = 0;
  const { sunDir } = celestial(timeOfDay);
  const hours = timeOfDay * 24;
  const hh = Math.floor(hours), mm = Math.floor((hours % 1) * 60);
  if (elClock) elClock.textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  if (elStage) elStage.textContent = stageName(sunDir);
  const kn = boat.speed() * 1.94384;
  if (elSpeed) elSpeed.textContent = kn.toFixed(1) + ' kn';
  if (elWind) elWind.textContent = Math.round(wind.length() * 3.6) + ' km/h';
  if (elWave) elWave.textContent = sampler.significantHeight(seaFactor).toFixed(1) + ' m';
  // 横倾
  boat.axes();
  const right = boat._right;
  const roll = Math.atan2(right.y, Math.hypot(right.x, right.z)) * 180 / Math.PI;
  if (elRoll) elRoll.textContent = roll.toFixed(0) + '°';
  if (elNeedle) elNeedle.style.transform = `rotate(${(boatYaw() * 180 / Math.PI).toFixed(0)}deg)`;
}

/* ------------------------------------------------------------------ *
 *  起航
 * ------------------------------------------------------------------ */
const overlay = document.getElementById('overlay');
const startBtn = document.getElementById('startBtn');
for (const el of document.querySelectorAll('[data-sea]')) {
  el.addEventListener('click', () => setSeaState(+el.dataset.sea));
}
startBtn.addEventListener('click', () => {
  overlay.classList.add('gone');
  document.getElementById('hud').classList.remove('hidden');
  running = true;
});

/* ------------------------------------------------------------------ *
 *  主循环
 * ------------------------------------------------------------------ */
const clock = new THREE.Clock();
let lastDt = 1 / 60;
let envAcc = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, clock.getDelta());
  lastDt = dt;
  elapsed += dt;

  if (running) {
    updateWind(elapsed);
    applyInput(dt);
    oceanTime += dt;
    boat.update(dt, sampler, seaFactor, wind, oceanTime);
  }

  updateDayNight(dt);
  updateCamera(dt);

  // 水面 uniform
  const c = camera.position;
  ocean.uniforms.uTime.value = oceanTime;
  ocean.uniforms.uCenter.value.set(Math.round(c.x), Math.round(c.z));
  ocean.uniforms.uBoatPos.value.copy(boat.pos);
  ocean.uniforms.uBoatVel.value.copy(boat.vel);

  sky.mesh.position.copy(camera.position);

  spawnSpray(dt);
  updateSpray(dt);

  // 雨
  rain.visible = rainOn > 0.5;
  if (rain.visible) updateRain(dt);

  // 环境反射（低频）
  envAcc += dt;
  if (envAcc > 0.12) {
    envAcc = 0;
    cubeCam.position.copy(camera.position);
    cubeCam.update(renderer, scene);
  }

  updateHUD(dt);
  renderer.render(scene, camera);
}

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

setSeaState(seaIndex);
animate();

/* 调试入口 */
window.__nb = {
  scene, camera, renderer, boat, ocean, sky, sampler, setSeaState,
  get timeOfDay() { return timeOfDay; },
  set timeOfDay(v) { timeOfDay = ((v % 1) + 1) % 1; },
};
