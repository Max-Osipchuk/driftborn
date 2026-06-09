import * as THREE from 'three';

const HARVEST_RANGE = 9;
const RESPAWN_S = 60;

const YIELD = {
  tree: { id: 'wood', name: 'Дерево' },
  rock: { id: 'stone', name: 'Камень' }
};

/** Clickable trees/rocks: harvest → resource → 60s regrowth. */
export class ResourceSystem {
  constructor(world, scene, camera, inventory, hud, player) {
    this.world = world;
    this.scene = scene;
    this.camera = camera;
    this.inventory = inventory;
    this.hud = hud;
    this.player = player;
    this.time = 0;

    this.nodes = [];
    for (const isl of world.islands) this.nodes.push(...isl.nodes);

    this.ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._bursts = [];
    this._hoverCooldown = 0;
  }

  _aliveMeshes() {
    const out = [];
    for (const n of this.nodes) if (n.alive) out.push(n.mesh);
    return out;
  }

  _pick(x, y) {
    this._ndc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
    this.ray.setFromCamera(this._ndc, this.camera);
    const hits = this.ray.intersectObjects(this._aliveMeshes(), false);
    if (!hits.length) return null;
    return { node: hits[0].object.userData.node, point: hits[0].point };
  }

  /** Returns true if the click hit (and consumed) a resource. */
  onTap(x, y) {
    const hit = this._pick(x, y);
    if (!hit) return false;
    const dist = hit.point.distanceTo(this.player.position);
    if (dist > HARVEST_RANGE) {
      this.hud.toast('Слишком далеко — подойди ближе');
      return true;
    }
    this._harvest(hit.node, hit.point);
    return true;
  }

  _harvest(node, point) {
    const y = YIELD[node.type];
    const amount = node.type === 'tree' && this.inventory.count('axe') > 0 ? 2 : 1;
    const leftover = this.inventory.add(y.id, amount);
    const got = amount - leftover;
    if (got <= 0) {
      this.hud.toast('Инвентарь полон!');
      return;
    }
    node.alive = false;
    node.mesh.visible = false;
    node.respawnAt = this.time + RESPAWN_S;
    this.hud.toast(`+${got} ${node.type === 'tree' ? '🌲 Древесина' : '🗿 Камень'}`);
    this._spawnBurst(point, node.type === 'tree' ? 0x66BB6A : 0x90A4AE);
    this.hud.hideTooltip();
  }

  _spawnBurst(point, hex) {
    const n = 12;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(n * 3);
    const vel = [];
    for (let i = 0; i < n; i++) {
      pos[i * 3] = point.x; pos[i * 3 + 1] = point.y + 0.4; pos[i * 3 + 2] = point.z;
      vel.push(new THREE.Vector3(
        (Math.random() - 0.5) * 5, Math.random() * 5 + 1.5, (Math.random() - 0.5) * 5));
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: hex, size: 0.18, transparent: true, opacity: 1, depthWrite: false
    });
    const pts = new THREE.Points(geo, mat);
    this.scene.add(pts);
    this._bursts.push({ pts, vel, life: 0.6 });
  }

  onHover(x, y) {
    this._hoverCooldown -= 1;
    if (this._hoverCooldown > 0) return;
    this._hoverCooldown = 4; // every ~4 frames is plenty for a tooltip
    const hit = this._pick(x, y);
    if (!hit) { this.hud.hideTooltip(); return; }
    const y2 = YIELD[hit.node.type];
    const amount = hit.node.type === 'tree' && this.inventory.count('axe') > 0 ? 2 : 1;
    const near = hit.point.distanceTo(this.player.position) <= HARVEST_RANGE;
    this.hud.showTooltip(
      x, y,
      `${y2.name} · +${amount} ${hit.node.type === 'tree' ? '🌲' : '🗿'}` +
      (near ? '' : ' <span class="far">(далеко)</span>')
    );
  }

  update(dt) {
    this.time += dt;

    // regrowth with a small pop animation
    for (const n of this.nodes) {
      if (!n.alive && this.time >= n.respawnAt) {
        n.alive = true;
        n.mesh.visible = true;
        n.popT = 0;
      }
      if (n.popT >= 0) {
        n.popT += dt * 2.5;
        const s = n.popT >= 1 ? 1 : 1 - (1 - n.popT) ** 3;
        n.mesh.scale.setScalar(n.baseScale * s);
        if (n.popT >= 1) n.popT = -1;
      }
    }

    // particle bursts
    for (let i = this._bursts.length - 1; i >= 0; i--) {
      const b = this._bursts[i];
      b.life -= dt;
      const attr = b.pts.geometry.attributes.position;
      for (let j = 0; j < b.vel.length; j++) {
        b.vel[j].y -= 14 * dt;
        attr.array[j * 3] += b.vel[j].x * dt;
        attr.array[j * 3 + 1] += b.vel[j].y * dt;
        attr.array[j * 3 + 2] += b.vel[j].z * dt;
      }
      attr.needsUpdate = true;
      b.pts.material.opacity = Math.max(0, b.life / 0.6);
      if (b.life <= 0) {
        this.scene.remove(b.pts);
        b.pts.geometry.dispose();
        b.pts.material.dispose();
        this._bursts.splice(i, 1);
      }
    }
  }

  /** Debug helper for automated verification. */
  debugHarvestNearest() {
    let best = null, bestD = Infinity;
    const wp = new THREE.Vector3();
    for (const n of this.nodes) {
      if (!n.alive) continue;
      n.mesh.getWorldPosition(wp);
      const d = wp.distanceTo(this.player.position);
      if (d < bestD) { bestD = d; best = n; }
    }
    if (best) {
      best.mesh.getWorldPosition(wp);
      this._harvest(best, wp);
      return { type: best.type, dist: bestD };
    }
    return null;
  }
}
