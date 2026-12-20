/**
 * Layout.js — PHASE 00 deliverable: the geographic definition of the world.
 *
 * ============================ COORDINATE SYSTEM ============================
 *  +X = East, +Z = South, +Y = Up, 1 unit = 1 metre. Origin = Jewel centre.
 *
 *  The site is described in a **runway-relative frame** because that is how an
 *  airport is actually laid out: everything is parallel or perpendicular to the
 *  runways. Two orthonormal basis vectors define it:
 *
 *      ALONG  (+a) = 022 deg true  = NNE   (the runway direction you take off on)
 *      ACROSS (+p) = 112 deg true  = ESE   (outboard of the runways, to the right)
 *
 *  `place(a, p)` converts a runway-frame coordinate into world XZ. Working this
 *  way guarantees that piers, taxiways and aprons stay parallel to the real
 *  runways instead of being hand-rotated to roughly the right angle.
 *
 * ============================ VERIFIED FACTS ============================
 *  - Three parallel runways, 4,000 m x 60 m, headings 02L/20R, 02C/20C, 02R/20L.
 *  - 02L/20R is west of the terminal cluster; 02C/20C is east of it.
 *  - 02R/20L is 1.8 km east of 02C/20C (RSAF / Changi Air Base East).
 *  - Gate letters: T1 = C/D, T2 = E/F, T3 = A/B, T4 = G.
 *  - T1, T2, T3 are connected by the Skytrain; T4 is not (bus transfer only).
 *  - Jewel is landside, adjacent to T1, linked to T2 and T3 by covered walkways,
 *    in the root of the "U" that T1 and T2/T3 form around it.
 *  - Rain Vortex height ~40 m; Jewel is a ~10-storey torus ~200 m across.
 *
 * ============================ APPROXIMATE ============================
 *  Marked with `APPROX:` below. Terminal centre positions, footprint sizes and
 *  pier counts are scaled from the official-style site plan supplied with the
 *  brief and cross-checked against the 4,000 m runway length. They are
 *  dimensionally plausible and self-consistent, not survey-accurate.
 */

import * as THREE from 'three';
import { DEG, RUNWAY_HEADING_DEG, geo } from '../core/Config.js';

/* ------------------------------------------------------------------ */
/* runway frame                                                        */
/* ------------------------------------------------------------------ */

/** Unit vector pointing along the runway, towards the 02 threshold (NNE). */
export const ALONG = new THREE.Vector3(Math.sin(RUNWAY_HEADING_DEG * DEG), 0, -Math.cos(RUNWAY_HEADING_DEG * DEG));
/** Unit vector pointing across the runways, outboard to the ESE. */
export const ACROSS = new THREE.Vector3(Math.cos(RUNWAY_HEADING_DEG * DEG), 0, Math.sin(RUNWAY_HEADING_DEG * DEG));

/** Rotation (radians) that aligns a box's local +X with the runway direction. */
export const RUNWAY_ROT_Y = Math.atan2(-ALONG.z, ALONG.x);

/**
 * Convert a runway-frame coordinate to world space.
 * @param {number} a metres along the runway (negative = south-west)
 * @param {number} p metres across the runway (negative = west of the terminal core)
 * @param {number} [y] height above ground
 */
export function place(a, p = 0, y = 0) {
  return new THREE.Vector3(a * ALONG.x + p * ACROSS.x, y, a * ALONG.z + p * ACROSS.z);
}

/** Inverse of `place()` — world XZ back to runway-frame (a, p). */
export function unplace(x, z) {
  return { a: x * ALONG.x + z * ALONG.z, p: x * ACROSS.x + z * ACROSS.z };
}

/* ------------------------------------------------------------------ */
/* runways                                                             */
/* ------------------------------------------------------------------ */

/** All three runways are 4,000 m x 60 m (verified). */
export const RUNWAYS = [
  {
    id: '02L/20R',
    label: '02L / 20R',
    a: 0,
    p: -1000,
    length: 4000,
    width: 60,
    verified: true,
    note: 'Primary western runway. Displaced threshold on 20R (740 m) — APPROX modelled as a blunt end.',
  },
  {
    id: '02C/20C',
    label: '02C / 20C',
    a: 0,
    p: 1000,
    length: 4000,
    width: 60,
    verified: true,
    note: 'Opened for commercial use 2023. East of the terminals.',
  },
  {
    id: '02R/20L',
    label: '02R / 20L',
    a: 250,
    p: 2800,
    length: 4000,
    width: 60,
    verified: true,
    note: '1.8 km east of 02C/20C. RSAF Changi Air Base (East).',
  },
];

/* ------------------------------------------------------------------ */
/* taxiways                                                            */
/* ------------------------------------------------------------------ */

/** APPROX: parallel taxiways and apron links, drawn parallel to the runways. */
export const TAXIWAYS = [
  // Long parallel taxiway between T1 and runway 02L/20R.
  { a: 0, p: -862, length: 4600, width: 44, style: 'parallel' },
  // Long parallel taxiway east of T2/T3/T4, west of runway 02C/20C.
  { a: -100, p: 905, length: 4600, width: 48, style: 'parallel' },
  // Cross links into the T1 apron.
  { a: -220, p: -690, length: 300, width: 36, style: 'link', rot: 90 },
  { a: 210, p: -690, length: 300, width: 36, style: 'link', rot: 90 },
  // Cross links into the T2 / T3 aprons.
  { a: -600, p: 780, length: 300, width: 38, style: 'link', rot: 90 },
  { a: -100, p: 780, length: 300, width: 38, style: 'link', rot: 90 },
  { a: 240, p: 790, length: 300, width: 38, style: 'link', rot: 90 },
  { a: 660, p: 790, length: 300, width: 38, style: 'link', rot: 90 },
  // Cross links into the T4 apron.
  { a: -1750, p: 850, length: 280, width: 38, style: 'link', rot: 90 },
  // Runway 02C/20C holding bays.
  { a: 1900, p: 700, length: 260, width: 34, style: 'link', rot: 90 },
  { a: -1900, p: 700, length: 260, width: 34, style: 'link', rot: 90 },
];

/* ------------------------------------------------------------------ */
/* aprons (aircraft hardstanding)                                      */
/* ------------------------------------------------------------------ */

/** APPROX: stand layouts sized to accept Code E/F (A380-capable) aircraft. */
export const APRONS = [
  { id: 'T1', a: 0, p: -650, along: 620, across: 300, stands: 14 },
  { id: 'T2', a: -350, p: 680, along: 700, across: 300, stands: 16 },
  { id: 'T3', a: 450, p: 700, along: 760, across: 320, stands: 18 },
  { id: 'T4', a: -1750, p: 780, along: 620, across: 240, stands: 12 },
  { id: 'CARGO', a: 2100, p: -250, along: 900, across: 420, stands: 10, cargo: true },
];

/* ------------------------------------------------------------------ */
/* terminals                                                           */
/* ------------------------------------------------------------------ */

/**
 * Terminal definitions.
 *
 * Each terminal carries an architectural profile so that the four buildings
 * have genuinely different silhouettes (a hard requirement of the brief):
 *
 *  T1  — 1981. Low, deep building under a cluster of pale pitched roof shells
 *        with north-facing rooflights. Renovated 2019 with a faceted glass
 *        curtain wall and a garden-court between the two piers.
 *  T2  — 1990. Deep plan with a single vast barrel-vaulted roof and a central
 *        glazed "courtyard" slot. Renovated 2023 (Wonderfall). Viewed as the
 *        more closed, horizontal volume of the three.
 *  T3  — 2008. The longest building, under a repeated sawtooth / butterfly roof
 *        section that gives a strong serrated roofline, with a tall central
 *        grand hall. Two long piers, A and B.
 *  T4  — 2017. Compact and self-contained, with a curved perimeter and a
 *        vertical aluminium louvre screen ("the petal") over a glazed base.
 *        Single linear pier. NOT on the Skytrain.
 */
export const TERMINALS = [
  {
    id: 'T1',
    name: 'Terminal 1',
    gates: 'C · D',
    a: 0,
    p: -380,
    along: 360,
    across: 190,
    height: 24,
    roof: 'shell',
    roofPitch: 7,
    piers: [
      { a: -110, length: 250, width: 34 },
      { a: 110, length: 250, width: 34 },
    ],
    pierDir: -1, // piers extend towards -p (airside, west)
    skytrain: true,
    entryP: -285, // landside face (faces Jewel)
    profile: 'T1',
    note: 'APPROX footprint. Renovated 2019 faceted glass frontage facing Jewel.',
  },
  {
    id: 'T2',
    name: 'Terminal 2',
    gates: 'E · F',
    a: -350,
    p: 420,
    along: 340,
    across: 180,
    height: 27,
    roof: 'barrel',
    roofPitch: 0,
    piers: [
      { a: -110, length: 260, width: 34 },
      { a: 110, length: 260, width: 34 },
    ],
    pierDir: 1, // piers extend towards +p (airside, east)
    skytrain: true,
    entryP: 330,
    profile: 'T2',
    note: 'APPROX footprint. Single deep barrel vault; 2023 renovation added the Wonderfall.',
  },
  {
    id: 'T3',
    name: 'Terminal 3',
    gates: 'A · B',
    a: 450,
    p: 420,
    along: 400,
    across: 200,
    height: 30,
    roof: 'sawtooth',
    roofPitch: 12,
    piers: [
      { a: -150, length: 300, width: 36 },
      { a: 150, length: 300, width: 36 },
    ],
    pierDir: 1,
    skytrain: true,
    entryP: 320,
    profile: 'T3',
    note: 'APPROX footprint. Longest building; serrated butterfly roof with deep rooflights.',
  },
  {
    id: 'T4',
    name: 'Terminal 4',
    gates: 'G',
    a: -1750,
    p: 560,
    along: 330,
    across: 190,
    height: 26,
    roof: 'curvedPetal',
    roofPitch: 0,
    piers: [{ a: 0, length: 250, width: 34 }],
    pierDir: 1,
    skytrain: false,
    entryP: 465,
    profile: 'T4',
    note: 'APPROX footprint. Separate building, bus transfer only, no Skytrain.',
  },
];

/* ------------------------------------------------------------------ */
/* Jewel Changi Airport                                                */
/* ------------------------------------------------------------------ */

export const JEWEL = {
  id: 'JEWEL',
  a: 0,
  p: 0,
  // APPROX: the dome is a ~200 m inverted torus, highest point ~45 m.
  radiusOuter: 108,
  radiusInner: 26, // the oculus / roof ring opening above the Rain Vortex
  height: 45,
  levels: 10,
  // VERIFIED ~40 m.
  vortexHeight: 40,
  vortexTopRadius: 9.5,
  vortexBottomRadius: 12.5,
  poolRadius: 42,
  vortexSpiralTurns: 0.55,
  structures: {
    forestValley: { a: -30, p: 0, radius: 96, tiers: 5 },
    canopyPark: { y: 42, radius: 88 },
    shiseidoValley: { a: 0, p: 0, radius: 100 },
  },
  links: {
    T1: { from: { a: 0, p: -288 }, to: { a: 0, p: -104 }, width: 14 },
    T2: { from: { a: -196, p: 118 }, to: { a: -350, p: 332 }, width: 14 },
    T3: { from: { a: 196, p: 118 }, to: { a: 420, p: 322 }, width: 14 },
  },
};

/* ------------------------------------------------------------------ */
/* landside road network                                               */
/* ------------------------------------------------------------------ */

/**
 * Roads are polylines in runway-frame space: [a, p, width, style].
 * `style`: motorway | kerbside | service | ramp
 *
 * APPROX: centre-lines are a plausible reconstruction of the landside core —
 * Airport Boulevard along the T1 kerbside, a ring around Jewel, and separate
 * kerbside roads for T2, T3 and T4 (T4 off the southern boulevard, consistent
 * with the bus-only transfer).
 */
export const ROADS = [
  {
    id: 'airport-boulevard',
    name: 'Airport Boulevard',
    style: 'motorway',
    width: 34,
    points: [
      [-3400, -300], [-2600, -297], [-1700, -292], [-900, -285],
      [-270, -276], [270, -276], [900, -285], [1700, -292],
      [2600, -297], [3400, -300],
    ],
  },
  {
    id: 'jewel-ring',
    name: 'Jewel Ring Road',
    style: 'kerbside',
    width: 26,
    closed: true,
    points: [
      [-232, -120], [-120, -232], [120, -232], [232, -120],
      [232, 120], [120, 232], [-120, 232], [-232, 120],
    ],
  },
  {
    id: 't1-kerbside',
    name: 'Terminal 1 Kerbside',
    style: 'kerbside',
    width: 24,
    points: [[-230, -262], [-80, -258], [80, -258], [230, -262]],
  },
  {
    id: 't2-kerbside',
    name: 'Terminal 2 Kerbside',
    style: 'kerbside',
    width: 24,
    points: [[-620, 238], [-480, 226], [-220, 226], [-80, 238]],
  },
  {
    id: 't2-ramp',
    name: 'Terminal 2 Ramp',
    style: 'ramp',
    width: 16,
    points: [[-232, -60], [-330, 60], [-520, 200], [-560, 236]],
  },
  {
    id: 't3-kerbside',
    name: 'Terminal 3 Kerbside',
    style: 'kerbside',
    width: 24,
    points: [[120, 238], [250, 226], [560, 226], [700, 238]],
  },
  {
    id: 't3-ramp',
    name: 'Terminal 3 Ramp',
    style: 'ramp',
    width: 16,
    points: [[120, 232], [200, 60], [330, 232], [360, 230]],
  },
  {
    id: 'jewel-approach',
    name: 'Jewel Approach',
    style: 'ramp',
    width: 18,
    points: [[-90, -258], [-90, -200], [-40, -175], [0, -150]],
  },
  {
    id: 't4-access',
    name: 'Terminal 4 Access Road',
    style: 'motorway',
    width: 28,
    points: [[-2600, -292], [-2400, -60], [-2100, 220], [-1750, 250], [-1300, 250], [-1000, 238]],
  },
  {
    id: 't4-kerbside',
    name: 'Terminal 4 Kerbside',
    style: 'kerbside',
    width: 22,
    points: [[-1990, 372], [-1850, 362], [-1650, 362], [-1510, 372]],
  },
  {
    id: 'cargo-road',
    name: 'Cargo Service Road',
    style: 'service',
    width: 20,
    points: [[2100, -470], [2100, -300], [1960, -140], [1700, -120], [1300, -120]],
  },
];

/** Multi-storey car parks + the Jewel car park. APPROX positions/capacities. */
export const PARKING = [
  { id: 'CP1', name: 'Terminal 1 Car Park', a: -520, p: -330, along: 190, across: 96, levels: 5 },
  { id: 'CP2', name: 'Terminal 2 Car Park', a: -880, p: 250, along: 180, across: 92, levels: 4 },
  { id: 'CP3', name: 'Terminal 3 Car Park', a: 300, p: 240, along: 190, across: 96, levels: 5 },
  { id: 'CP4', name: 'Terminal 4 Car Park', a: -1750, p: 400, along: 160, across: 84, levels: 3 },
  { id: 'CPJ', name: 'Jewel Car Park (B2-B5)', a: -150, p: 60, along: 130, across: 110, levels: 4, underground: true },
];

/* ------------------------------------------------------------------ */
/* air traffic control towers                                          */
/* ------------------------------------------------------------------ */

/**
 * Two towers are modelled: the historic 80 m tower serving T1-T3, and the
 * newer 110 m tower east of the terminals. Both heights are verified figures.
 */
export const TOWERS = [
  { id: 'ATC-OLD', height: 80, a: 760, p: -520, verified: true, note: 'Original 80 m control tower.' },
  { id: 'ATC-NEW', height: 110, a: 1500, p: 520, verified: true, note: 'New 110 m control tower.' },
];

/* ------------------------------------------------------------------ */
/* environment / terrain                                               */
/* ------------------------------------------------------------------ */

/**
 * Changi occupies the eastern tip of Singapore. Land is modelled as a rounded
 * island; sea lies beyond the quay wall on the north and east sides.
 * APPROX: coastline geometry, exact shoreline not surveyed.
 */
export const TERRAIN = {
  islandAlong: 8200,
  islandAcross: 6600,
  /** Sea level sits ~3 m below the apron so the quay wall reads as a seawall. */
  seaLevel: -3.0,
  quayHeight: 3.4,
  /** Centre offset of the island in runway-frame metres. */
  centre: { a: 0, p: 900 },
  /** Water bodies rendered as flat reflective planes. */
  seaExtent: 30000,
};

/** Sizes used by the skytrain guideway (elevated, level 3-ish). */
export const SKYTRAIN = {
  height: 9.5,
  width: 3.2,
  stations: [
    { a: 0, p: -300, id: 'T1' },
    { a: -196, p: 150, id: 'JEWEL' },
    { a: -350, p: 352, id: 'T2' },
    { a: 420, p: 340, id: 'T3' },
  ],
  /** Guideway legs: [fromStationId, toStationId, throughJewel?] */
  legs: [
    ['T1', 'JEWEL', false],
    ['JEWEL', 'T3', true],
    ['T3', 'T2', false],
    ['T2', 'JEWEL', true],
  ],
};

/* ------------------------------------------------------------------ */
/* helpers used by builders                                            */
/* ------------------------------------------------------------------ */

/** World-space position of a runway-frame point. */
export function wp(a, p, y = 0) {
  return place(a, p, y);
}

/** Apply the runway-aligned rotation to an object placed in the runway frame. */
export function orientToRunway(object3D) {
  object3D.rotation.y = RUNWAY_ROT_Y;
  return object3D;
}

/** Axis-aligned-in-runway-frame box geometry helper: extends along X = a. */
export function boxAlong(along, height, across, segments = 1) {
  return new THREE.BoxGeometry(along, height, across, segments, segments, segments);
}

/** Convert a verified lat/lon straight into world space (east/north frame). */
export function fromLatLon(lat, lon, y = 0) {
  return geo(lat, lon, y);
}

/** Summary used by the diagnostics HUD and the smoke test. */
export function layoutStats() {
  return {
    runways: RUNWAYS.length,
    taxiways: TAXIWAYS.length,
    aprons: APRONS.length,
    terminals: TERMINALS.length,
    roads: ROADS.length,
    parking: PARKING.length,
    towers: TOWERS.length,
  };
}
