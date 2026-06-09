import * as THREE from 'three';
import nipplejs from 'nipplejs';

const PITCH_MIN = 0.12, PITCH_MAX = 1.25;

/**
 * Third-person orbit camera + unified desktop/mobile input.
 * Emits: 'tap' (x, y — a click that wasn't a camera drag), 'escape'.
 */
export class Controls {
  constructor(camera, canvas, isMobile) {
    this.camera = camera;
    this.canvas = canvas;
    this.isMobile = isMobile;
    this.enabled = false;       // false while on the start screen

    this.yaw = Math.PI * 0.25;
    this.pitch = 0.42;
    this.dist = 11;
    this.targetDist = 11;

    this.keys = new Set();
    this.joyVec = new THREE.Vector2();
    this.jumpQueued = false;
    this.jumpHeld = false;
    this._listeners = {};

    this._camPos = new THREE.Vector3();
    this._lookAt = new THREE.Vector3();
    this._first = true;

    this._bindKeyboard();
    this._bindPointer();
    if (isMobile) this._bindMobile();
  }

  on(evt, fn) { (this._listeners[evt] ||= []).push(fn); }
  _emit(evt, ...args) { for (const fn of this._listeners[evt] || []) fn(...args); }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape') { this._emit('escape'); return; }
      this.keys.add(e.code);
      if (e.code === 'Space') {
        if (!this.jumpHeld) this.jumpQueued = true;
        this.jumpHeld = true;
        e.preventDefault();
      }
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.jumpHeld = false;
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  _bindPointer() {
    let dragId = null, downX = 0, downY = 0, moved = 0, downTime = 0;

    this.canvas.addEventListener('pointerdown', (e) => {
      if (dragId !== null) return;
      dragId = e.pointerId;
      downX = e.clientX; downY = e.clientY; moved = 0; downTime = performance.now();
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== dragId) {
        if (dragId === null && !this.isMobile) this._emit('hover', e.clientX, e.clientY);
        return;
      }
      const dx = e.movementX ?? 0, dy = e.movementY ?? 0;
      // movementX is unreliable on some touch browsers — fall back to deltas
      const mx = dx !== 0 || dy !== 0 ? dx : e.clientX - downX;
      const my = dx !== 0 || dy !== 0 ? dy : e.clientY - downY;
      moved += Math.abs(mx) + Math.abs(my);
      if (this.enabled && moved > 4) {
        const s = this.isMobile ? 0.006 : 0.0042;
        this.yaw -= mx * s;
        this.pitch = Math.min(PITCH_MAX, Math.max(PITCH_MIN, this.pitch + my * s * 0.9));
      }
      downX = e.clientX; downY = e.clientY;
    });
    const up = (e) => {
      if (e.pointerId !== dragId) return;
      dragId = null;
      try { this.canvas.releasePointerCapture(e.pointerId); } catch { /* released */ }
      if (moved < 7 && performance.now() - downTime < 450) {
        this._emit('tap', e.clientX, e.clientY, e.button);
      }
    };
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', up);

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.targetDist = Math.min(20, Math.max(5.5, this.targetDist + Math.sign(e.deltaY) * 1.4));
    }, { passive: false });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  _bindMobile() {
    const zone = document.getElementById('joystick-zone');
    this.joystick = nipplejs.create({
      zone,
      mode: 'static',
      position: { left: '85px', bottom: '95px' },
      color: 'rgba(255,255,255,0.6)',
      size: 110,
      restOpacity: 0.45
    });
    this.joystick.on('move', (evt, data) => {
      if (data.vector) this.joyVec.set(data.vector.x, data.vector.y);
    });
    this.joystick.on('end', () => this.joyVec.set(0, 0));

    const jumpBtn = document.getElementById('jump-btn');
    const jump = (e) => { e.preventDefault(); this.jumpQueued = true; };
    jumpBtn.addEventListener('touchstart', jump, { passive: false });
    jumpBtn.addEventListener('pointerdown', jump);
  }

  /** World-space movement direction from keys/joystick, relative to camera yaw. */
  getMoveDir() {
    let ix = 0, iy = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iy += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iy -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    ix += this.joyVec.x; iy += this.joyVec.y;
    const len = Math.hypot(ix, iy);
    if (len > 1) { ix /= len; iy /= len; }
    if (len < 0.001) return { x: 0, z: 0 };
    // camera looks toward -[sin(yaw), cos(yaw)] from its orbit position
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = -fz, rz = fx;
    return { x: fx * iy + rx * ix, z: fz * iy + rz * ix };
  }

  consumeJump() {
    const j = this.jumpQueued || (!this.isMobile && this.jumpHeld);
    this.jumpQueued = false;
    return j;
  }

  /** Smoothly position the camera around the target (player or menu focus). */
  updateCamera(dt, target, obstacles) {
    this.dist += (this.targetDist - this.dist) * Math.min(1, dt * 8);

    const off = new THREE.Vector3(
      Math.sin(this.yaw) * Math.cos(this.pitch),
      Math.sin(this.pitch),
      Math.cos(this.yaw) * Math.cos(this.pitch)
    );

    let dist = this.dist;
    // keep islands from blocking the view
    if (obstacles && obstacles.length) {
      const ray = new THREE.Raycaster(target.clone().addScaledVector(off, 0.5), off.clone(), 0, dist);
      const hits = ray.intersectObjects(obstacles, false);
      if (hits.length) dist = Math.max(2.2, hits[0].distance * 0.92);
    }

    this._camPos.copy(target).addScaledVector(off, dist);
    this._lookAt.copy(target);

    if (this._first) {
      this.camera.position.copy(this._camPos);
      this._first = false;
    } else {
      const k = 1 - Math.exp(-dt * 9);
      this.camera.position.lerp(this._camPos, k);
    }
    this.camera.lookAt(this._lookAt);
  }
}
