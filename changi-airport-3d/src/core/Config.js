/**
 * Config.js — global constants for the Changi Airport 3D world.
 *
 * =====================================================================
 * COORDINATE SYSTEM  (Phase 00 deliverable)
 * =====================================================================
 *  Handedness ........ Three.js default right-handed, Y-up.
 *  +X  ............... East   (map east, 0 deg bearing)
 *  +Z  ............... South  (map south, 180 deg bearing)
 *  -Z  ............... North
 *  +Y  ............... Up
 *  Unit  ............. 1 world unit = 1 metre (real-world scale, no fudge factor)
 *
 *  The world origin (0,0,0) is the centre of the Jewel Changi Airport dome,
 *  which in the real world is approximately 1.3600 N / 103.9896 E.
 *  Everything else is positioned in metres relative to that anchor using
 *  `geo()` (lat/lon -> world) or the runway frame helpers in Layout.js.
 *
 *  Runway frame: Changi's three parallel runways are aligned 022/202 deg
 *  (true). Layout.js exposes `alongRunway()` / `acrossRunway()` so aprons,
 *  taxiways and piers stay parallel to the real runway geometry.
 *
 * =====================================================================
 * DATA PROVENANCE
 * =====================================================================
 *  VERIFIED (public sources: CAAS AIP, Wikipedia "Changi Airport" /
 *  "Infrastructure of Changi Airport", the site plan supplied with the
 *  brief, airport wayfinding maps):
 *    - 3 parallel runways, each 4,000 m x 60 m, headings 02L/20R, 02C/20C,
 *      02R/20L. 02R/20L lies 1.8 km east of 02C/20C (RSAF, Changi Air Base East).
 *    - Runway 02L/20R is west of the terminal cluster, 02C/20C is east of it.
 *    - Gate allocation: T1 = C/D, T2 = E/F, T3 = A/B, T4 = G.
 *    - T4 is physically separate and is NOT on the Skytrain; T1/T2/T3 are.
 *    - Jewel is landside, immediately adjacent to T1, linked to T2 and T3
 *      by covered walkways. Rain Vortex is ~40 m tall.
 *    - Jewel footprint is a 10-storey torus ~200 m across; ~137,000 m2 GFA.
 *    - Old control tower 80 m; new T5-era tower 110 m.
 *    - Skytrain connects T1 <-> T2 <-> T3, both airside and landside.
 *
 *  APPROXIMATE (documented as approximate, flagged in code with
 *  `APPROX:` comments — no invented "verified" claims):
 *    - Exact terminal centre coordinates, footprint dimensions and pier
 *      counts. Derived from the site plan supplied with the brief scaled
 *      against the known 4,000 m runway length.
 *    - Road centre-lines and the passenger coach network.
 *
 *  UNKNOWN / SIMPLIFIED:
 *    - Interior fit-out beyond the public halls modelled here.
 *    - Landside retail unit-by-unit layouts.
 */

export const METRES_PER_DEG_LAT = 110574;
const REF_LAT = 1.36;
export const METRES_PER_DEG_LON = 111320 * Math.cos((REF_LAT * Math.PI) / 180);

/** Geo anchor: world (0,0,0) == this lat/lon. Verified to ~100 m (airport ARP). */
export const ANCHOR = { lat: 1.36, lon: 103.9896 };

/** Convert WGS84 lat/lon to world XZ metres (east/north positive). */
export function geo(lat, lon, y = 0) {
  const x = (lon - ANCHOR.lon) * METRES_PER_DEG_LON;
  const z = -(lat - ANCHOR.lat) * METRES_PER_DEG_LAT;
  return { x, y, z };
}

export const DEG = Math.PI / 180;

/** Runway true heading (02/20). Verified. */
export const RUNWAY_HEADING_DEG = 22;

/**
 * Graphics presets. `LOW` is deliberately conservative so that iPhone Safari
 * never receives a preset its GPU cannot sustain.
 */
export const PRESETS = {
  LOW: {
    name: 'LOW',
    label: 'Low (Mobile)',
    pixelRatioCap: 1.5,
    dynamicResolution: true,
    minRenderScale: 0.62,
    shadowMapSize: 1024,
    shadowsEnabled: true,
    shadowCasters: 1, // only the most important zone casts shadows
    anisotropy: 2,
    reflectionProbeSize: 128,
    reflectionUpdateInterval: 4.0,
    waterfallSegments: 48,
    waterParticles: { droplets: 900, mist: 260, spray: 420 },
    particleScale: 0.7,
    treeCount: 420,
    lampCount: 60,
    pedestrianCount: 28,
    vehicleCount: 10,
    aircraftCount: 8,
    interiorDetail: 'core',
    drawDistance: 2200,
    fogDensity: 1.0,
    cloudLayers: 1,
    rainMax: 2200,
    postProcessing: false,
    envMapIntensity: 0.85,
    glassTransmission: false,
    interiorLights: false,
  },
  MEDIUM: {
    name: 'MEDIUM',
    label: 'Medium',
    pixelRatioCap: 2.0,
    dynamicResolution: true,
    minRenderScale: 0.75,
    shadowMapSize: 2048,
    shadowsEnabled: true,
    shadowCasters: 3,
    anisotropy: 4,
    reflectionProbeSize: 256,
    reflectionUpdateInterval: 2.0,
    waterfallSegments: 96,
    waterParticles: { droplets: 2600, mist: 700, spray: 1100 },
    particleScale: 1.0,
    treeCount: 900,
    lampCount: 140,
    pedestrianCount: 60,
    vehicleCount: 22,
    aircraftCount: 16,
    interiorDetail: 'standard',
    drawDistance: 3600,
    fogDensity: 1.0,
    cloudLayers: 2,
    rainMax: 6000,
    postProcessing: false,
    envMapIntensity: 1.0,
    glassTransmission: false,
    interiorLights: true,
  },
  HIGH: {
    name: 'HIGH',
    label: 'High (Desktop)',
    pixelRatioCap: 2.0,
    dynamicResolution: true,
    minRenderScale: 0.85,
    shadowMapSize: 4096,
    shadowsEnabled: true,
    shadowCasters: 3,
    anisotropy: 8,
    reflectionProbeSize: 512,
    reflectionUpdateInterval: 1.0,
    waterfallSegments: 160,
    waterParticles: { droplets: 7000, mist: 1800, spray: 3000 },
    particleScale: 1.35,
    treeCount: 1900,
    lampCount: 260,
    pedestrianCount: 120,
    vehicleCount: 40,
    aircraftCount: 24,
    interiorDetail: 'full',
    drawDistance: 5200,
    fogDensity: 1.0,
    cloudLayers: 3,
    rainMax: 12000,
    postProcessing: true,
    envMapIntensity: 1.15,
    glassTransmission: true,
    interiorLights: true,
  },
};

/**
 * Shared art-direction palette. Approximate values, chosen for a tropical
 * equatorial light response; not sampled from a spectrophotometer.
 */
export const PALETTE = {
  concreteLight: 0xb9b5ad,
  concreteMid: 0x8f8b84,
  concreteDark: 0x5d5a56,
  asphaltRunway: 0x2c2e31,
  asphaltRoad: 0x35383c,
  asphaltMarking: 0xe8e8e2,
  metalStructure: 0x9aa3ab,
  metalDark: 0x4c5259,
  terracotta: 0xb2714f,
  stonePale: 0xcfc8bb,
  glassTint: 0xa9c9d6,
  glassTintWarm: 0xd8c8a8,
  roofT1: 0x8e9a96,
  roofT2: 0xa8b2b8,
  roofT3: 0x9fb0b4,
  facadeT4: 0x7d7f82,
  grass: 0x4d6b3a,
  grassDry: 0x6b7a45,
  foliageDeep: 0x2f4a24,
  foliageMid: 0x41682f,
  foliageBright: 0x6d9440,
  palmTrunk: 0x6b5a45,
  water: 0x0e2a33,
  jewelFrame: 0xc9ced3,
  jewelRoofRing: 0xffdca8,
};

/** Time-of-day keyframes used by the DayNight system (24 h clock). */
export const TIME_KEYFRAMES = [
  // hour, sunColor, sunIntensity, skyTop, skyHorizon, groundTint, ambient, fogColor
  { h: 0, sun: 0x2a3f66, sunI: 0.0, top: 0x030812, hor: 0x0a1626, ground: 0x05080e, amb: 0.16, fog: 0x070d18 },
  { h: 5.0, sun: 0x33456e, sunI: 0.05, top: 0x060c1c, hor: 0x1a2338, ground: 0x080d18, amb: 0.2, fog: 0x0d1420 },
  { h: 6.4, sun: 0xff9d5c, sunI: 1.15, top: 0x2a3f6e, hor: 0xff9a63, ground: 0x3a3226, amb: 0.42, fog: 0x6b5a55 },
  { h: 7.6, sun: 0xffc48a, sunI: 2.3, top: 0x4b7fb5, hor: 0xd8c8b0, ground: 0x6b6250, amb: 0.62, fog: 0x9aa8b4 },
  { h: 11.0, sun: 0xfff6e6, sunI: 3.3, top: 0x2f74c0, hor: 0xa8cbe8, ground: 0x808078, amb: 0.85, fog: 0xaebfd0 },
  { h: 14.0, sun: 0xfff4e0, sunI: 3.2, top: 0x2b6cbd, hor: 0xa4c6e6, ground: 0x808078, amb: 0.84, fog: 0xa8bccf },
  { h: 17.6, sun: 0xffd7a0, sunI: 2.4, top: 0x3d6fae, hor: 0xd9bfa0, ground: 0x6e6650, amb: 0.66, fog: 0x9fb0bd },
  { h: 19.0, sun: 0xff8b4a, sunI: 1.25, top: 0x2a3d68, hor: 0xf08a4f, ground: 0x4a3c2c, amb: 0.48, fog: 0x74564f },
  { h: 20.1, sun: 0x8a6ea8, sunI: 0.35, top: 0x131f3a, hor: 0x4a3f5c, ground: 0x1d2130, amb: 0.32, fog: 0x2a3040 },
  { h: 21.0, sun: 0x2f3f66, sunI: 0.06, top: 0x060c1c, hor: 0x16203a, ground: 0x0a0f1a, amb: 0.22, fog: 0x121a28 },
  { h: 24.0, sun: 0x2a3f66, sunI: 0.0, top: 0x030812, hor: 0x0a1626, ground: 0x05080e, amb: 0.16, fog: 0x070d18 },
];

/** Mobile-safe defaults. */
export const IS_IOS =
  typeof navigator !== 'undefined' &&
  (/iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1));
