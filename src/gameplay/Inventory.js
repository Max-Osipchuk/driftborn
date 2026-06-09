export const ITEMS = {
  wood:   { name: 'Древесина', icon: '🌲', stack: 99, desc: 'Базовый ресурс. Растёт на деревьях.' },
  stone:  { name: 'Камень', icon: '🗿', stack: 99, desc: 'Добывается из валунов.' },
  axe:    { name: 'Топор', icon: '🪓', stack: 1, desc: 'Деревья дают ×2 древесины.' },
  bridge: { name: 'Мост', icon: '🌉', stack: 9, desc: 'Нажми, чтобы соединить два острова.' },
  torch:  { name: 'Факел', icon: '🔥', stack: 9, desc: 'Нажми, чтобы зажечь/погасить. Свет в ночи.' }
};

const SLOTS = 12;

export class Inventory {
  constructor() {
    this.slots = new Array(SLOTS).fill(null); // {id, count} | null
    this.onChange = null;
  }

  _notify() { if (this.onChange) this.onChange(this); }

  /** Adds count items; returns how many did NOT fit (0 = all added). */
  add(id, count = 1) {
    const def = ITEMS[id];
    let left = count;
    for (const s of this.slots) {
      if (left <= 0) break;
      if (s && s.id === id && s.count < def.stack) {
        const take = Math.min(def.stack - s.count, left);
        s.count += take; left -= take;
      }
    }
    for (let i = 0; i < this.slots.length && left > 0; i++) {
      if (!this.slots[i]) {
        const take = Math.min(def.stack, left);
        this.slots[i] = { id, count: take };
        left -= take;
      }
    }
    if (left < count) this._notify();
    return left;
  }

  count(id) {
    return this.slots.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0);
  }

  canAdd(id, count = 1) {
    const def = ITEMS[id];
    let space = 0;
    for (const s of this.slots) {
      if (!s) space += def.stack;
      else if (s.id === id) space += def.stack - s.count;
    }
    return space >= count;
  }

  /** Removes count items; returns true on success (no partial removal). */
  consume(id, count = 1) {
    if (this.count(id) < count) return false;
    let left = count;
    for (let i = this.slots.length - 1; i >= 0 && left > 0; i--) {
      const s = this.slots[i];
      if (!s || s.id !== id) continue;
      const take = Math.min(s.count, left);
      s.count -= take; left -= take;
      if (s.count <= 0) this.slots[i] = null;
    }
    this._notify();
    return true;
  }

  has(cost) {
    return Object.entries(cost).every(([id, n]) => this.count(id) >= n);
  }

  serialize() {
    return this.slots.map(s => (s ? `${s.id}x${s.count}` : null));
  }
}
