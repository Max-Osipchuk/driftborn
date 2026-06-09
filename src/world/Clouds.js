import * as THREE from 'three';
import { buildCloud, mulberry32, rr } from '../utils/ProceduralGeometry.js';

const WRAP_R = 165;

/** Low-poly cloud blobs drifting in the bands between island tiers. */
export class Clouds {
  constructor(scene, seed) {
    const rng = mulberry32(seed ^ 0xC10D5);
    this.material = new THREE.MeshLambertMaterial({
      color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false
    });
    this.clouds = [];
    this.windAngle = rng() * Math.PI * 2;

    const bands = [[9, 18], [-18, -9], [34, 44]];
    for (let i = 0; i < 20; i++) {
      const mesh = new THREE.Mesh(buildCloud(rng), this.material);
      const band = bands[i % bands.length];
      const a = rng() * Math.PI * 2;
      const d = Math.sqrt(rng()) * WRAP_R;
      mesh.position.set(Math.cos(a) * d, rr(rng, band[0], band[1]), Math.sin(a) * d);
      const s = rr(rng, 1.2, 2.6);
      mesh.scale.setScalar(s);
      scene.add(mesh);
      this.clouds.push({
        mesh,
        speed: rr(rng, 0.5, 1.3),
        phase: rng() * Math.PI * 2,
        baseY: mesh.position.y
      });
    }
    this._night = new THREE.Color(0x6a7bb8);
    this._day = new THREE.Color(0xffffff);
  }

  update(dt, time, dayNight) {
    this.windAngle += dt * 0.004;
    const wx = Math.cos(this.windAngle), wz = Math.sin(this.windAngle);
    for (const c of this.clouds) {
      c.mesh.position.x += wx * c.speed * dt;
      c.mesh.position.z += wz * c.speed * dt;
      c.mesh.position.y = c.baseY + Math.sin(time * 0.12 + c.phase) * 1.2;
      const d = Math.hypot(c.mesh.position.x, c.mesh.position.z);
      if (d > WRAP_R) {
        c.mesh.position.x *= -0.96;
        c.mesh.position.z *= -0.96;
      }
    }
    if (dayNight) {
      const e = Math.sin(dayNight.t * Math.PI * 2);
      const nightAmt = Math.min(1, Math.max(0, -e * 2.2));
      this.material.color.lerpColors(this._day, this._night, nightAmt);
      this.material.opacity = dayNight.cloudOpacity;
    }
  }
}
