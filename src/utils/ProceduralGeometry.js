import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// ─── RNG ────────────────────────────────────────────────────────────────────

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const rr = (rng, a, b) => a + (b - a) * rng();

// Color from hex WITHOUT sRGB→linear conversion (for custom shader uniforms
// that write straight to the framebuffer).
export function rawColor(hex) {
  return new THREE.Color().setRGB(
    ((hex >> 16) & 255) / 255,
    ((hex >> 8) & 255) / 255,
    (hex & 255) / 255,
    THREE.LinearSRGBColorSpace
  );
}

// Shared material for all vertex-colored low-poly meshes (1 program total).
export const flatMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });

// ─── Triangle soup builder with vertex colors ──────────────────────────────

class GeomBuilder {
  constructor() { this.pos = []; this.col = []; }

  // orient: 'up' | 'down' | 'out' — flips winding so the face normal points
  // the intended way (front faces must be CCW for Three.js).
  tri(a, b, c, color, orient) {
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
    const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    let flip = false;
    if (orient === 'up') flip = ny < 0;
    else if (orient === 'down') flip = ny > 0;
    else if (orient === 'out') {
      const cx = (a[0] + b[0] + c[0]) / 3, cz = (a[2] + b[2] + c[2]) / 3;
      flip = (nx * cx + nz * cz) < 0;
    }
    const verts = flip ? [a, c, b] : [a, b, c];
    for (const p of verts) {
      this.pos.push(p[0], p[1], p[2]);
      this.col.push(color.r, color.g, color.b);
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  }
}

// Slightly varied face color: lerp between two base hexes + lightness jitter.
function faceColor(rng, hexA, hexB) {
  const c = new THREE.Color(hexA).lerp(new THREE.Color(hexB), rng());
  c.offsetHSL(0, 0, (rng() - 0.5) * 0.05);
  return c;
}

// ─── Island ─────────────────────────────────────────────────────────────────

const PALETTES = {
  top:   { grassA: 0x66BB6A, grassB: 0x4CAF50, sideA: 0x90A4AE, sideB: 0x78909C, botA: 0x6D4C41, botB: 0x5D4037 },
  mid:   { grassA: 0x4CAF50, grassB: 0x388E3C, sideA: 0x78909C, sideB: 0x607D8B, botA: 0x6D4C41, botB: 0x4E342E },
  abyss: { grassA: 0x5E35B1, grassB: 0x4527A0, sideA: 0x4A4E69, sideB: 0x3E4259, botA: 0x4527A0, botB: 0x311B92 }
};

/**
 * Builds a low-poly floating island.
 * Returns { geometry, farGeometry, collision, topCenterY, rim } where
 * collision = { vertices, indices } matching the visible top surface exactly.
 */
export function buildIsland(rng, radius, tierKey) {
  const pal = PALETTES[tierKey];
  const N = 10 + Math.floor(rng() * 4);

  // rings
  const rim = [], mid = [];
  for (let i = 0; i < N; i++) {
    const ang = (i / N) * Math.PI * 2 + rr(rng, -0.3, 0.3) * (Math.PI / N);
    const r = radius * rr(rng, 0.76, 1.0);
    rim.push({ ang, r, y: rr(rng, -0.2, 0.5) });
    mid.push({ ang, r: r * rr(rng, 0.46, 0.58), y: rr(rng, 0.55, 1.25) });
  }
  const centerY = rr(rng, 1.0, 1.7);
  const depth = radius * rr(rng, 0.95, 1.35);
  const skirtY = -radius * rr(rng, 0.28, 0.4);

  const P = (ring, i) => {
    const e = ring[i % ring.length];
    return [Math.cos(e.ang) * e.r, e.y, Math.sin(e.ang) * e.r];
  };
  const skirtP = (i) => {
    const e = rim[i % N];
    const r = e.r * 0.82;
    return [Math.cos(e.ang) * r, skirtY + (rng() - 0.5) * 0.6, Math.sin(e.ang) * r];
  };
  const C = [0, centerY, 0];
  const tip = [rr(rng, -1, 1) * radius * 0.1, -depth, rr(rng, -1, 1) * radius * 0.1];
  const skirt = []; for (let i = 0; i < N; i++) skirt.push(skirtP(i));

  const gb = new GeomBuilder();
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    // top: center fan + mid→rim quads (grass)
    gb.tri(C, P(mid, i), P(mid, j), faceColor(rng, pal.grassA, pal.grassB), 'up');
    gb.tri(P(mid, i), P(rim, i), P(rim, j), faceColor(rng, pal.grassA, pal.grassB), 'up');
    gb.tri(P(mid, i), P(rim, j), P(mid, j), faceColor(rng, pal.grassB, pal.grassA), 'up');
    // sides: rim→skirt (rock)
    gb.tri(P(rim, i), P(rim, j), skirt[j], faceColor(rng, pal.sideA, pal.sideB), 'out');
    gb.tri(P(rim, i), skirt[j], skirt[i], faceColor(rng, pal.sideB, pal.sideA), 'out');
    // bottom cone: skirt→tip
    gb.tri(skirt[i], skirt[j], tip, faceColor(rng, pal.botA, pal.botB), 'down');
  }
  const geometry = gb.build();

  // far LOD: 6-gon silhouette, same palette
  const gbFar = new GeomBuilder();
  const step = Math.max(1, Math.floor(N / 6));
  const farIdx = [];
  for (let i = 0; i < N; i += step) farIdx.push(i);
  for (let k = 0; k < farIdx.length; k++) {
    const i = farIdx[k], j = farIdx[(k + 1) % farIdx.length];
    gbFar.tri(C, P(rim, i), P(rim, j), faceColor(rng, pal.grassA, pal.grassB), 'up');
    gbFar.tri(P(rim, i), tip, P(rim, j), faceColor(rng, pal.botA, pal.sideB), 'down');
  }
  const farGeometry = gbFar.build();

  // collision trimesh: center + mid ring + rim ring + skirt + tip (indexed)
  const verts = [...C];
  for (let i = 0; i < N; i++) verts.push(...P(mid, i));
  for (let i = 0; i < N; i++) verts.push(...P(rim, i));
  for (let i = 0; i < N; i++) verts.push(...skirt[i]);
  verts.push(...tip);
  const MID = 1, RIM = 1 + N, SK = 1 + 2 * N, TIP = 1 + 3 * N;
  const idx = [];
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N;
    idx.push(0, MID + i, MID + j);
    idx.push(MID + i, RIM + i, RIM + j, MID + i, RIM + j, MID + j);
    idx.push(RIM + i, SK + i, SK + j, RIM + i, SK + j, RIM + j);
    idx.push(SK + i, SK + j, TIP);
  }

  return {
    geometry,
    farGeometry,
    collision: { vertices: verts, indices: idx },
    topCenterY: centerY,
    rim: rim.map(e => ({ ang: e.ang, r: e.r, y: e.y }))
  };
}

// ─── Trees ──────────────────────────────────────────────────────────────────

const nonIndexed = (g) => (g.index ? g.toNonIndexed() : g);

function coloredGeo(geo, color) {
  const g = nonIndexed(geo);
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = color.r; col[i * 3 + 1] = color.g; col[i * 3 + 2] = color.b; }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

export function buildTree(rng, tierKey) {
  const trunkC = faceColor(rng, 0x795548, 0x6D4C41);
  const leafA = tierKey === 'abyss'
    ? faceColor(rng, 0x7E57C2, 0x5E35B1)
    : faceColor(rng, 0x2E7D32, 0x43A047);
  const leafB = leafA.clone().offsetHSL(0, 0.02, 0.06);

  const trunk = coloredGeo(new THREE.CylinderGeometry(0.14, 0.22, 1.1, 5), trunkC);
  trunk.translate(0, 0.55, 0);
  const cone1 = coloredGeo(new THREE.ConeGeometry(0.85, 1.6, 6), leafA);
  cone1.translate(0, 1.75, 0);
  const cone2 = coloredGeo(new THREE.ConeGeometry(0.55, 1.1, 6), leafB);
  cone2.rotateY(0.4);
  cone2.translate(0, 2.55, 0);

  const g = mergeGeometries([trunk, cone1, cone2], false);
  g.computeVertexNormals();
  return g;
}

// ─── Rocks (cubic, per spec) ────────────────────────────────────────────────

export function buildRock(rng) {
  const make = (sx, sy, sz, ry) => {
    const c = faceColor(rng, 0x90A4AE, 0x78909C);
    const g = coloredGeo(new THREE.BoxGeometry(sx, sy, sz), c);
    g.rotateY(ry);
    return g;
  };
  const a = make(rr(rng, 0.9, 1.3), rr(rng, 0.7, 1.0), rr(rng, 0.9, 1.3), rng() * Math.PI);
  a.translate(0, 0.35, 0);
  const b = make(rr(rng, 0.5, 0.7), rr(rng, 0.4, 0.6), rr(rng, 0.5, 0.7), rng() * Math.PI);
  b.translate(rr(rng, -0.3, 0.3), 0.75, rr(rng, -0.3, 0.3));
  const g = mergeGeometries([a, b], false);
  g.computeVertexNormals();
  return g;
}

// ─── Bridge (planks + rails, built along +Z, centered) ──────────────────────

export function buildBridgeGeometry(length) {
  const rng = mulberry32(Math.floor(length * 1000));
  const parts = [];
  const plankCount = Math.max(4, Math.ceil(length / 1.05));
  const spacing = length / plankCount;
  for (let i = 0; i < plankCount; i++) {
    const c = faceColor(rng, 0x8D6E63, 0x6D4C41);
    const p = coloredGeo(new THREE.BoxGeometry(2.0, 0.12, spacing * 0.82), c);
    p.translate(rr(rng, -0.04, 0.04), rr(rng, -0.03, 0.03), -length / 2 + spacing * (i + 0.5));
    parts.push(p);
  }
  for (const side of [-1, 1]) {
    const rail = coloredGeo(new THREE.BoxGeometry(0.1, 0.1, length), new THREE.Color(0x5D4037));
    rail.translate(side * 0.95, 0.55, 0);
    parts.push(rail);
    const postCount = Math.max(2, Math.floor(length / 3));
    for (let i = 0; i <= postCount; i++) {
      const post = coloredGeo(new THREE.BoxGeometry(0.09, 0.55, 0.09), new THREE.Color(0x4E342E));
      post.translate(side * 0.95, 0.28, -length / 2 + (length / postCount) * i);
      parts.push(post);
    }
  }
  const g = mergeGeometries(parts, false);
  g.computeVertexNormals();
  return g;
}

// ─── Clouds ─────────────────────────────────────────────────────────────────

export function buildCloud(rng) {
  const parts = [];
  const n = 3 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const g = nonIndexed(new THREE.IcosahedronGeometry(1, 0));
    g.scale(rr(rng, 1.6, 3.2), rr(rng, 0.7, 1.1), rr(rng, 1.0, 1.9));
    g.rotateY(rng() * Math.PI);
    g.translate(rr(rng, -2.2, 2.2) * (i > 0 ? 1 : 0.3), rr(rng, -0.4, 0.4), rr(rng, -1.2, 1.2));
    parts.push(g);
  }
  const g = mergeGeometries(parts, false);
  g.computeVertexNormals();
  return g;
}
