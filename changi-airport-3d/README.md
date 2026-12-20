# Changi Airport 3D — Open World Experience

An interactive, browser-based 3D recreation of **Singapore Changi Airport** —
Terminals 1–4, Jewel Changi Airport and the HSBC Rain Vortex — built with
Three.js, WebGL and Vite. Runs on desktop (Chrome / Edge / Safari) and iPhone
Safari.

> **Architectural note.** Geometry is derived from public references (official
> photographs, the Changi site / level / section drawings, satellite imagery and
> open maps). Facts that are verified are encoded as such in
> `src/world/Layout.js`; anything approximate is labelled in the source so the
> two are never confused. The three parallel runways (4000 m × 60 m), gate
> letters, terminal pier arrangements, the Skytrain links (T1/T2/T3 only — never
> T4) and the ~40 m Rain Vortex height are all referenced values. Internals that
> no public reference describes are clearly marked approximations.

---

## Requirements

- **Node.js 18+** (tested on Node 20/22) and npm.
- A WebGL2-capable browser. A GPU is strongly recommended; the app also runs on
  a software rasteriser (used by the automated browser test).

## Install

```bash
cd changi-airport-3d
npm install
```

## Run (development)

```bash
npm run dev          # Vite dev server on http://localhost:5173 (LAN-exposed)
```

Open the printed URL. On an iPhone on the same network, open
`http://<your-machine-ip>:5173`.

## Build (production)

```bash
npm run build        # emits a static site into ./dist
npm run preview      # serves ./dist locally to verify the build
```

`dist/` is fully static — host it on any static host (Nginx, GitHub Pages,
Netlify, S3/CloudFront, …). No server-side runtime is required.

## Deploy

1. `npm run build`
2. Upload the contents of `dist/` to your static host.
3. Serve over **HTTPS** (required for pointer-lock / orientation APIs on iOS and
   for the service-worker-friendly caching many hosts add).
4. Set long cache headers on `dist/assets/*` (content-hashed) and a short one on
   `dist/index.html`.

---

## Controls

| Action | Desktop | Mobile |
| --- | --- | --- |
| Move | `W A S D` | virtual joystick |
| Look | mouse drag / pointer lock | touch-drag |
| Run | hold `Shift` | **Run** button |
| Camera mode | `C` | **Camera** button |
| Menu | `M` / on-screen button | on-screen button |

Public interiors (terminal halls, Jewel’s multi-level retail ring) are enterable.

## Project structure

```
src/
  core/       Engine, Systems, EventBus, Performance, Config
  materials/  Textures (procedural) + MaterialLibrary (PBR presets)
  world/      Layout (coordinates + verified facts), MeshBuilder, World
  systems/    SkySystem (day/night), RainVortex, Weather, AirportLife, Camera
  ui/         UISystem (menu, HUD, touch controls)
index.html    canvas + inline boot screen
tools/        smoke / geometry / browser test harnesses
```

## Graphics presets

Three presets are auto-selected by device tier and switchable from the menu:

- **LOW** — mobile / low-end (dual standard glass, reduced texture resolution).
- **MEDIUM** — balanced (default for unknown desktop).
- **HIGH** — desktop GPUs (transmission glass, higher texture resolution).

Switching presets rebuilds the preset-baked world and textures in place without
reloading the page, and preserves the player’s weather / time choices.

## Testing

```bash
npm run check        # structure (smoke) + geometry verification
npm run browser      # real headless-Chrome render + interaction test
```

`npm run browser` requires a Chrome binary; set `CHROME_PATH` to override the
bundled location. It boots the app, drives the menu, verifies the world and all
systems are live, audits memory across repeated preset rebuilds, and exercises
the iPhone (touch, WebGL context-loss, orientation) paths.

## License / attribution

Reference imagery and floor plans are used for architectural reconstruction only.
All code is original.
