/**
 * UISystem.js — PHASE 09: interface & mobile controls.
 *
 * Builds a self-contained DOM overlay into #ui-root (no framework, no network
 * fonts) with: a menu drawer (camera / time / weather / graphics / audio /
 * movement), a mobile virtual joystick + on-screen D-pad, camera-switch and
 * run buttons, a return-to-start control and a live performance HUD.
 *
 * The UI never blocks the scene: the container is pointer-events:none and only
 * the individual controls opt in. All state changes are published on the bus;
 * nothing here reaches into a system directly.
 */

import { bus } from '../core/Events.js';
import { PRESETS, IS_IOS } from '../core/Config.js';
import { WEATHER_STATES } from '../systems/WeatherSystem.js';

const CSS = `
#ui-root { position: fixed; inset: 0; pointer-events: none; z-index: 20;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  color: #e6f0f8; -webkit-user-select: none; user-select: none; }
.cg-btn { pointer-events: auto; border: 1px solid rgba(150,190,220,.32); background: rgba(12,22,32,.62);
  color: #dceaf5; border-radius: 10px; padding: 8px 12px; font-size: 13px; cursor: pointer;
  backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); transition: background .15s, border-color .15s; }
.cg-btn:hover { background: rgba(24,42,58,.8); }
.cg-btn.active { background: rgba(52,132,170,.85); border-color: rgba(150,220,255,.7); color: #fff; }
.cg-menu-btn { position: absolute; top: calc(12px + env(safe-area-inset-top,0px)); left: 12px;
  display: flex; gap: 8px; }
.cg-panel { position: absolute; top: calc(60px + env(safe-area-inset-top,0px)); left: 12px; width: 288px;
  max-height: calc(100% - 96px); overflow-y: auto; -webkit-overflow-scrolling: touch;
  background: rgba(9,17,25,.86); border: 1px solid rgba(140,180,210,.22); border-radius: 14px;
  padding: 14px; pointer-events: auto; backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
  transform: translateX(-16px); opacity: 0; visibility: hidden; transition: opacity .2s, transform .2s, visibility .2s;
  box-shadow: 0 18px 50px rgba(0,0,0,.5); }
.cg-panel.open { transform: none; opacity: 1; visibility: visible; }
.cg-sec { margin-bottom: 14px; }
.cg-sec h3 { margin: 0 0 8px; font-size: 11px; letter-spacing: .16em; text-transform: uppercase; color: #7fa4bd; font-weight: 600; }
.cg-row { display: flex; gap: 6px; flex-wrap: wrap; }
.cg-row.col { flex-direction: column; }
.cg-input { width: 100%; }
.cg-slider { width: 100%; accent-color: #46a6c8; }
.cg-label { font-size: 12px; color: #9fb8ca; display: flex; justify-content: space-between; margin: 6px 0 2px; }
.cg-toggle { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #c9dbe8; cursor: pointer; }
.cg-hud { position: absolute; top: calc(12px + env(safe-area-inset-top,0px)); right: 12px;
  font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace; color: #a9e6c9;
  background: rgba(8,16,22,.62); border: 1px solid rgba(120,180,160,.22); border-radius: 8px;
  padding: 6px 9px; white-space: pre; text-align: right; }
.cg-stick { position: absolute; left: calc(22px + env(safe-area-inset-left,0px));
  bottom: calc(26px + env(safe-area-inset-bottom,0px)); width: 132px; height: 132px; border-radius: 50%;
  background: radial-gradient(circle at 50% 50%, rgba(60,110,140,.28), rgba(12,22,32,.4));
  border: 1px solid rgba(150,200,230,.28); pointer-events: auto; touch-action: none; }
.cg-knob { position: absolute; left: 50%; top: 50%; width: 56px; height: 56px; margin: -28px 0 0 -28px;
  border-radius: 50%; background: rgba(140,205,235,.55); border: 1px solid rgba(220,245,255,.6); }
.cg-dpad { position: absolute; right: calc(22px + env(safe-area-inset-right,0px));
  bottom: calc(26px + env(safe-area-inset-bottom,0px)); width: 138px; height: 138px; pointer-events: none; }
.cg-dpad .cg-btn { position: absolute; width: 44px; height: 44px; padding: 0; display: flex; align-items: center;
  justify-content: center; font-size: 16px; }
.cg-dpad .up { left: 47px; top: 0; } .cg-dpad .down { left: 47px; bottom: 0; }
.cg-dpad .left { left: 0; top: 47px; } .cg-dpad .right { right: 0; top: 47px; }
.cg-actions { position: absolute; left: 50%; transform: translateX(-50%);
  bottom: calc(26px + env(safe-area-inset-bottom,0px)); display: flex; gap: 8px; }
.cg-note { font-size: 11px; color: #7f97a8; line-height: 1.45; margin-top: 4px; }
`;

export class UISystem {
  constructor(opts = {}) {
    this.name = 'ui';
    this.opts = opts;
    this.perfVisible = true;
    this._hudTimer = 0;
    this._off = [];
  }

  init(engine) {
    this.engine = engine;
    const root = document.getElementById('ui-root');
    if (!root) return;
    this.root = root;

    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this._style = style;

    this._buildMenu(engine);
    this._buildHud(engine);
    if (engine.isMobile || IS_IOS) this._buildTouch(engine);
    else this._buildDesktopActions(engine);

    this._off = [
      bus.on('time:changed', (p) => this._syncTime(p)),
      bus.on('weather:changed', (p) => this._syncWeather(p)),
    ];
  }

  /* ---------------- menu drawer ---------------- */

  _buildMenu(engine) {
    const bar = el('div', 'cg-menu-btn');
    const menuBtn = el('button', 'cg-btn', '☰ Menu');
    menuBtn.addEventListener('click', () => this._togglePanel());
    bar.appendChild(menuBtn);
    this.root.appendChild(bar);

    const panel = el('div', 'cg-panel');
    this.panel = panel;

    /* camera */
    const camSec = section('Camera');
    this.camFirstBtn = el('button', 'cg-btn active', 'First Person');
    this.camThirdBtn = el('button', 'cg-btn', 'Third Person');
    this.camFirstBtn.addEventListener('click', () => this._setCamera('first'));
    this.camThirdBtn.addEventListener('click', () => this._setCamera('third'));
    camSec.appendChild(row(this.camFirstBtn, this.camThirdBtn));

    /* time */
    const timeSec = section('Time of Day');
    const timeLabel = el('div', 'cg-label');
    timeLabel.innerHTML = '<span>Hour</span><span id="cg-hour">11:00</span>';
    this.timeLabel = timeLabel.querySelector('#cg-hour');
    timeSec.appendChild(timeLabel);
    const timeRange = el('input', 'cg-slider');
    timeRange.type = 'range';
    timeRange.min = '0';
    timeRange.max = '24';
    timeRange.step = '0.1';
    timeRange.value = '11';
    timeRange.addEventListener('input', () => {
      this._autoToggle.checked = false;
      bus.emit('ui:auto', { auto: false });
      bus.emit('ui:time', { hour: Number(timeRange.value) });
      this._setTimeLabel(Number(timeRange.value));
    });
    this.timeRange = timeRange;
    timeSec.appendChild(timeRange);

    const autoRow = el('label', 'cg-toggle');
    const autoToggle = document.createElement('input');
    autoToggle.type = 'checkbox';
    autoToggle.checked = true;
    autoToggle.addEventListener('change', () => bus.emit('ui:auto', { auto: autoToggle.checked }));
    this._autoToggle = autoToggle;
    autoRow.appendChild(autoToggle);
    autoRow.appendChild(document.createTextNode('Automatic progression'));
    timeSec.appendChild(autoRow);

    const speedLabel = el('div', 'cg-label');
    speedLabel.innerHTML = '<span>Progression speed</span>';
    const speedRange = el('input', 'cg-slider');
    speedRange.type = 'range';
    speedRange.min = '0';
    speedRange.max = '1.5';
    speedRange.step = '0.05';
    speedRange.value = '0.15';
    speedRange.addEventListener('input', () => bus.emit('ui:speed', { speed: Number(speedRange.value) }));
    timeSec.appendChild(speedLabel);
    timeSec.appendChild(speedRange);

    /* weather */
    const weatherSec = section('Weather');
    const weatherRow = el('div', 'cg-row');
    this.weatherBtns = new Map();
    for (const key of Object.keys(WEATHER_STATES)) {
      const b = el('button', 'cg-btn', WEATHER_STATES[key].label);
      if (key === 'clear') b.classList.add('active');
      b.addEventListener('click', () => {
        this.weatherBtns.forEach((v, k) => v.classList.toggle('active', k === key));
        bus.emit('ui:weather', { state: key });
      });
      this.weatherBtns.set(key, b);
      weatherRow.appendChild(b);
    }
    weatherSec.appendChild(weatherRow);

    /* graphics */
    const gfxSec = section('Graphics');
    const gfxRow = el('div', 'cg-row');
    this.gfxBtns = new Map();
    for (const key of ['LOW', 'MEDIUM', 'HIGH']) {
      const b = el('button', 'cg-btn', PRESETS[key].label);
      if (key === engine.presetName) b.classList.add('active');
      b.addEventListener('click', () => {
        this.gfxBtns.forEach((v, k) => v.classList.toggle('active', k === key));
        bus.emit('ui:preset', { name: key });
      });
      this.gfxBtns.set(key, b);
      gfxRow.appendChild(b);
    }
    gfxSec.appendChild(gfxRow);
    gfxSec.appendChild(note('Changing quality rebuilds the world (tree & particle budgets are baked per preset).'));

    /* audio */
    const audioSec = section('Audio');
    const volLabel = el('div', 'cg-label');
    volLabel.innerHTML = '<span>Waterfall volume</span>';
    const volRange = el('input', 'cg-slider');
    volRange.type = 'range';
    volRange.min = '0';
    volRange.max = '1';
    volRange.step = '0.02';
    volRange.value = '0.6';
    volRange.addEventListener('input', () => {
      bus.emit('audio:enabled');
      bus.emit('audio:volume', { volume: Number(volRange.value) });
    });
    audioSec.appendChild(volLabel);
    audioSec.appendChild(volRange);
    audioSec.appendChild(note('Audio starts on first interaction (mobile autoplay policy).'));

    /* movement */
    const moveSec = section('Movement');
    const mvLabel = el('div', 'cg-label');
    mvLabel.innerHTML = '<span>Walk speed (m/s)</span>';
    const mvRange = el('input', 'cg-slider');
    mvRange.type = 'range';
    mvRange.min = '2';
    mvRange.max = '14';
    mvRange.step = '0.5';
    mvRange.value = '5';
    mvRange.addEventListener('input', () => bus.emit('ui:movespeed', { speed: Number(mvRange.value) }));
    moveSec.appendChild(mvLabel);
    moveSec.appendChild(mvRange);

    /* reset */
    const resetSec = section('Navigation');
    const resetBtn = el('button', 'cg-btn', '⟲ Return to start');
    resetBtn.addEventListener('click', () => {
      bus.emit('ui:resetview');
      this._togglePanel(false);
    });
    resetSec.appendChild(row(resetBtn));

    const perfRow = el('label', 'cg-toggle');
    const perfToggle = document.createElement('input');
    perfToggle.type = 'checkbox';
    perfToggle.checked = true;
    perfToggle.addEventListener('change', () => {
      this.perfVisible = perfToggle.checked;
      if (this.hud) this.hud.style.display = perfToggle.checked ? 'block' : 'none';
    });
    perfRow.appendChild(perfToggle);
    perfRow.appendChild(document.createTextNode('Show performance HUD'));
    resetSec.appendChild(perfRow);

    panel.appendChild(camSec);
    panel.appendChild(timeSec);
    panel.appendChild(weatherSec);
    panel.appendChild(gfxSec);
    panel.appendChild(audioSec);
    panel.appendChild(moveSec);
    panel.appendChild(resetSec);
    this.root.appendChild(panel);
  }

  _togglePanel(force) {
    const open = force != null ? force : !this.panel.classList.contains('open');
    this.panel.classList.toggle('open', open);
  }

  _setCamera(mode) {
    bus.emit('ui:camera', { mode });
    this.camFirstBtn.classList.toggle('active', mode === 'first');
    this.camThirdBtn.classList.toggle('active', mode === 'third');
  }

  _setTimeLabel(hour) {
    const h = Math.floor(hour) % 24;
    const m = Math.floor((hour - Math.floor(hour)) * 60);
    if (this.timeLabel) {
      this.timeLabel.textContent = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
  }

  /* ---------------- performance HUD ---------------- */

  _buildHud(engine) {
    const hud = el('div', 'cg-hud');
    hud.textContent = 'booting…';
    this.hud = hud;
    this.root.appendChild(hud);
  }

  /* ---------------- touch controls ---------------- */

  _buildTouch(engine) {
    // Virtual joystick.
    const stick = el('div', 'cg-stick');
    const knob = el('div', 'cg-knob');
    stick.appendChild(knob);
    this.root.appendChild(stick);

    const centre = () => {
      const r = stick.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, radius: r.width / 2 };
    };
    let active = false;
    const update = (cx, cy) => {
      const c = centre();
      let dx = cx - c.x;
      let dy = cy - c.y;
      const len = Math.hypot(dx, dy);
      const max = c.radius;
      if (len > max) {
        dx = (dx / len) * max;
        dy = (dy / len) * max;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      bus.emit('input:move', { x: dx / max, y: -dy / max });
    };
    stick.addEventListener('touchstart', (e) => {
      active = true;
      const t = e.changedTouches[0];
      update(t.clientX, t.clientY);
      e.preventDefault();
      e.stopPropagation();
      bus.emit('audio:enabled');
    }, { passive: false });
    stick.addEventListener('touchmove', (e) => {
      if (!active) return;
      const t = e.changedTouches[0];
      update(t.clientX, t.clientY);
      e.preventDefault();
      e.stopPropagation();
    }, { passive: false });
    const end = (e) => {
      active = false;
      knob.style.transform = '';
      bus.emit('input:move', { x: 0, y: 0 });
      if (e) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    stick.addEventListener('touchend', end, { passive: false });
    stick.addEventListener('touchcancel', end, { passive: false });

    // On-screen D-pad (redundant movement buttons).
    const dpad = el('div', 'cg-dpad');
    const dirs = [
      ['up', '▲', 0, 1],
      ['down', '▼', 0, -1],
      ['left', '◀', -1, 0],
      ['right', '▶', 1, 0],
    ];
    for (const [cls, glyph, x, y] of dirs) {
      const b = el('button', `cg-btn ${cls}`, glyph);
      const press = (e) => {
        bus.emit('input:move', { x, y });
        e.preventDefault();
        e.stopPropagation();
      };
      const release = (e) => {
        bus.emit('input:move', { x: 0, y: 0 });
        e.preventDefault();
        e.stopPropagation();
      };
      b.addEventListener('touchstart', press, { passive: false });
      b.addEventListener('touchend', release, { passive: false });
      b.addEventListener('touchcancel', release, { passive: false });
      dpad.appendChild(b);
    }
    this.root.appendChild(dpad);

    // Floating camera switch.
    const actions = el('div', 'cg-actions');
    const camBtn = el('button', 'cg-btn', '◉ Camera');
    camBtn.addEventListener('click', (e) => {
      bus.emit('ui:togglecamera');
      e.preventDefault();
      e.stopPropagation();
    });
    const runBtn = el('button', 'cg-btn', '⇧ Run');
    let running = false;
    runBtn.addEventListener('click', (e) => {
      running = !running;
      runBtn.classList.toggle('active', running);
      bus.emit('ui:movespeed', { speed: running ? 11 : 5 });
      e.preventDefault();
      e.stopPropagation();
    });
    actions.appendChild(camBtn);
    actions.appendChild(runBtn);
    this.root.appendChild(actions);
  }

  _buildDesktopActions() {
    const actions = el('div', 'cg-actions');
    const camBtn = el('button', 'cg-btn', '◉ Toggle view (C)');
    camBtn.addEventListener('click', () => bus.emit('ui:togglecamera'));
    actions.appendChild(camBtn);
    this.root.appendChild(actions);
    // Keyboard shortcut.
    this._onKey = (e) => {
      if (e.code === 'KeyC') bus.emit('ui:togglecamera');
      if (e.code === 'KeyM') this._togglePanel();
    };
    window.addEventListener('keydown', this._onKey);
  }

  /* ---------------- sync ---------------- */

  _syncTime(p) {
    if (!p) return;
    this._setTimeLabel(p.hour);
    if (this.timeRange && document.activeElement !== this.timeRange) {
      this.timeRange.value = String(p.hour);
    }
  }

  _syncWeather(p) {
    if (!p || !this.weatherBtns) return;
    this.weatherBtns.forEach((btn, key) => btn.classList.toggle('active', key === p.state));
  }

  update(dt) {
    this._hudTimer += dt;
    if (this._hudTimer < 0.5) return;
    this._hudTimer = 0;
    if (!this.perfVisible || !this.hud || !this.engine.perf) return;
    const s = this.engine.perf.stats();
    this.hud.textContent =
      `${s.fps.toFixed(0)} fps · ${s.ms.toFixed(1)} ms\n` +
      `${s.calls} calls · ${(s.triangles / 1000).toFixed(0)}k tris\n` +
      `${s.preset} · scale ${s.scale.toFixed(2)}`;
  }

  dispose() {
    this._off.forEach((fn) => fn());
    if (this._onKey) window.removeEventListener('keydown', this._onKey);
    if (this.root) this.root.innerHTML = '';
    if (this._style && this._style.parentNode) this._style.parentNode.removeChild(this._style);
  }
}

/* ---------------- tiny DOM helpers ---------------- */

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}

function section(title) {
  const s = el('div', 'cg-sec');
  const h = el('h3', null, title);
  s.appendChild(h);
  return s;
}

function row(...nodes) {
  const r = el('div', 'cg-row');
  for (const n of nodes) r.appendChild(n);
  return r;
}

function note(text) {
  return el('div', 'cg-note', text);
}
