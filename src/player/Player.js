import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { islandTopHeight } from '../world/IslandGenerator.js';

const SPEED = 9;
const JUMP_V = 11;
const JUMP_BOOST = 1.22;   // horizontal inertia kick when jumping
const RADIUS = 0.55;
const COYOTE = 0.12;
const KILL_Y = -95;

export class Player {
  constructor(physWorld, scene, world) {
    this.physWorld = physWorld;
    this.world = world; // { islands, spawnIsland, bodyToIsland }

    const spawn = world.spawnIsland;
    this.body = new CANNON.Body({
      mass: 5,
      shape: new CANNON.Sphere(RADIUS),
      fixedRotation: true,
      linearDamping: 0
    });
    this.body.collisionFilterGroup = 1;
    this.body.collisionFilterMask = 2 | 4; // islands + bridges
    this.body.allowSleep = false;
    this.body.position.set(
      spawn.root.position.x,
      spawn.root.position.y + spawn.topCenterY + 2.5,
      spawn.root.position.z
    );
    physWorld.addBody(this.body);

    this.grounded = false;
    this.groundTimer = 999;     // time since last grounded
    this.jumpCooldown = 0;
    this.groundVel = new CANNON.Vec3();
    this.currentIsland = spawn; // last island stood on
    this.torchOn = false;
    this.onRespawn = null;

    this._buildVisual(scene);

    this.torchLight = new THREE.PointLight(0xffb066, 0, 16, 1.6);
    this.torchLight.position.set(0.35, 1.5, 0.2);
    this.visual.add(this.torchLight);

    this.walkPhase = 0;
  }

  _buildVisual(scene) {
    this.visual = new THREE.Group();
    const mat = (hex) => new THREE.MeshLambertMaterial({ color: hex });
    const box = (w, h, d, hex, x, y, z) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(hex));
      m.position.set(x, y, z);
      m.castShadow = true;
      return m;
    };

    this.legL = box(0.16, 0.38, 0.18, 0x37474F, -0.11, 0.19, 0);
    this.legR = box(0.16, 0.38, 0.18, 0x37474F, 0.11, 0.19, 0);
    this.torso = box(0.44, 0.5, 0.26, 0x00897B, 0, 0.64, 0);
    const scarf = box(0.46, 0.09, 0.3, 0xFF7043, 0, 0.92, 0);
    this.scarfTail = box(0.12, 0.3, 0.04, 0xFF7043, -0.1, 0.78, -0.18);
    this.head = box(0.32, 0.3, 0.3, 0xFFCC80, 0, 1.13, 0);
    const hair = box(0.34, 0.1, 0.32, 0x4E342E, 0, 1.3, 0);
    const eyeL = box(0.04, 0.05, 0.02, 0x263238, -0.08, 1.14, 0.155);
    const eyeR = box(0.04, 0.05, 0.02, 0x263238, 0.08, 1.14, 0.155);

    this.visual.add(this.legL, this.legR, this.torso, scarf, this.scarfTail, this.head, hair, eyeL, eyeR);
    scene.add(this.visual);

    // blob shadow
    this.blob = new THREE.Mesh(
      new THREE.CircleGeometry(0.5, 18),
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false })
    );
    this.blob.rotation.x = -Math.PI / 2;
    scene.add(this.blob);

    this._downRay = new THREE.Raycaster();
    this._downRay.far = 30;
  }

  /** Called every frame BEFORE physics step. moveDir: world-space, |v|<=1. */
  update(dt, moveDir, wantJump) {
    this._lastArgs = { dt: +dt.toFixed(4), moveDir, wantJump, grounded: this.grounded };
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    const v = this.body.velocity;

    const gx = this.grounded ? this.groundVel.x : 0;
    const gz = this.grounded ? this.groundVel.z : 0;
    const tx = moveDir.x * SPEED + gx;
    const tz = moveDir.z * SPEED + gz;

    const accel = this.grounded ? 14 : 5;
    const k = 1 - Math.exp(-accel * dt);
    v.x += (tx - v.x) * k;
    v.z += (tz - v.z) * k;

    if (wantJump && this.groundTimer < COYOTE && this.jumpCooldown <= 0) {
      v.y = JUMP_V;
      // inertia: running jumps carry farther
      const h = Math.hypot(v.x - gx, v.z - gz);
      if (h > 1) {
        const cap = SPEED * 1.35;
        const nh = Math.min(h * JUMP_BOOST, cap);
        v.x = gx + ((v.x - gx) / h) * nh;
        v.z = gz + ((v.z - gz) / h) * nh;
      }
      this.grounded = false;
      this.groundTimer = COYOTE + 1;
      this.jumpCooldown = 0.25;
    }
  }

  /** Called every frame AFTER physics step. */
  postStep(dt, time) {
    // ground contact scan
    this.grounded = false;
    for (const c of this.physWorld.contacts) {
      let other = null, ny = 0;
      if (c.bi === this.body) { other = c.bj; ny = -c.ni.y; }
      else if (c.bj === this.body) { other = c.bi; ny = c.ni.y; }
      if (!other || ny < 0.45) continue;
      this.grounded = true;
      this.groundVel.copy(other.velocity);
      const isl = this.world.bodyToIsland.get(other.id);
      if (isl) this.currentIsland = isl.island || isl; // bridges map to an island
    }
    this.groundTimer = this.grounded ? 0 : this.groundTimer + dt;

    // fell into the void → respawn on nearest island
    if (this.body.position.y < KILL_Y) this.respawn();

    this._syncVisual(dt, time);
  }

  respawn() {
    const p = this.body.position;
    let best = this.currentIsland, bestD = Infinity;
    for (const isl of this.world.islands) {
      const d = Math.hypot(isl.body.position.x - p.x, isl.body.position.z - p.z)
        + Math.abs(isl.body.position.y - this.currentIsland.body.position.y) * 0.3;
      if (d < bestD) { bestD = d; best = isl; }
    }
    this.teleportTo(best);
    if (this.onRespawn) this.onRespawn(best);
  }

  teleportTo(island) {
    const o = island.root.position;
    this.body.position.set(o.x, o.y + island.topCenterY + 2.2, o.z);
    this.body.velocity.set(0, 0, 0);
    this.currentIsland = island;
  }

  _syncVisual(dt, time) {
    const p = this.body.position;
    this.visual.position.set(p.x, p.y - RADIUS, p.z);

    // face movement direction
    const vx = this.body.velocity.x - (this.grounded ? this.groundVel.x : 0);
    const vz = this.body.velocity.z - (this.grounded ? this.groundVel.z : 0);
    const speed = Math.hypot(vx, vz);
    if (speed > 0.6) {
      const target = Math.atan2(vx, vz);
      let d = target - this.visual.rotation.y;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      this.visual.rotation.y += d * Math.min(1, dt * 10);
    }

    // walk cycle / air pose
    if (this.grounded && speed > 0.5) {
      this.walkPhase += dt * (4 + speed * 1.1);
      const s = Math.sin(this.walkPhase * 2.2);
      this.legL.rotation.x = s * 0.7;
      this.legR.rotation.x = -s * 0.7;
      this.torso.position.y = 0.64 + Math.abs(Math.cos(this.walkPhase * 2.2)) * 0.03;
    } else if (!this.grounded) {
      this.legL.rotation.x += (-0.5 - this.legL.rotation.x) * dt * 8;
      this.legR.rotation.x += (0.35 - this.legR.rotation.x) * dt * 8;
    } else {
      this.legL.rotation.x *= 1 - Math.min(1, dt * 10);
      this.legR.rotation.x *= 1 - Math.min(1, dt * 10);
      this.torso.position.y = 0.64;
    }
    this.scarfTail.rotation.x = 0.3 + Math.sin(time * 3) * 0.15 + speed * 0.06;

    // blob shadow: project onto ground below
    let blobOk = false;
    this._downRay.set(new THREE.Vector3(p.x, p.y, p.z), new THREE.Vector3(0, -1, 0));
    const meshes = [];
    for (const isl of this.world.islands) {
      const dx = isl.body.position.x - p.x, dz = isl.body.position.z - p.z;
      if (dx * dx + dz * dz < (isl.radius + 4) ** 2) meshes.push(isl.baseMesh);
    }
    if (meshes.length) {
      const hits = this._downRay.intersectObjects(meshes, false);
      if (hits.length && hits[0].distance < 14) {
        this.blob.position.copy(hits[0].point);
        this.blob.position.y += 0.04;
        const f = 1 - hits[0].distance / 16;
        this.blob.material.opacity = 0.3 * f;
        this.blob.scale.setScalar(0.7 + 0.5 * f);
        blobOk = true;
      }
    }
    this.blob.visible = blobOk;

    // torch flicker
    if (this.torchOn) {
      const flicker = 0.85 + Math.sin(time * 11) * 0.08 + Math.sin(time * 23.7) * 0.07;
      this.torchLight.intensity = 14 * flicker;
    } else {
      this.torchLight.intensity = 0;
    }
  }

  get position() { return this.visual.position; }
}
