import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { buildBridgeGeometry, flatMaterial } from '../utils/ProceduralGeometry.js';
import { islandTopHeight } from '../world/IslandGenerator.js';

const MAX_SPAN = 48;       // максимальная длина моста
const MAX_SLOPE = 0.75;    // |Δy| / горизонтальная дистанция

/** Placement + persistent bridges. A bridge merges the islands' drift groups. */
export class BridgeSystem {
  constructor(scene, physWorld, world, drift, player, inventory, hud, camera) {
    this.scene = scene;
    this.physWorld = physWorld;
    this.world = world;
    this.drift = drift;
    this.player = player;
    this.inventory = inventory;
    this.hud = hud;
    this.camera = camera;

    this.placing = false;
    this.bridges = [];
    this.ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();

    // preview line + target markers
    this.previewLine = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
      new THREE.LineBasicMaterial({ color: 0x69F0AE, transparent: true, opacity: 0.9 })
    );
    this.previewLine.visible = false;
    scene.add(this.previewLine);

    this.markerMat = new THREE.MeshBasicMaterial({
      color: 0x69F0AE, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthWrite: false
    });
    this.markers = [];
  }

  isBridged(a, b) {
    return this.bridges.some(br =>
      (br.a === a && br.b === b) || (br.a === b && br.b === a));
  }

  _validTarget(from, to) {
    if (!from || to === from || this.isBridged(from, to)) return false;
    const pa = from.root.position, pb = to.root.position;
    const dy = Math.abs(pb.y + to.topCenterY - (pa.y + from.topCenterY));
    const dh = Math.hypot(pb.x - pa.x, pb.z - pa.z) - from.radius - to.radius;
    if (dh <= 0) return dy < 4; // почти соприкасаются
    const span = Math.hypot(dh, dy);
    return span <= MAX_SPAN && dy / Math.max(dh, 0.001) <= MAX_SLOPE;
  }

  enterPlacement() {
    const from = this.player.currentIsland;
    if (!from) return;
    if (this.inventory.count('bridge') < 1) return;
    this.placing = true;
    this.hud.showHint('Выбери остров для моста · Esc — отмена');
    // подсветить валидные цели
    for (const isl of this.world.islands) {
      if (!this._validTarget(from, isl)) continue;
      const m = new THREE.Mesh(new THREE.RingGeometry(isl.radius * 0.55, isl.radius * 0.7, 28), this.markerMat);
      m.rotation.x = -Math.PI / 2;
      m.position.y = isl.topCenterY + 0.6;
      isl.root.add(m);
      this.markers.push({ mesh: m, island: isl });
    }
    if (!this.markers.length) {
      this.cancel();
      this.hud.toast('Рядом нет островов, до которых дотянется мост');
    }
  }

  cancel() {
    this.placing = false;
    this.previewLine.visible = false;
    for (const m of this.markers) m.island.root.remove(m.mesh);
    this.markers = [];
    this.hud.hideHint();
  }

  _islandUnderPointer(x, y) {
    this._ndc.set((x / window.innerWidth) * 2 - 1, -(y / window.innerHeight) * 2 + 1);
    this.ray.setFromCamera(this._ndc, this.camera);
    const meshes = this.world.islands.map(i => i.baseMesh);
    const hits = this.ray.intersectObjects(meshes, false);
    if (!hits.length) return null;
    return this.world.islands.find(i => i.baseMesh === hits[0].object) || null;
  }

  onHover(x, y) {
    if (!this.placing) return;
    const from = this.player.currentIsland;
    const target = this._islandUnderPointer(x, y);
    if (target && this._validTarget(from, target)) {
      const { a, b } = this._anchors(from, target);
      this.previewLine.geometry.setFromPoints([a, b]);
      this.previewLine.visible = true;
    } else {
      this.previewLine.visible = false;
    }
  }

  /** Returns true if the tap was consumed by placement mode. */
  onTap(x, y) {
    if (!this.placing) return false;
    const from = this.player.currentIsland;
    const target = this._islandUnderPointer(x, y);
    if (!target || !this._validTarget(from, target)) {
      this.hud.toast('Сюда мост не дотянется');
      return true;
    }
    if (!this.inventory.consume('bridge', 1)) { this.cancel(); return true; }
    this._build(from, target);
    this.cancel();
    this.hud.toast('🌉 Мост построен!');
    return true;
  }

  /** Anchor points on each island's rim, on the line between centers. */
  _anchors(a, b) {
    const pa = a.root.position, pb = b.root.position;
    const dir = new THREE.Vector3(pb.x - pa.x, 0, pb.z - pa.z).normalize();
    const la = dir.clone().multiplyScalar(a.radius * 0.72);
    const lb = dir.clone().multiplyScalar(-b.radius * 0.72);
    const ya = islandTopHeight(a, la.x, la.z) + 0.18;
    const yb = islandTopHeight(b, lb.x, lb.z) + 0.18;
    return {
      a: new THREE.Vector3(pa.x + la.x, pa.y + ya, pa.z + la.z),
      b: new THREE.Vector3(pb.x + lb.x, pb.y + yb, pb.z + lb.z),
      localA: new THREE.Vector3(la.x, ya, la.z),
      localB: new THREE.Vector3(lb.x, yb, lb.z)
    };
  }

  _build(a, b) {
    const anch = this._anchors(a, b);
    const length = anch.a.distanceTo(anch.b);

    const mesh = new THREE.Mesh(buildBridgeGeometry(length), flatMaterial);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    const body = new CANNON.Body({ type: CANNON.Body.KINEMATIC });
    body.addShape(new CANNON.Box(new CANNON.Vec3(1.1, 0.1, length / 2)));
    body.collisionFilterGroup = 4;
    body.collisionFilterMask = 1;
    this.physWorld.addBody(body);
    this.world.bodyToIsland.set(body.id, a);

    const bridge = { a, b, mesh, body, localA: anch.localA, localB: anch.localB };
    this.bridges.push(bridge);
    this.drift.merge(a, b);
    this._placeBridge(bridge);
  }

  _placeBridge(br) {
    const pa = br.a.root.position, pb = br.b.root.position;
    const A = new THREE.Vector3().addVectors(pa, br.localA);
    const B = new THREE.Vector3().addVectors(pb, br.localB);
    br.mesh.position.lerpVectors(A, B, 0.5);
    br.mesh.lookAt(B);
    br.body.position.set(br.mesh.position.x, br.mesh.position.y, br.mesh.position.z);
    br.body.quaternion.set(
      br.mesh.quaternion.x, br.mesh.quaternion.y, br.mesh.quaternion.z, br.mesh.quaternion.w);
    const g = br.a.driftGroup;
    br.body.velocity.set(g.vel.x, 0, g.vel.y);
  }

  update() {
    for (const br of this.bridges) this._placeBridge(br);
    if (this.placing) {
      // лёгкая пульсация маркеров
      const s = 1 + Math.sin(performance.now() * 0.005) * 0.06;
      for (const m of this.markers) m.mesh.scale.setScalar(s);
      // отмена, если игрок спрыгнул с острова на другой
      const from = this.player.currentIsland;
      if (this.markers.length && !this._validTarget(from, this.markers[0].island) &&
          !this.markers.some(m => this._validTarget(from, m.island))) {
        this.cancel();
      }
    }
  }

  /** Debug: автоматически построить мост к ближайшей валидной цели. */
  debugAuto() {
    const from = this.player.currentIsland;
    if (!from) return null;
    let best = null, bestD = Infinity;
    for (const isl of this.world.islands) {
      if (!this._validTarget(from, isl)) continue;
      const d = isl.root.position.distanceTo(from.root.position);
      if (d < bestD) { bestD = d; best = isl; }
    }
    if (!best) return null;
    this._build(from, best);
    return { from: from.id, to: best.id };
  }
}
