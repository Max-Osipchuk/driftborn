import { ITEMS } from '../gameplay/Inventory.js';
import { RECIPES } from '../gameplay/CraftingSystem.js';

/** All DOM UI: start screen, panels, inventory bar, craft modal, toasts. */
export class HUD {
  constructor(isMobile) {
    this.isMobile = isMobile;
    if (isMobile) document.body.classList.add('mobile');
    this._build();
    this.onSlotClick = null;
    this.onCraft = null;
    this.equippedSlots = new Set();
  }

  _el(tag, cls, parent, html) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html !== undefined) e.innerHTML = html;
    (parent || document.body).appendChild(e);
    return e;
  }

  _build() {
    // ── start screen ──
    this.start = this._el('div', 'start-screen');
    this._el('div', 'logo', this.start, 'DRIFTBORN');
    this._el('div', 'tagline', this.start,
      'Мир раскололся на тысячи парящих островов.<br>Собирай ресурсы, строй мосты и выживай среди дрейфующих небес.');
    this.playBtn = this._el('button', 'play-btn glass', this.start, '▶&nbsp; Играть');
    this.playBtn.id = 'play-btn';
    this._el('div', 'start-hint', this.start, this.isMobile
      ? 'Джойстик — движение · кнопка — прыжок · тап — добыча'
      : 'WASD — движение · Space — прыжок · ЛКМ — добыча и камера · колесо — зум');

    // ── HUD root ──
    this.hud = this._el('div', 'hud hidden');

    // top-left: minimap
    this.minimapPanel = this._el('div', 'panel glass minimap-panel', this.hud);
    this.minimapCanvas = this._el('canvas', '', this.minimapPanel);
    this.minimapCanvas.width = 150;
    this.minimapCanvas.height = 150;

    // top-right: clock + weather
    this.clockPanel = this._el('div', 'panel glass clock-panel', this.hud);
    this.clockTime = this._el('div', 'clock-time', this.clockPanel, '06:00 ☀️');
    this.clockWeather = this._el('div', 'clock-weather', this.clockPanel, 'Ясно');

    // bottom-center: inventory
    this.invBar = this._el('div', 'inventory glass', this.hud);
    this.slotEls = [];
    for (let i = 0; i < 12; i++) {
      const s = this._el('div', 'slot', this.invBar);
      s.dataset.i = i;
      s.addEventListener('click', () => this.onSlotClick && this.onSlotClick(i));
      s.addEventListener('mouseenter', (e) => this._slotTip(i, e));
      s.addEventListener('mouseleave', () => this.hideTooltip());
      this.slotEls.push(s);
    }

    // bottom-left: craft button
    this.craftBtn = this._el('button', 'craft-btn glass', this.hud, '🛠️ Крафт');
    this.craftBtn.addEventListener('click', () => this.toggleCraft(true));

    // craft modal
    this.modal = this._el('div', 'modal hidden');
    const panel = this._el('div', 'modal-panel glass', this.modal);
    const head = this._el('div', 'modal-head', panel, '<span>🛠️ Крафт</span>');
    const close = this._el('button', 'modal-close', head, '✕');
    close.addEventListener('click', () => this.toggleCraft(false));
    this.recipeList = this._el('div', 'recipes', panel);
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.toggleCraft(false);
    });

    // toasts, tooltip, hint, fade
    this.toasts = this._el('div', 'toasts');
    this.tooltip = this._el('div', 'tooltip hidden');
    this.hint = this._el('div', 'placement-hint glass hidden');
    this.fade = this._el('div', 'fade');

    // mobile controls
    this.joyZone = this._el('div', '', this.hud);
    this.joyZone.id = 'joystick-zone';
    this.jumpBtn = this._el('button', 'glass', this.hud, '⤴');
    this.jumpBtn.id = 'jump-btn';
  }

  showStart(onPlay) {
    this.playBtn.addEventListener('click', () => {
      this.start.classList.add('gone');
      this.hud.classList.remove('hidden');
      setTimeout(() => this.start.remove(), 700);
      onPlay();
    }, { once: true });
  }

  // ── inventory ──
  renderInventory(inv, equipped) {
    for (let i = 0; i < 12; i++) {
      const s = inv.slots[i];
      const el = this.slotEls[i];
      if (!s) {
        el.innerHTML = '';
        el.classList.remove('filled', 'equipped');
        continue;
      }
      const def = ITEMS[s.id];
      el.innerHTML = `<span class="icon">${def.icon}</span>` +
        (s.count > 1 ? `<span class="count">${s.count}</span>` : '');
      el.classList.add('filled');
      el.classList.toggle('equipped', !!(equipped && equipped.has(s.id)));
    }
    this.renderRecipes();
  }

  _slotTip(i, e) {
    const slot = this._lastInv && this._lastInv.slots[i];
    if (!slot) return;
    const def = ITEMS[slot.id];
    const r = e.target.getBoundingClientRect();
    this.showTooltip(r.left + r.width / 2, r.top - 6, `<b>${def.name}</b><br>${def.desc}`);
  }

  bindInventory(inv) {
    this._lastInv = inv;
  }

  // ── craft ──
  setCrafting(crafting, inventory) {
    this.crafting = crafting;
    this.inventory = inventory;
    this.renderRecipes();
  }

  renderRecipes() {
    if (!this.crafting || !this.recipeList) return;
    this.recipeList.innerHTML = '';
    for (const r of RECIPES) {
      const def = ITEMS[r.id];
      const row = this._el('div', 'recipe', this.recipeList);
      this._el('div', 'r-icon', row, def.icon);
      const info = this._el('div', 'r-info', row);
      this._el('div', 'r-name', info, def.name);
      this._el('div', 'r-hint', info, r.hint);
      const cost = this._el('div', 'r-cost', info);
      for (const [id, n] of Object.entries(r.cost)) {
        const have = this.inventory.count(id);
        this._el('span', 'chip ' + (have >= n ? 'ok' : 'no'), cost,
          `${ITEMS[id].icon} ${Math.min(have, n)}/${n}`);
      }
      const btn = this._el('button', 'r-btn', row, 'Создать');
      btn.disabled = !this.crafting.canCraft(r.id);
      btn.addEventListener('click', () => {
        if (this.onCraft) this.onCraft(r.id);
        this.renderRecipes();
      });
    }
  }

  toggleCraft(open) {
    this.modal.classList.toggle('hidden', !open);
    if (open) this.renderRecipes();
  }

  get craftOpen() { return !this.modal.classList.contains('hidden'); }

  // ── misc ──
  updateClock(d) {
    this.clockTime.textContent = `${d.clock} ${d.icon}`;
    this.clockWeather.textContent = `${d.weatherIcon} ${d.weather}`;
  }

  toast(text) {
    const t = this._el('div', 'toast glass', this.toasts, text);
    while (this.toasts.children.length > 3) this.toasts.firstChild.remove();
    setTimeout(() => t.remove(), 2700);
  }

  showTooltip(x, y, html) {
    this.tooltip.innerHTML = html;
    this.tooltip.style.left = x + 'px';
    this.tooltip.style.top = y + 'px';
    this.tooltip.classList.remove('hidden');
  }

  hideTooltip() { this.tooltip.classList.add('hidden'); }

  showHint(text) {
    this.hint.textContent = text;
    this.hint.classList.remove('hidden');
  }

  hideHint() { this.hint.classList.add('hidden'); }

  flashFade() {
    this.fade.classList.add('on');
    setTimeout(() => this.fade.classList.remove('on'), 450);
  }
}
