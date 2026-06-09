import * as THREE from 'three';
import { rawColor } from '../utils/ProceduralGeometry.js';

const CYCLE = 600; // seconds for a full day, per spec

// sky palettes (raw sRGB — the sky shader writes straight to the framebuffer)
const SKY = {
  day:   { top: rawColor(0x1565C0), bot: rawColor(0xE3F2FD) },
  dusk:  { top: rawColor(0x283593), bot: rawColor(0xFF8A65) },
  night: { top: rawColor(0x070B22), bot: rawColor(0x16204A) }
};

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export class DayNightCycle {
  constructor(scene, isMobile) {
    this.scene = scene;
    this.elapsed = CYCLE * 0.32; // start mid-morning
    this.weather = { name: 'Ясно', icon: '☀️', fogTarget: 0.0038, cloudTarget: 0.55, nextAt: 120 };
    this.fogDensity = 0.0038;
    this.cloudOpacity = 0.55;

    scene.fog = new THREE.FogExp2(0xE3F2FD, this.fogDensity);

    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x8a7d6f, 0.9);
    scene.add(this.hemi);

    this.sun = new THREE.DirectionalLight(0xffffff, 1.15);
    this.sun.castShadow = !isMobile;
    if (this.sun.castShadow) {
      this.sun.shadow.mapSize.set(2048, 2048);
      const c = this.sun.shadow.camera;
      c.left = -55; c.right = 55; c.top = 55; c.bottom = -55;
      c.near = 1; c.far = 400;
      this.sun.shadow.bias = -0.0008;
      this.sun.shadow.normalBias = 0.6;
    }
    this.sunTarget = new THREE.Object3D();
    scene.add(this.sunTarget);
    this.sun.target = this.sunTarget;
    scene.add(this.sun);

    // gradient sky dome
    this.skyUniforms = {
      topColor: { value: SKY.day.top.clone() },
      bottomColor: { value: SKY.day.bot.clone() },
      offset: { value: 60 },
      exponent: { value: 0.7 }
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      vertexShader: /* glsl */`
        varying vec3 vWorldPosition;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPosition = wp.xyz;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: /* glsl */`
        uniform vec3 topColor;
        uniform vec3 bottomColor;
        uniform float offset;
        uniform float exponent;
        varying vec3 vWorldPosition;
        void main() {
          float h = normalize(vWorldPosition + vec3(0.0, offset, 0.0)).y;
          gl_FragColor = vec4(mix(bottomColor, topColor, pow(max(h, 0.0), exponent)), 1.0);
        }`
    });
    this.skyDome = new THREE.Mesh(new THREE.SphereGeometry(800, 20, 12), skyMat);
    this.skyDome.frustumCulled = false;
    scene.add(this.skyDome);

    // sun & moon discs
    this.sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(16, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xFFE9A8, fog: false })
    );
    this.moonDisc = new THREE.Mesh(
      new THREE.SphereGeometry(11, 12, 10),
      new THREE.MeshBasicMaterial({ color: 0xCFD8FF, fog: false })
    );
    scene.add(this.sunDisc, this.moonDisc);

    // stars
    const starGeo = new THREE.BufferGeometry();
    const starPos = [];
    for (let i = 0; i < 450; i++) {
      const a = Math.random() * Math.PI * 2;
      const y = Math.random() * 0.85 + 0.05;
      const r = Math.sqrt(1 - y * y);
      starPos.push(Math.cos(a) * r * 760, y * 760, Math.sin(a) * r * 760);
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
    this.starMat = new THREE.PointsMaterial({
      color: 0xffffff, size: 1.7, sizeAttenuation: false,
      transparent: true, opacity: 0, depthWrite: false, fog: false
    });
    this.stars = new THREE.Points(starGeo, this.starMat);
    scene.add(this.stars);

    this._fogColor = new THREE.Color();
    this._tmp = new THREE.Color();
  }

  /** Normalized day time 0..1 (0 = 06:00 sunrise, 0.25 = noon). */
  get t() { return (this.elapsed % CYCLE) / CYCLE; }

  setNormTime(t) { this.elapsed = ((t % 1) + 1) % 1 * CYCLE; }

  update(dt, focus) {
    this.elapsed += dt;
    const t = this.t;
    const phi = t * Math.PI * 2;          // sun angle
    const e = Math.sin(phi);              // elevation factor (-1..1)

    const dayAmt = smooth(0.03, 0.32, e);
    const nightAmt = smooth(0.03, 0.32, -e);
    const duskAmt = Math.max(0, 1 - dayAmt - nightAmt);

    // sky colors
    const mix3 = (out, key) => {
      out.copy(SKY.day[key]).multiplyScalar(dayAmt)
        .add(this._tmp.copy(SKY.dusk[key]).multiplyScalar(duskAmt))
        .add(this._tmp.copy(SKY.night[key]).multiplyScalar(nightAmt));
      return out;
    };
    mix3(this.skyUniforms.topColor.value, 'top');
    mix3(this.skyUniforms.bottomColor.value, 'bot');

    // fog follows the horizon color (converted to linear for lit materials)
    const b = this.skyUniforms.bottomColor.value;
    this._fogColor.setRGB(b.r, b.g, b.b, THREE.SRGBColorSpace);
    this.scene.fog.color.copy(this._fogColor);

    // weather drifts fog density
    this.fogDensity += (this.weather.fogTarget - this.fogDensity) * Math.min(1, dt * 0.4);
    this.scene.fog.density = this.fogDensity;
    this.cloudOpacity += (this.weather.cloudTarget - this.cloudOpacity) * Math.min(1, dt * 0.4);

    // lights
    const sunI = Math.max(0, e) ** 0.7 * 1.25;
    const moonI = Math.max(0, -e) ** 0.8 * 0.12;
    const sunDir = new THREE.Vector3(Math.cos(phi) * 0.55, Math.sin(phi), 0.45).normalize();
    const activeDir = sunI >= moonI ? sunDir : sunDir.clone().negate();
    this.sun.intensity = Math.max(sunI, moonI) + 0.02;
    this.sun.color.setHex(sunI >= moonI ? 0xffffff : 0x8a9bd4);
    if (duskAmt > 0.3 && sunI >= moonI) this.sun.color.setHex(0xffb27d);
    this.sun.position.copy(focus).addScaledVector(activeDir, 140);
    this.sunTarget.position.copy(focus);
    this.hemi.intensity = 0.22 + dayAmt * 0.68 + duskAmt * 0.3;

    // celestial bodies + sky dome follow the camera focus
    this.skyDome.position.set(focus.x, 0, focus.z);
    this.stars.position.set(focus.x, 0, focus.z);
    this.sunDisc.position.copy(focus).addScaledVector(sunDir, 750);
    this.moonDisc.position.copy(focus).addScaledVector(sunDir, -750);
    this.starMat.opacity = nightAmt * 0.9;
    this.stars.rotation.y += dt * 0.004;

    // weather state machine
    if (this.elapsed >= this.weather.nextAt) this._rollWeather();
  }

  _rollWeather() {
    const r = Math.random();
    const w = this.weather;
    if (r < 0.55) { w.name = 'Ясно'; w.icon = '☀️'; w.fogTarget = 0.0038; w.cloudTarget = 0.55; }
    else if (r < 0.85) { w.name = 'Облачно'; w.icon = '☁️'; w.fogTarget = 0.0052; w.cloudTarget = 0.85; }
    else { w.name = 'Туман'; w.icon = '🌫️'; w.fogTarget = 0.011; w.cloudTarget = 0.7; }
    w.nextAt = this.elapsed + 90 + Math.random() * 120;
  }

  /** For the HUD: clock string + day-phase icon + weather. */
  getDisplay() {
    const hours = (6 + this.t * 24) % 24;
    const hh = String(Math.floor(hours)).padStart(2, '0');
    const mm = String(Math.floor((hours % 1) * 60)).padStart(2, '0');
    const e = Math.sin(this.t * Math.PI * 2);
    const icon = e > 0.05 ? '☀️' : e < -0.05 ? '🌙' : '🌇';
    return { clock: `${hh}:${mm}`, icon, weather: this.weather.name, weatherIcon: this.weather.icon };
  }
}
