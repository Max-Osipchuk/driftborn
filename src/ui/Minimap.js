import { WORLD_RADIUS } from '../world/IslandGenerator.js';

const TIER_COLORS = { top: '#A5D6A7', mid: '#4CAF50', abyss: '#7E57C2' };

/** Top-down 2D map: islands as dots, bridges as lines, player as an arrow. */
export class Minimap {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.size = canvas.width;
  }

  draw(world, bridges, player, camYaw) {
    const ctx = this.ctx, S = this.size, half = S / 2;
    const k = (S / 2 - 8) / WORLD_RADIUS;

    ctx.clearRect(0, 0, S, S);

    // фон-круг
    ctx.beginPath();
    ctx.arc(half, half, half - 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 18, 40, 0.55)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const toMap = (x, z) => [half + x * k, half + z * k];

    // мосты
    ctx.strokeStyle = 'rgba(255, 224, 130, 0.9)';
    ctx.lineWidth = 1.5;
    for (const br of bridges) {
      const [ax, ay] = toMap(br.a.root.position.x, br.a.root.position.z);
      const [bx, by] = toMap(br.b.root.position.x, br.b.root.position.z);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }

    // острова (нижние ярусы рисуем первыми)
    const sorted = [...world.islands].sort((a, b) => a.tierY - b.tierY);
    for (const isl of sorted) {
      const [x, y] = toMap(isl.root.position.x, isl.root.position.z);
      const r = Math.max(2.5, isl.radius * k);
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = TIER_COLORS[isl.tier];
      ctx.globalAlpha = isl.tier === 'abyss' ? 0.65 : isl.tier === 'mid' ? 0.85 : 1;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (isl === player.currentIsland) {
        ctx.beginPath();
        ctx.arc(x, y, r + 2, 0, Math.PI * 2);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    }

    // игрок — стрелка по направлению камеры
    const [px, py] = toMap(player.position.x, player.position.z);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(-camYaw);
    ctx.beginPath();
    ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(0, 2.5); ctx.lineTo(-4, 5);
    ctx.closePath();
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.lineWidth = 1;
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
