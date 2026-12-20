/**
 * CameraSystem.js — PHASE 08: first-person + third-person control.
 *
 * One system owns both modes and blends between them, so switching never
 * teleports the view. Input sources are unified:
 *   - desktop: pointer-lock mouse look + WASD + Shift to run,
 *   - mobile : a virtual joystick / D-pad (from UISystem, via `input:move`),
 *              drag-to-look on the canvas, two-finger pinch to zoom.
 *
 * Ground is detected against the flat apron plane (y = 0) and horizontal
 * movement is blocked by the runway-frame collision rectangles in
 * `engine.world.colliders`. Third-person camera distance shortens when the
 * boom would pass through a solid volume.
 */

import * as THREE from 'three';
import { bus } from '../core/Events.js';
import { unplace, place, RUNWAY_ROT_Y } from '../world/Layout.js';

const EYE_HEIGHT = 1.72;
const PLAYER_RADIUS = 0.55;
const HEAD_HEIGHT = 1.6;

export class CameraSystem {
  constructor() {
    this.name = 'camera';
    this.mode = 'first';
    this.yaw = RUNWAY_ROT_Y + Math.PI * 0.5;
    this.pitch = -0.04;
    this.moveSpeed = 5.0;
    this.runSpeed = 10.0;
    this.lookSensitivity = 0.0022;
    this.touchLookSensitivity = 0.004;
    this.thirdDistance = 6.5;
    this._blend = 0; // 0 = first person, 1 = third person
    this._move = { x: 0, y: 0 };
    this._keys = new Set();
    this._pointers = new Map();
    this._pinch = 0;
    this._off = [];
  }

  init(engine) {
    this.engine = engine;
    this.player = new THREE.Vector3(0, 0, 46); // start on the Jewel plaza, facing T1
    this.yaw = Math.PI; // look north towards the terminals

    this.avatar = this._buildAvatar(engine.materials);
    this.avatar.visible = false;
    engine.scene.add(this.avatar);

    // --- keyboard ---
    this._onKeyDown = (e) => {
      this._keys.add(e.code);
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    };
    this._onKeyUp = (e) => this._keys.delete(e.code);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);

    // --- pointer lock (desktop) ---
    this._canvas = engine.canvas;
    this._onCanvasClick = () => {
      if (!engine.isMobile && document.pointerLockElement !== this._canvas) {
        // requestPointerLock returns a promise on modern Chrome/Safari and
        // rejects ("a user gesture is required") whenever the click is not
        // treated as a gesture — a rejection here must not surface as an
        // unhandled pagerejection, so it is always caught.
        try {
          const p = this._canvas.requestPointerLock?.();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (err) {
          /* pointer lock unavailable — drag-to-look fallback covers this */
        }
      }
      bus.emit('audio:enabled');
    };
    this._onMouseMove = (e) => {
      if (document.pointerLockElement === this._canvas) {
        this._look(e.movementX, e.movementY, this.lookSensitivity);
      } else if (this._dragging) {
        // Fallback for browsers/users that do not use pointer lock.
        this._look(e.clientX - this._dragX, e.clientY - this._dragY, this.lookSensitivity);
        this._dragX = e.clientX;
        this._dragY = e.clientY;
      }
    };
    this._onMouseDown = (e) => {
      if (e.button !== 0 || document.pointerLockElement === this._canvas) return;
      this._dragging = true;
      this._dragX = e.clientX;
      this._dragY = e.clientY;
    };
    this._onMouseUp = () => {
      this._dragging = false;
    };
    this._onWheel = (e) => {
      this.thirdDistance = THREE.MathUtils.clamp(this.thirdDistance + Math.sign(e.deltaY) * 0.6, 2.5, 16);
    };
    this._canvas.addEventListener('click', this._onCanvasClick);
    this._canvas.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    document.addEventListener('mousemove', this._onMouseMove);
    this._canvas.addEventListener('wheel', this._onWheel, { passive: true });

    // --- touch ---
    this._onTouchStartB = (e) => this._onTouchStart(e);
    this._onTouchMoveB = (e) => this._onTouchMove(e);
    this._onTouchEndB = (e) => this._onTouchEnd(e);
    this._canvas.addEventListener('touchstart', this._onTouchStartB, { passive: false });
    this._canvas.addEventListener('touchmove', this._onTouchMoveB, { passive: false });
    this._canvas.addEventListener('touchend', this._onTouchEndB, { passive: false });
    this._canvas.addEventListener('touchcancel', this._onTouchEndB, { passive: false });

    // --- bus inputs ---
    this._off = [
      bus.on('input:move', (p) => {
        if (p) this._move = { x: p.x || 0, y: p.y || 0 };
      }),
      bus.on('ui:camera', (p) => {
        if (p && p.mode) this.setMode(p.mode);
      }),
      bus.on('ui:togglecamera', () => this.setMode(this.mode === 'first' ? 'third' : 'first')),
      bus.on('ui:movespeed', (p) => {
        if (p && p.speed != null) this.moveSpeed = Math.max(1, Number(p.speed) || 5);
      }),
      bus.on('ui:resetview', () => this.resetView()),
    ];
  }

  _buildAvatar(mats) {
    const g = new THREE.Group();
    g.name = 'player-avatar';
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.32, 0.9, 4, 10), mats.get('cloth'));
    body.position.y = 0.95;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.22, 12, 10), mats.get('skin'));
    head.position.y = 1.62;
    g.add(body, head);
    return g;
  }

  resetView() {
    this.player.set(0, 0, 46);
    this.yaw = Math.PI;
    this.pitch = -0.04;
    this.thirdDistance = 6.5;
    this.mode = 'first';
  }

  setMode(mode) {
    this.mode = mode === 'third' ? 'third' : 'first';
  }

  /* ---------------- look / touch ---------------- */

  _look(dx, dy, sens) {
    this.yaw -= dx * sens;
    this.pitch -= dy * sens;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -1.35, 1.35);
  }

  _onTouchStart(e) {
    for (const t of e.changedTouches) {
      this._pointers.set(t.identifier, { x: t.clientX, y: t.clientY });
    }
    if (this._pointers.size === 2) {
      const [a, b] = [...this._pointers.values()];
      this._pinch = Math.hypot(a.x - b.x, a.y - b.y);
    }
    e.preventDefault();
    bus.emit('audio:enabled');
  }

  _onTouchMove(e) {
    const ids = [...e.changedTouches];
    if (ids.length === 1 && this._pointers.size === 1) {
      const t = ids[0];
      const p = this._pointers.get(t.identifier);
      if (p) {
        this._look(t.clientX - p.x, t.clientY - p.y, this.touchLookSensitivity * 1.6);
        p.x = t.clientX;
        p.y = t.clientY;
      }
    } else if (e.touches.length === 2) {
      const [a, b] = [...e.touches];
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (this._pinch) {
        this.thirdDistance = THREE.MathUtils.clamp(
          this.thirdDistance + (this._pinch - dist) * 0.02,
          2.5,
          16
        );
      }
      this._pinch = dist;
    }
    e.preventDefault();
  }

  _onTouchEnd(e) {
    for (const t of e.changedTouches) this._pointers.delete(t.identifier);
    if (this._pointers.size < 2) this._pinch = 0;
    e.preventDefault();
  }

  /* ---------------- collision ---------------- */

  /** Push a point out of any solid runway-frame rectangle it is inside. */
  _resolve(x, z, y) {
    const colliders = (this.engine.world && this.engine.world.colliders) || [];
    let { a, p } = unplace(x, z);
    let moved = false;
    for (const c of colliders) {
      if (y > c.y1 || y + EYE_HEIGHT < c.y0) continue;
      const da = a - c.a;
      const dp = p - c.p;
      const ox = c.halfAlong - Math.abs(da);
      const op = c.halfAcross - Math.abs(dp);
      if (ox > -PLAYER_RADIUS && op > -PLAYER_RADIUS) {
        const penA = ox + PLAYER_RADIUS;
        const penP = op + PLAYER_RADIUS;
        if (penA < penP) {
          a = c.a + Math.sign(da || 1) * (c.halfAlong + PLAYER_RADIUS);
        } else {
          p = c.p + Math.sign(dp || 1) * (c.halfAcross + PLAYER_RADIUS);
        }
        moved = true;
      }
    }
    if (!moved) return { x, z };
    const w = place(a, p, 0);
    return { x: w.x, z: w.z };
  }

  /** True when a straight XZ segment passes through a solid volume at height y. */
  _blocked(x0, z0, x1, z1, y) {
    const colliders = (this.engine.world && this.engine.world.colliders) || [];
    const steps = 10;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      const { a, p } = unplace(x, z);
      for (const c of colliders) {
        if (y > c.y1) continue;
        if (Math.abs(a - c.a) < c.halfAlong + 0.3 && Math.abs(p - c.p) < c.halfAcross + 0.3) return true;
      }
    }
    return false;
  }

  /* ---------------- update ---------------- */

  update(dt) {
    if (!this.engine) return;
    const cam = this.engine.camera;

    // Movement input: keyboard + virtual sticks.
    let fx = this._move.x;
    let fy = this._move.y;
    if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) fy += 1;
    if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) fy -= 1;
    if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) fx -= 1;
    if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) fx += 1;

    const mag = Math.hypot(fx, fy);
    if (mag > 1) {
      fx /= mag;
      fy /= mag;
    }

    const running = this._keys.has('ShiftLeft') || this._keys.has('ShiftRight');
    const speed = running ? this.runSpeed : this.moveSpeed;

    if (fx !== 0 || fy !== 0) {
      // Forward is where the camera looks, flattened to the ground plane.
      const sinY = Math.sin(this.yaw);
      const cosY = Math.cos(this.yaw);
      const fwdX = -sinY;
      const fwdZ = -cosY;
      const rightX = cosY;
      const rightZ = -sinY;
      const vx = (fwdX * fy + rightX * fx) * speed * dt;
      const vz = (fwdZ * fy + rightZ * fx) * speed * dt;

      let nx = this.player.x + vx;
      let nz = this.player.z + vz;
      const r = this._resolve(nx, nz, this.player.y);
      // If the direct move is fully blocked, try each axis separately so the
      // player slides along walls instead of sticking.
      if (r.x === nx && r.z === nz) {
        this.player.x = nx;
        this.player.z = nz;
      } else {
        const rx = this._resolve(this.player.x + vx, this.player.z, this.player.y);
        const rz = this._resolve(this.player.x, this.player.z + vz, this.player.y);
        this.player.x = rx.x;
        this.player.z = rz.z;
      }
    }

    // Ground detection (flat apron plane; the island surface sits at y = 0).
    this.player.y = 0;

    // Mode blend (smooth FP <-> TP transition).
    const targetBlend = this.mode === 'third' ? 1 : 0;
    this._blend += (targetBlend - this._blend) * Math.min(1, dt * 6);

    const headY = this.player.y + EYE_HEIGHT;
    const cp = Math.cos(this.pitch);
    const dirX = -Math.sin(this.yaw) * cp;
    const dirY = Math.sin(this.pitch);
    const dirZ = -Math.cos(this.yaw) * cp;

    // First-person eye position.
    const eyeX = this.player.x;
    const eyeY = headY;
    const eyeZ = this.player.z;

    // Third-person boom, shortened if it would clip a solid volume.
    let dist = this.thirdDistance;
    const wantX = eyeX - dirX * dist;
    const wantY = eyeY - dirY * dist + 0.6;
    const wantZ = eyeZ - dirZ * dist;
    if (this._blocked(eyeX, eyeZ, wantX, wantZ, wantY)) {
      for (let s = 0.9; s > 0.2; s -= 0.15) {
        const tx = eyeX - dirX * dist * s;
        const tz = eyeZ - dirZ * dist * s;
        if (!this._blocked(eyeX, eyeZ, tx, tz, wantY)) {
          dist *= s;
          break;
        }
      }
    }
    const tpX = eyeX - dirX * dist;
    const tpY = Math.max(1.2, eyeY - dirY * dist + 0.6);
    const tpZ = eyeZ - dirZ * dist;

    const b = this._blend;
    cam.position.set(
      eyeX + (tpX - eyeX) * b,
      eyeY + (tpY - eyeY) * b,
      eyeZ + (tpZ - eyeZ) * b
    );
    cam.lookAt(
      eyeX + dirX * 20,
      eyeY + dirY * 20,
      eyeZ + dirZ * 20
    );

    // Avatar follows in third person.
    const showAvatar = b > 0.5;
    if (this.avatar) {
      this.avatar.visible = showAvatar;
      if (showAvatar) {
        this.avatar.position.set(this.player.x, this.player.y, this.player.z);
        this.avatar.rotation.y = this.yaw;
      }
    }
  }

  dispose() {
    this._off.forEach((fn) => fn());
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mouseup', this._onMouseUp);
    document.removeEventListener('mousemove', this._onMouseMove);
    if (this._canvas) {
      this._canvas.removeEventListener('click', this._onCanvasClick);
      this._canvas.removeEventListener('mousedown', this._onMouseDown);
      this._canvas.removeEventListener('wheel', this._onWheel);
      this._canvas.removeEventListener('touchstart', this._onTouchStartB);
      this._canvas.removeEventListener('touchmove', this._onTouchMoveB);
      this._canvas.removeEventListener('touchend', this._onTouchEndB);
      this._canvas.removeEventListener('touchcancel', this._onTouchEndB);
    }
    if (this.avatar) {
      this.avatar.traverse((o) => o.geometry && o.geometry.dispose());
      this.engine.scene.remove(this.avatar);
    }
  }
}
