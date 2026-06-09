import { ITEMS } from './Inventory.js';

export const RECIPES = [
  { id: 'axe', cost: { wood: 3, stone: 1 }, hint: 'Деревья дают ×2 древесины' },
  { id: 'bridge', cost: { wood: 5 }, hint: 'Соединяет два острова' },
  { id: 'torch', cost: { wood: 2 }, hint: 'Освещает путь ночью' }
];

export class CraftingSystem {
  constructor(inventory, toast) {
    this.inventory = inventory;
    this.toast = toast;
  }

  canCraft(recipeId) {
    const r = RECIPES.find(x => x.id === recipeId);
    return r && this.inventory.has(r.cost);
  }

  craft(recipeId) {
    const r = RECIPES.find(x => x.id === recipeId);
    if (!r) return false;
    if (!this.inventory.has(r.cost)) {
      this.toast('Не хватает ресурсов');
      return false;
    }
    if (!this.inventory.canAdd(r.id, 1)) {
      this.toast('Инвентарь полон');
      return false;
    }
    for (const [id, n] of Object.entries(r.cost)) this.inventory.consume(id, n);
    this.inventory.add(r.id, 1);
    this.toast(`${ITEMS[r.id].icon} Создано: ${ITEMS[r.id].name}`);
    return true;
  }
}
