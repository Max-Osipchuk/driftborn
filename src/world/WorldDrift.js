import * as THREE from 'three';
import { WORLD_RADIUS } from './IslandGenerator.js';

const BASE_SPEED = 0.5;      // units/s, per spec
const REPULSE_GAP = 11;      // start pushing apart below this edge gap
const HARD_GAP = 4;          // emergency separation
const BOB_AMP = 0.35;

/**
 * Drives island drift: slow wandering velocities, repulsion between
 * neighbours, world-bounds steering and a gentle vertical bob.
 * Islands joined by bridges share a drift group (identical velocity), so
 * bridge spans keep their length.
 */
export class WorldDrift {
  constructor(islands) {
    this.islands = islands;
    this.groups = islands.map((isl, i) => {
      const g = {
        id: i,
        islands: [isl],
        vel: new THREE.Vector2(),
        target: new THREE.Vector2(),
        retargetAt: Math.random() * 6
      };
      isl.driftGroup = g;
      return g;
    });
    this.time = 0;
  }

  /** Bridges tie islands together: merge their drift groups. */
  merge(a, b) {
    const ga = a.driftGroup, gb = b.driftGroup;
    if (ga === gb) return;
    const avg = ga.vel.clone().add(gb.vel).multiplyScalar(0.5);
    ga.vel.copy(avg);
    ga.target.copy(avg);
    for (const isl of gb.islands) {
      isl.driftGroup = ga;
      ga.islands.push(isl);
    }
    this.groups = this.groups.filter(g => g !== gb);
  }

  update(dt) {
    this.time += dt;
    const t = this.time;

    for (const g of this.groups) {
      if (t >= g.retargetAt) {
        const a = Math.random() * Math.PI * 2;
        const s = BASE_SPEED * (0.6 + Math.random() * 0.8);
        g.target.set(Math.cos(a) * s, Math.sin(a) * s);
        g.retargetAt = t + 6 + Math.random() * 8;
      }
      const k = 1 - Math.exp(-dt * 0.7);
      g.vel.lerp(g.target, k);
    }

    // pairwise repulsion (same tier, different groups)
    const isls = this.islands;
    for (let i = 0; i < isls.length; i++) {
      for (let j = i + 1; j < isls.length; j++) {
        const A = isls[i], B = isls[j];
        if (A.driftGroup === B.driftGroup) continue;
        if (Math.abs(A.body.position.y - B.body.position.y) > 14) continue;
        const dx = B.body.position.x - A.body.position.x;
        const dz = B.body.position.z - A.body.position.z;
        const dist = Math.hypot(dx, dz);
        const gap = dist - (A.radius + B.radius);
        if (gap >= REPULSE_GAP || dist < 0.001) continue;
        const nx = dx / dist, nz = dz / dist;
        const push = (REPULSE_GAP - gap) * 0.06;
        A.driftGroup.vel.x -= nx * push; A.driftGroup.vel.y -= nz * push;
        B.driftGroup.vel.x += nx * push; B.driftGroup.vel.y += nz * push;
        if (gap < HARD_GAP) {
          A.driftGroup.vel.set(-nx, -nz).multiplyScalar(BASE_SPEED * 1.6);
          B.driftGroup.vel.set(nx, nz).multiplyScalar(BASE_SPEED * 1.6);
          A.driftGroup.target.copy(A.driftGroup.vel);
          B.driftGroup.target.copy(B.driftGroup.vel);
        }
      }
    }

    // keep inside world bounds
    for (const g of this.groups) {
      for (const isl of g.islands) {
        const px = isl.body.position.x, pz = isl.body.position.z;
        const d = Math.hypot(px, pz);
        if (d > WORLD_RADIUS - isl.radius) {
          g.vel.x -= (px / d) * dt * 1.2;
          g.vel.y -= (pz / d) * dt * 1.2;
          g.target.set(-(px / d), -(pz / d)).multiplyScalar(BASE_SPEED);
        }
      }
      // clamp speed
      const max = BASE_SPEED * 1.8;
      if (g.vel.length() > max) g.vel.setLength(max);
    }

    // write velocities into kinematic bodies (cannon integrates positions)
    for (const isl of this.islands) {
      const g = isl.driftGroup;
      const bobV = BOB_AMP * isl.bobSpeed * Math.cos(t * isl.bobSpeed + isl.bobPhase);
      isl.body.velocity.set(g.vel.x, bobV, g.vel.y);
    }
  }

  /** Copy physics positions back into scene graph (call after world.step). */
  syncVisuals() {
    for (const isl of this.islands) {
      isl.root.position.copy(isl.body.position);
    }
  }
}
