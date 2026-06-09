import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import './ui/styles.css';

import { generateWorld } from './world/IslandGenerator.js';
import { WorldDrift } from './world/WorldDrift.js';
import { DayNightCycle } from './world/DayNightCycle.js';
import { Clouds } from './world/Clouds.js';
import { Player } from './player/Player.js';
import { Controls } from './player/Controls.js';
import { Inventory, ITEMS } from './gameplay/Inventory.js';
import { CraftingSystem } from './gameplay/CraftingSystem.js';
import { ResourceSystem } from './gameplay/ResourceSystem.js';
import { BridgeSystem } from './gameplay/BridgeSystem.js';
import { HUD } from './ui/HUD.js';
import { Minimap } from './ui/Minimap.js';

const isMobile = window.matchMedia('(pointer: coarse)').matches;
const params = new URLSearchParams(location.search);
const seed = params.has('seed') ? Number(params.get('seed')) : (Math.random() * 0xFFFFFFF) | 0;

// ── renderer / scene ────────────────────────────────────────────────────────

const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  document.body.innerHTML =
    '<div style="display:flex;height:100vh;align-items:center;justify-content:center;text-align:center;padding:20px">' +
    'Не удалось запустить WebGL.<br>Попробуй другой браузер или включи аппаратное ускорение.</div>';
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isMobile ? 1.75 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = !isMobile;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 1700);
camera.position.set(30, 25, 30);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ── physics ─────────────────────────────────────────────────────────────────

const physWorld = new CANNON.World({ gravity: new CANNON.Vec3(0, -22, 0) });
physWorld.broadphase = new CANNON.SAPBroadphase(physWorld);
physWorld.allowSleep = false;
// friction would fight the velocity-driven controller (it re-glues the sphere
// to the ground every solver step); carry/stopping are handled in Player.update
physWorld.defaultContactMaterial.friction = 0;
physWorld.defaultContactMaterial.restitution = 0;

// ── world ───────────────────────────────────────────────────────────────────

const world = generateWorld(scene, physWorld, seed);
const drift = new WorldDrift(world.islands);
const dayNight = new DayNightCycle(scene, isMobile);
const clouds = new Clouds(scene, seed);

// ── player / systems / UI ───────────────────────────────────────────────────

const hud = new HUD(isMobile);
const player = new Player(physWorld, scene, world);
const controls = new Controls(camera, canvas, isMobile);
const inventory = new Inventory();
const crafting = new CraftingSystem(inventory, (t) => hud.toast(t));
const resources = new ResourceSystem(world, scene, camera, inventory, hud, player);
const bridges = new BridgeSystem(scene, physWorld, world, drift, player, inventory, hud, camera);
const minimap = new Minimap(hud.minimapCanvas);

hud.bindInventory(inventory);
hud.setCrafting(crafting, inventory);

const equipped = new Set();
inventory.onChange = () => hud.renderInventory(inventory, equipped);
hud.renderInventory(inventory, equipped);

hud.onCraft = (id) => crafting.craft(id);

hud.onSlotClick = (i) => {
  const slot = inventory.slots[i];
  if (!slot) return;
  if (slot.id === 'torch') {
    player.torchOn = !player.torchOn;
    if (player.torchOn) equipped.add('torch'); else equipped.delete('torch');
    hud.renderInventory(inventory, equipped);
    hud.toast(player.torchOn ? '🔥 Факел зажжён' : 'Факел погашен');
  } else if (slot.id === 'bridge') {
    if (bridges.placing) bridges.cancel();
    else bridges.enterPlacement();
  } else if (slot.id === 'axe') {
    hud.toast('🪓 Топор всегда с тобой: деревья дают ×2 древесины');
  }
};

player.onRespawn = () => {
  hud.flashFade();
  hud.toast('💨 Тебя подхватил восходящий поток!');
};

controls.on('tap', (x, y, button) => {
  if (state !== 'playing') return;
  if (button === 2) { if (bridges.placing) bridges.cancel(); return; }
  if (bridges.placing) { bridges.onTap(x, y); return; }
  resources.onTap(x, y);
});

controls.on('hover', (x, y) => {
  if (state !== 'playing') return;
  if (bridges.placing) { bridges.onHover(x, y); hud.hideTooltip(); return; }
  resources.onHover(x, y);
});

controls.on('escape', () => {
  if (bridges.placing) bridges.cancel();
  else if (hud.craftOpen) hud.toggleCraft(false);
});

// ── game state ──────────────────────────────────────────────────────────────

let state = 'menu';
const menuFocus = new THREE.Vector3();

hud.showStart(() => {
  state = 'playing';
  controls.enabled = true;
  controls.targetDist = 11;
  controls.pitch = 0.42;
});

// ── debug / verification hooks ──────────────────────────────────────────────

let fps = 0, fpsAcc = 0, fpsN = 0;
window.__game = {
  ready: false,
  info: () => ({
    state,
    fps: Math.round(fps),
    seed,
    islands: world.islands.length,
    bridges: bridges.bridges.length,
    drawCalls: renderer.info.render.calls,
    triangles: renderer.info.render.triangles,
    player: [player.body.position.x, player.body.position.y, player.body.position.z].map(v => +v.toFixed(1)),
    grounded: player.grounded,
    island: player.currentIsland ? player.currentIsland.id : null,
    inventory: inventory.serialize(),
    time: +dayNight.t.toFixed(3),
    weather: dayNight.weather.name
  }),
  debug: {
    play: () => document.getElementById('play-btn')?.click(),
    setTime: (t) => dayNight.setNormTime(t),
    give: (id, n) => inventory.add(id, n ?? 1),
    craft: (id) => crafting.craft(id),
    harvestNearest: () => resources.debugHarvestNearest(),
    bridgeAuto: () => bridges.debugAuto(),
    torch: (on) => { player.torchOn = on; },
    teleport: (i) => player.teleportTo(world.islands[i]),
    raw: { player, physWorld, world, drift },
    probe: () => ({
      keys: [...controls.keys],
      dir: controls.getMoveDir(),
      enabled: controls.enabled,
      vel: [player.body.velocity.x, player.body.velocity.y, player.body.velocity.z].map(v => +v.toFixed(2)),
      lastArgs: player._lastArgs
    })
  }
};

// ── main loop ───────────────────────────────────────────────────────────────

const clock = new THREE.Clock();
let elapsed = 0;
let hudTimer = 0;

function tick() {
  requestAnimationFrame(tick);
  const dt = Math.min(clock.getDelta(), 0.05);
  elapsed += dt;

  fpsAcc += dt; fpsN++;
  if (fpsAcc >= 0.5) { fps = fpsN / fpsAcc; fpsAcc = 0; fpsN = 0; }

  // input → player (before physics)
  if (state === 'playing') {
    player.update(dt, controls.getMoveDir(), controls.consumeJump());
  }

  drift.update(dt);
  physWorld.step(1 / 60, dt, 3);
  drift.syncVisuals();
  player.postStep(dt, elapsed);
  bridges.update();
  resources.update(dt);

  // camera
  if (state === 'menu') {
    controls.yaw += dt * 0.1;
    controls.pitch = 0.34;
    controls.targetDist = 30;
    const s = world.spawnIsland.root.position;
    menuFocus.set(s.x, s.y + world.spawnIsland.topCenterY + 3, s.z);
    controls.updateCamera(dt, menuFocus, null);
    dayNight.update(dt, menuFocus);
  } else {
    const target = player.position.clone();
    target.y += 1.7;
    const near = [];
    for (const isl of world.islands) {
      if (isl.root.position.distanceTo(player.position) < isl.radius + 35) near.push(isl.baseMesh);
    }
    controls.updateCamera(dt, target, near);
    dayNight.update(dt, player.position);
  }

  clouds.update(dt, elapsed, dayNight);

  // HUD (throttled)
  hudTimer -= dt;
  if (hudTimer <= 0) {
    hudTimer = 0.25;
    hud.updateClock(dayNight.getDisplay());
  }
  minimap.draw(world, bridges.bridges, player, controls.yaw);

  renderer.render(scene, camera);
  if (!window.__game.ready) window.__game.ready = true;
}

tick();
