import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { buildIsland, buildTree, buildRock, flatMaterial, mulberry32, rr } from '../utils/ProceduralGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const TIERS = [
  { key: 'top', y: 26, count: 5, name: 'Вершины' },
  { key: 'mid', y: 0, count: 8, name: 'Срединный ярус' },
  { key: 'abyss', y: -26, count: 6, name: 'Бездна' }
];

export const WORLD_RADIUS = 120;
const LOD_DISTANCE = 170;
const DOWN = new THREE.Vector3(0, -1, 0);

let nextNodeId = 1;

/**
 * Generates the whole archipelago: meshes (with LOD), resource nodes and
 * kinematic physics bodies. Island roots are THREE.Groups whose positions are
 * driven by the physics bodies (see WorldDrift).
 */
export function generateWorld(scene, physWorld, seed) {
  const rng = mulberry32(seed);
  const islands = [];
  const bodyToIsland = new Map();

  // 1) layout: positions + radii per tier (greedy ring growth)
  let id = 0;
  for (const tier of TIERS) {
    const placed = [];
    for (let k = 0; k < tier.count; k++) {
      const radius = rr(rng, 7, 12.5);
      let pos = null;
      if (k === 0) {
        const a = rng() * Math.PI * 2, d = tier.key === 'mid' ? rr(rng, 0, 8) : rr(rng, 8, 26);
        pos = new THREE.Vector2(Math.cos(a) * d, Math.sin(a) * d);
      } else {
        let best = null, bestClearance = -Infinity;
        for (let t = 0; t < 70 && !pos; t++) {
          const base = placed[Math.floor(rng() * placed.length)];
          const a = rng() * Math.PI * 2;
          const gap = rr(rng, 8, 12);
          const d = base.radius + radius + gap;
          const cand = new THREE.Vector2(base.pos.x + Math.cos(a) * d, base.pos.y + Math.sin(a) * d);
          if (cand.length() > WORLD_RADIUS - radius) continue;
          let clearance = Infinity;
          for (const o of placed) {
            clearance = Math.min(clearance, cand.distanceTo(o.pos) - (o.radius + radius));
          }
          if (clearance >= 7.5) pos = cand;
          else if (clearance > bestClearance) { bestClearance = clearance; best = cand; }
        }
        if (!pos) pos = best; // accept the least-bad candidate
      }
      placed.push({ pos, radius });
      islands.push({ id: id++, tier: tier.key, tierY: tier.y, radius, pos2: pos });
    }
  }

  // 2) build each island: visuals, resources, physics
  for (const isl of islands) {
    const islandRng = mulberry32(seed ^ (isl.id * 0x9E3779B9));
    const data = buildIsland(islandRng, isl.radius, isl.tier);

    const root = new THREE.Group();
    const detail = new THREE.Group();
    const baseMesh = new THREE.Mesh(data.geometry, flatMaterial);
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    detail.add(baseMesh);

    // resource nodes
    const nodes = [];
    const treeCount = 2 + Math.floor(islandRng() * 3); // 2..4
    const rockCount = 1 + Math.floor(islandRng() * 2); // 1..2
    const placedPts = [];
    const ray = new THREE.Raycaster();
    // probe mesh stays at the origin → raycasts are reliably in local space
    const probeMesh = new THREE.Mesh(data.geometry);
    const tryPlace = (type) => {
      for (let t = 0; t < 25; t++) {
        const a = islandRng() * Math.PI * 2;
        const d = rr(islandRng, 1.8, isl.radius * 0.6);
        const x = Math.cos(a) * d, z = Math.sin(a) * d;
        if (placedPts.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 1.7 ** 2)) continue;
        ray.set(new THREE.Vector3(x, data.topCenterY + 6, z), DOWN);
        const hits = ray.intersectObject(probeMesh, false);
        if (!hits.length || hits[0].face.normal.y < 0.72 || hits[0].point.y < -0.6) continue;
        placedPts.push({ x, z });
        return hits[0].point.clone();
      }
      return null;
    };

    for (let i = 0; i < treeCount + rockCount; i++) {
      const type = i < treeCount ? 'tree' : 'rock';
      const p = tryPlace(type);
      if (!p) continue;
      const geo = type === 'tree' ? buildTree(islandRng, isl.tier) : buildRock(islandRng);
      const mesh = new THREE.Mesh(geo, flatMaterial);
      mesh.position.copy(p);
      mesh.rotation.y = islandRng() * Math.PI * 2;
      const s = type === 'tree' ? rr(islandRng, 0.85, 1.3) : rr(islandRng, 0.8, 1.2);
      mesh.scale.setScalar(s);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const node = {
        id: nextNodeId++, type, mesh, island: isl,
        alive: true, respawnAt: 0, popT: -1, baseScale: s
      };
      mesh.userData.node = node;
      nodes.push(node);
      detail.add(mesh);
    }

    // far LOD: simplified island + plain cones where trees stand
    const farParts = [data.farGeometry];
    for (const n of nodes) {
      if (n.type !== 'tree') continue;
      const cone = new THREE.ConeGeometry(0.9, 2.6, 5);
      const colored = cone.toNonIndexed();
      const cnt = colored.attributes.position.count;
      const col = new Float32Array(cnt * 3);
      const c = new THREE.Color(isl.tier === 'abyss' ? 0x5E35B1 : 0x388E3C);
      for (let i = 0; i < cnt; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
      colored.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      colored.deleteAttribute('uv');
      colored.translate(n.mesh.position.x, n.mesh.position.y + 1.3, n.mesh.position.z);
      farParts.push(colored);
    }
    const farGeo = farParts.length > 1 ? mergeGeometries(farParts, false) : data.farGeometry;
    farGeo.computeVertexNormals();
    const farMesh = new THREE.Mesh(farGeo, flatMaterial);

    const lod = new THREE.LOD();
    lod.addLevel(detail, 0);
    lod.addLevel(farMesh, LOD_DISTANCE);
    root.add(lod);

    root.position.set(isl.pos2.x, isl.tierY, isl.pos2.y);
    scene.add(root);

    // physics: kinematic heightfield sampled from the visible mesh.
    // (Trimesh is unusable for walkable ground: spheres wedge on the internal
    // edges between triangles and can't slide.)
    // Cells outside the rim fall away as a steep funnel: a sphere stepping off
    // the edge slides outward, leaves the (finite) field and free-falls. A flat
    // "deep" apron would act as an invisible floor next to the island.
    const rim = data.rim;
    const rimAt = (theta) => {
      const TAU = Math.PI * 2;
      const t = ((theta % TAU) + TAU) % TAU;
      for (let k = 0; k < rim.length; k++) {
        const a = rim[k], b = rim[(k + 1) % rim.length];
        const bAng = k + 1 === rim.length ? b.ang + TAU : b.ang;
        if (t >= a.ang && t <= bAng) {
          const f = (t - a.ang) / Math.max(bAng - a.ang, 1e-6);
          return { r: a.r + (b.r - a.r) * f, y: a.y + (b.y - a.y) * f };
        }
      }
      return { r: rim[0].r, y: rim[0].y };
    };

    const HF_N = 24;
    const span = (isl.radius + 1.6) * 2;
    const es = span / (HF_N - 1);
    const hfData = [];
    for (let i = 0; i < HF_N; i++) {
      const row = [];
      for (let j = 0; j < HF_N; j++) {
        const lx = i * es - span / 2;
        const lz = span / 2 - j * es;
        ray.set(new THREE.Vector3(lx, data.topCenterY + 6, lz), DOWN);
        const hits = ray.intersectObject(probeMesh, false);
        if (hits.length) {
          row.push(hits[0].point.y);
        } else {
          const edge = rimAt(Math.atan2(lz, lx));
          const out = Math.max(0.05, Math.hypot(lx, lz) - edge.r);
          row.push(edge.y - 0.3 - out * 5);
        }
      }
      hfData.push(row);
    }
    const shape = new CANNON.Heightfield(hfData, { elementSize: es });
    const body = new CANNON.Body({ type: CANNON.Body.KINEMATIC });
    const hfQuat = new CANNON.Quaternion().setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
    body.addShape(shape, new CANNON.Vec3(-span / 2, 0, span / 2), hfQuat);
    body.position.set(root.position.x, root.position.y, root.position.z);
    body.collisionFilterGroup = 2;
    body.collisionFilterMask = 1; // collide with player only
    physWorld.addBody(body);

    Object.assign(isl, {
      root, lod, detail, baseMesh, body, nodes,
      topCenterY: data.topCenterY,
      bobPhase: rng() * Math.PI * 2,
      bobSpeed: (Math.PI * 2) / rr(rng, 7, 12),
      driftGroup: null
    });
    bodyToIsland.set(body.id, isl);
  }

  // spawn = biggest mid-tier island
  const spawnIsland = islands
    .filter(i => i.tier === 'mid')
    .sort((a, b) => b.radius - a.radius)[0];

  return { islands, spawnIsland, bodyToIsland, tiers: TIERS };
}

/**
 * Local-space top height of an island at (x, z); used for anchors/respawn.
 * Works at runtime: islands translate but never rotate/scale, so we shift the
 * ray into world space and shift the hit back.
 */
export function islandTopHeight(island, localX, localZ) {
  const o = island.root.position;
  const ray = new THREE.Raycaster(
    new THREE.Vector3(o.x + localX, o.y + island.topCenterY + 8, o.z + localZ), DOWN);
  const hits = ray.intersectObject(island.baseMesh, false);
  return hits.length ? hits[0].point.y - o.y : island.topCenterY;
}
