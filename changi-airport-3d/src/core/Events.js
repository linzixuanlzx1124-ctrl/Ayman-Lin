/**
 * Events.js — minimal synchronous event bus.
 *
 * Systems are decoupled: nothing holds a direct reference to anything else,
 * they only share the bus. Handlers are copied before dispatch so that a
 * handler removing itself mid-emit cannot corrupt the iteration.
 */
export class EventBus {
  constructor() {
    /** @type {Map<string, Set<Function>>} */
    this._map = new Map();
  }

  on(type, fn) {
    let set = this._map.get(type);
    if (!set) {
      set = new Set();
      this._map.set(type, set);
    }
    set.add(fn);
    return () => this.off(type, fn);
  }

  once(type, fn) {
    const off = this.on(type, (payload) => {
      off();
      fn(payload);
    });
    return off;
  }

  off(type, fn) {
    const set = this._map.get(type);
    if (set) {
      set.delete(fn);
      if (set.size === 0) this._map.delete(type);
    }
  }

  emit(type, payload) {
    const set = this._map.get(type);
    if (!set || set.size === 0) return;
    for (const fn of Array.from(set)) {
      try {
        fn(payload);
      } catch (err) {
        // A throwing subscriber must never take down the render loop.
        console.error(`[events] handler for "${type}" threw`, err);
      }
    }
  }

  clear() {
    this._map.clear();
  }
}

/** Shared application bus. */
export const bus = new EventBus();
