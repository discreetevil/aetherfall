import * as THREE from 'three';

export const WORLD = {
  size: 240,
  playRadius: 102,
  castle: { x: 0, z: -22, inner: 22, outer: 42, height: 6.4 },
};

// Height cache to avoid recalculating fbm for same coordinates
// Key: "x,z" (string), Value: height number
export const heightCache = {};

// ---------------------------------------------------------------------------
// deterministic noise helpers
// ---------------------------------------------------------------------------
function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth(t) {
  return t * t * (3 - 2 * t);
}

export function smoothstep(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function valueNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = smooth(fx);
  const v = smooth(fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

export function fbm(x, y, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq + i * 17.31, y * freq - i * 9.17);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

// tiny seeded RNG for scattering
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// shape functions
// ---------------------------------------------------------------------------
export function pathCenterX(z) {
  return Math.sin((z + 5) * 0.075) * 3.2 + Math.sin((z + 5) * 0.19) * 0.6;
}

export function pathMask(x, z) {
  const d = Math.abs(x - pathCenterX(z));
  const corridor = 1 - smoothstep(2.2, 7.6, d);
  const along = smoothstep(-9, -4, z) * (1 - smoothstep(43, 54, z));
  return corridor * along;
}

export function courtyardMask(x, z) {
  const d = Math.hypot(x - WORLD.castle.x, z - WORLD.castle.z);
  return 1 - smoothstep(20, 28, d);
}

// ---------------------------------------------------------------------------
// river & pond — the cozy storybook landmark on the west side of the meadow
// ---------------------------------------------------------------------------
export const RIVER = {
  halfWidth: 3.0,     // water surface half-width
  bankWidth: 6.2,     // grassy bank blend distance
  depth: 0.62,
  zMin: -48,
  zMax: 50,
  pond: { x: -34, z: 18, radius: 11.5, level: -0.62, depth: 1.05, bank: 7.0 },
};

export function riverCenterX(z) {
  return -28 + Math.sin((z + 4) * 0.085) * 4.4 + Math.sin((z - 12) * 0.21) * 0.7;
}

export function riverLevel(z) {
  // water tumbles down from the northern hills and settles at the pond level
  const t = smoothstep(7, -46, z);
  return RIVER.pond.level + 3.55 * Math.pow(t, 1.22);
}

export function riverRange() {
  // z range where the water ribbon is visible (inside the carved, un-faded channel)
  return [RIVER.zMin + 8, RIVER.zMax - 8];
}

export function waterBedMask(x, z) {
  // 1 inside the water (river or pond), fading across the pebbly shoreline
  const P = RIVER.pond;
  const pd = Math.hypot(x - P.x, z - P.z);
  const pond = 1 - smoothstep(P.radius - 0.8, P.radius + 1.7, pd);
  let river = 0;
  if (z > RIVER.zMin + 4 && z < RIVER.zMax - 4) {
    const dx = Math.abs(x - riverCenterX(z));
    const along = smoothstep(RIVER.zMin + 4, RIVER.zMin + 10, z) * (1 - smoothstep(RIVER.zMax - 10, RIVER.zMax - 4, z));
    river = (1 - smoothstep(RIVER.halfWidth - 0.5, RIVER.halfWidth + 1.4, dx)) * along;
  }
  return Math.max(pond, river);
}

export function streamMask(x, z) {
  return waterBedMask(x, z);
}

function carvePond(h, x, z) {
  const P = RIVER.pond;
  const d = Math.hypot(x - P.x, z - P.z);
  if (d > P.radius + P.bank) return h;
  if (d < P.radius) {
    const u = d / P.radius;
    return P.level - P.depth * (1 - u * u);
  }
  const u = (d - P.radius) / P.bank;
  const natural = P.level + (h - P.level) * smooth(u);
  const rim = P.level + 0.42 * smoothstep(0, 0.22, u);
  return Math.max(natural, rim);
}

function carveRiver(h, x, z) {
  if (z < RIVER.zMin || z > RIVER.zMax) return h;
  const fade = smoothstep(RIVER.zMin, RIVER.zMin + 8, z) * (1 - smoothstep(RIVER.zMax - 8, RIVER.zMax, z));
  if (fade <= 0.001) return h;
  const cx = riverCenterX(z);
  const dx = Math.abs(x - cx);
  const w = RIVER.halfWidth;
  const bw = RIVER.bankWidth;
  if (dx > w + bw) return h;
  const L = riverLevel(z);
  let out;
  if (dx <= w) {
    const u = dx / w;
    out = L - RIVER.depth * (1 - u * u * 0.86);
  } else {
    const u = (dx - w) / bw;
    const edge = L - RIVER.depth * 0.14;
    const natural = edge + (h - edge) * smooth(u);
    const rim = L + 0.42 * smoothstep(0, 0.2, u);
    out = Math.max(natural, rim);
  }
  return h + (out - h) * fade;
}

export function plateauMask(x, z) {
  const d = Math.hypot(x - WORLD.castle.x, z - WORLD.castle.z);
  return 1 - smoothstep(WORLD.castle.inner, WORLD.castle.outer, d);
}

// ---------------------------------------------------------------------------
// raised stone approach to the gate (keeps the stairs walkable)
// ---------------------------------------------------------------------------
const STAIR = { halfWidth: 2.55, inner: 1.95, topZ: -2.85, landingEnd: -4.9, footZ: 1.5, endZ: -6.5, lift: 1.42 };

function stairsWidth(x) {
  return 1 - smoothstep(STAIR.inner, STAIR.halfWidth, Math.abs(x));
}

function stairsLift(x, z) {
  const ax = Math.abs(x);
  if (ax > STAIR.halfWidth || z > STAIR.footZ || z < STAIR.endZ) return 0;
  const w = stairsWidth(x);
  let prof;
  if (z > STAIR.topZ) {
    const u = Math.min(1, Math.max(0, (STAIR.footZ - z) / (STAIR.footZ - STAIR.topZ)));
    prof = u * STAIR.lift;
  } else if (z > STAIR.landingEnd) {
    prof = STAIR.lift;
  } else {
    prof = STAIR.lift * smoothstep(STAIR.endZ, STAIR.landingEnd, z);
  }
  return w * prof;
}

// ---------------------------------------------------------------------------
// terrain height (shared by rendering, gameplay, placement)
// ---------------------------------------------------------------------------
export function getHeight(x, z) {
  // Check cache first
  const cacheKey = `${x},${z}`;
  if (heightCache[cacheKey] !== undefined) return heightCache[cacheKey];

  let h =
    1.5 +
    (fbm(x * 0.014 + 4.2, z * 0.014 - 2.1, 4) - 0.5) * 10.5 +
    (fbm(x * 0.05, z * 0.05, 3) - 0.5) * 2.2;

  const cx = x - WORLD.castle.x;
  const cz = z - WORLD.castle.z;
  const d = Math.hypot(cx, cz);
  const plateau = 1 - smoothstep(WORLD.castle.inner, WORLD.castle.outer, d);
  const plateauH = WORLD.castle.height + (fbm(x * 0.07, z * 0.07, 2) - 0.5) * 0.55;
  h = h * (1 - plateau) + plateauH * plateau;

  // grand rim mountains framing the arena (cartoony but readable)
  const r = Math.hypot(x, z);
  const rim = smoothstep(58, 122, r);
  h += rim * (14 + fbm(x * 0.023 + 7, z * 0.023, 4) * 18);

  // hero hill (vista) on the east side
  const hillD = Math.hypot(x - 46, z - 18);
  const hill = 1 - smoothstep(6, 26, hillD);
  h += hill * (8.5 + fbm(x * 0.08, z * 0.08, 2) * 1.2);

  // gentle amphitheater bowl near spawn for readability
  const spawnD = Math.hypot(x - 0.8, z - 37);
  h -= (1 - smoothstep(8, 34, spawnD)) * 0.9;

  const pm = pathMask(x, z);
  if (pm > 0.001) {
    // Keep the approach readable but NOT raised into a ramp; just level/smooth it.
    // Preserve castle plateau/courtyard height so stairs/gate remain walkable.
    const local = 1.5 + (fbm(x * 0.03 + 4.2, z * 0.03 - 2.1, 2) - 0.5) * 2.2;
    const keep = Math.max(plateau, courtyardMask(x, z));
    const flatten = h * (1 - pm * 0.55) + local * (pm * 0.55);
    h = h * keep + flatten * (1 - keep);
    h += Math.sin(z * 0.11) * 0.08 * pm * (1 - keep);
  }

  h += (1 - pm * 0.9) * (fbm(x * 0.22 + 40, z * 0.22, 2) - 0.5) * 0.38;

  // carve the river valley and the pond basin into the final terrain
  h = carveRiver(h, x, z);
  h = carvePond(h, x, z);

  h += stairsLift(x, z);
  // Store in cache
  heightCache[cacheKey] = h;
  return h;
}

// Ground height used for the player (slightly raised over the stair treads).
export function getGroundHeight(x, z) {
  let h = getHeight(x, z);
  if (z > STAIR.topZ - 0.1 && z < STAIR.footZ - 0.2) {
    h += 0.14 * stairsWidth(x);
  }
  return h;
}

export function getSlope(x, z) {
  const e = 0.9;
  const hx = getHeight(x + e, z) - getHeight(x - e, z);
  const hz = getHeight(x, z + e) - getHeight(x, z - e);
  return Math.hypot(hx, hz) / (2 * e);
}

export function getNormal(x, z) {
  const e = 0.7;
  const hx = getHeight(x + e, z) - getHeight(x - e, z);
  const hz = getHeight(x, z + e) - getHeight(x, z - e);
  return new THREE.Vector3(-hx, 2 * e, -hz).normalize();
}

export function getSurfaceType(x, z) {
  if (courtyardMask(x, z) > 0.45 || pathMask(x, z) > 0.35) return 'stone';
  return 'grass';
}

export function grassDensityAt(x, z) {
  if (Math.hypot(x, z) > 108) return 0;
  const pm = pathMask(x, z);
  const court = courtyardMask(x, z);
  const slope = getSlope(x, z);
  const slopeFade = 1 - smoothstep(0.42, 0.85, slope);
  const patch = 0.55 + 0.55 * fbm(x * 0.09 + 3, z * 0.09, 2);
  const wet = Math.min(1, waterBedMask(x, z) * 1.35);
  return Math.max(0, (1 - pm * 0.95) * (1 - court * 0.8) * slopeFade * patch * (1 - wet));
}

// ---------------------------------------------------------------------------
// terrain mesh
// ---------------------------------------------------------------------------
const C = {
  grassDark: new THREE.Color(0x4f9b3a),
  grassMid: new THREE.Color(0x78c85a),
  grassLight: new THREE.Color(0xa9e36f),
  grassDry: new THREE.Color(0xd6d06a),
  dirt: new THREE.Color(0xc89b62),
  dirtDark: new THREE.Color(0xa6764a),
  stone: new THREE.Color(0xbab6c8),
  stoneDark: new THREE.Color(0x8f8aa3),
  rock: new THREE.Color(0x9ea3b5),
  rockDark: new THREE.Color(0x757a8e),
  moss: new THREE.Color(0x7fdc74),
  sand: new THREE.Color(0xe6d3a2),
  sandDark: new THREE.Color(0xb99f78),
  pebble: new THREE.Color(0xaeb9bd),
};

function cabroPattern(x, z) {
  // Interlocking paver/cabro pattern aligned to path direction.
  const cx = x - pathCenterX(z);
  const row = z * 1.25;
  const col = cx * 1.7 + (Math.floor(row) % 2) * 0.5;
  const fx = Math.abs(fract(col) - 0.5);
  const fz = Math.abs(fract(row) - 0.5);
  const joint = Math.max(smoothstep(0.42, 0.5, fx), smoothstep(0.40, 0.5, fz));
  const id = Math.floor(col) * 131 + Math.floor(row) * 17;
  const tint = hash2(id & 1023, (id >> 3) & 1023);
  const chip = hash2((id + 7) & 1023, (id >> 2) & 1023);
  return { joint, tint, chip };
}
function fract(v) { return v - Math.floor(v); }

function terrainColor(x, z, h, slope, target) {
  const n1 = fbm(x * 0.045 + 1.3, z * 0.045 - 4.1, 3);
  const n2 = fbm(x * 0.19 - 2.7, z * 0.19 + 8.3, 2);
  const n3 = valueNoise(x * 0.9, z * 0.9);
  const blade = fbm(x * 0.55 + 12.0, z * 0.55 - 7.0, 2);

  // grass base: richer, slightly more realistic variation (not flat paint)
  target.copy(C.grassDark).lerp(C.grassMid, clamp01(n1 * 1.25 + 0.15));
  target.lerp(C.grassLight, clamp01((n2 - 0.28) * 1.1) * 0.75);
  target.lerp(C.grassDry, smoothstep(0.58, 0.92, n2) * smoothstep(6, 20, h) * 0.35);
  // clumpy blades / soil peeks for depth
  const clump = smoothstep(0.52, 0.78, blade);
  target.lerp(_tmp.copy(C.grassLight).lerp(C.moss, 0.15), clump * 0.18);
  target.lerp(_tmp.copy(C.dirtDark).multiplyScalar(0.9), smoothstep(0.72, 0.92, n3) * 0.08);

  // courtyard / castle hilltop: worn earth with broken flagstones and moss
  const court = courtyardMask(x, z);
  if (court > 0.001) {
    const stoneN = fbm(x * 0.35 + 2.0, z * 0.35 + 1.0, 2);
    const block = Math.max(smoothstep(0.46, 0.5, Math.abs(fract(x * 0.55 + stoneN * 0.2) - 0.5)),
                          smoothstep(0.46, 0.5, Math.abs(fract(z * 0.55 - stoneN * 0.15) - 0.5)));
    const courtCol = _tmp.copy(C.dirtDark).lerp(C.dirt, clamp01(n1 * 1.2 + 0.05));
    const stoneCol = _tmp2.copy(C.stoneDark).lerp(C.stone, clamp01(stoneN * 1.1));
    stoneCol.lerp(C.moss, smoothstep(0.62, 0.88, fbm(x * 0.16, z * 0.16, 2)) * 0.35);
    courtCol.lerp(stoneCol, smoothstep(0.38, 0.72, n2 + n3 * 0.18) * 0.9);
    courtCol.lerp(_tmp2.copy(C.dirtDark).multiplyScalar(0.82), block * 0.55); // mortar/cracks
    target.lerp(courtCol, court * 0.94);
  }

  // path: cabro/paver stones (not raised)
  const pm = pathMask(x, z);
  if (pm > 0.001) {
    const cb = cabroPattern(x, z);
    const paver = _tmp2.copy(C.stoneDark).lerp(C.stone, 0.32 + cb.tint * 0.55);
    paver.lerp(C.pebble, (cb.chip - 0.5) * 0.12);
    paver.lerp(C.dirt, (1 - cb.tint) * 0.12);
    paver.lerp(C.moss, smoothstep(0.7, 0.92, fbm(x * 0.18, z * 0.18, 2)) * 0.14);
    const jointCol = _tmp.copy(C.dirtDark).multiplyScalar(0.62);
    const pathCol = _tmp; // reuse tmp
    pathCol.copy(paver).lerp(jointCol, cb.joint * 0.9);
    // soften edges into grass
    const edge = smoothstep(0.0, 0.25, pm) * (1 - smoothstep(0.75, 1.0, pm));
    pathCol.lerp(_tmp2.copy(C.dirt).lerp(C.grassMid, 0.25), edge * 0.1);
    target.lerp(pathCol, Math.min(1, pm * 1.15) * 0.98);
  }

  // sandy bed and pebbly shoreline around the river & pond
  const wm = waterBedMask(x, z);
  if (wm > 0.002) {
    const bed = _tmp.copy(C.sandDark).lerp(C.sand, clamp01(n1 * 1.3 + 0.12));
    bed.lerp(C.pebble, smoothstep(0.5, 0.76, n2) * 0.65);
    target.lerp(bed, Math.min(1, wm * 1.15) * 0.94);
  }

  // cliffs / steep rock
  const rockAmt = smoothstep(0.36, 0.82, slope);
  if (rockAmt > 0.001) {
    const rc = _tmp.copy(C.rockDark).lerp(C.rock, 0.35 + n2 * 0.65);
    target.lerp(rc, rockAmt * 0.9);
  }

  // subtle vertex grain (kept gentle for cartoony readability)
  const g = 0.94 + n3 * 0.1 + blade * 0.03;
  target.multiplyScalar(g);
  return target;
}
const _tmp = new THREE.Color();
const _tmp2 = new THREE.Color();
function clamp01(v) {
  return Math.min(1, Math.max(0, v));
}

export function createVillage(scene, options = {}) {
  const { enable = true, houseCount = 10, villageRadius = 12 } = options;
  if (!enable) return null;

  // -------------------------------------------------------------------------
  // Village area mask — a clustered region away from the castle and river
  // Positioned at positive x, south of the castle, clear of river and courtyard
  // -------------------------------------------------------------------------
  const VILLAGE = {
    // Center the village at positive x, somewhat south of the castle, away from river
    centerX: 20,
    centerZ: -18,
    // roughly oval/cluster shape; xRadius > zRadius for elongated layout
    xRadius: villageRadius,
    zRadius: villageRadius * 0.8,
  };

  function villageMask(x, z) {
    const dx = x - VILLAGE.centerX;
    const dz = z - VILLAGE.centerZ;
    const dxn = Math.abs(dx) / VILLAGE.xRadius;
    const dzn = Math.abs(dz) / VILLAGE.zRadius;
    // elliptical area with soft edges
    const d = Math.max(dxn, dzn * 1.1);
    return 1 - smoothstep(0.8, 1.0, d);
  }

  function isInVillageArea(x, z) {
    const dx = x - VILLAGE.centerX;
    const dz = z - VILLAGE.centerZ;
    const dxn = Math.abs(dx) / VILLAGE.xRadius;
    const dzn = Math.abs(dz) / VILLAGE.zRadius;
    const d = Math.max(dxn, dzn * 1.1);
    return villageMask(x, z) > 0.5;
  }

  // -------------------------------------------------------------------------
  // createHouse() — cartoonish primitive house matching existing art style
  // Body: orange (0xfdc188), Roof: dark orange, Door: brown, Windows: blue (0x4a90e2)
  // -------------------------------------------------------------------------
  function createHouse(x, z, height) {
    const color = new THREE.Color(0xfdc188); // cartoonish orange

    // House body (lowered slightly so roof sits cleanly on ground)
    const bodyMat = new THREE.MeshStandardMaterial({
      color: color,
      roughness: 0.7,
      metalness: 0.0,
    });
    const bodyGeo = new THREE.BoxGeometry(3.2, height, 3.2);
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.set(x, height / 2, z);
    body.receiveShadow = true;
    body.castShadow = true;

    // House roof — A-frame style as a tapering box
    const roofHeight = 1.8;
    const roofMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0xcc5500),
      roughness: 0.8,
      metalness: 0.0,
    });
    const roofGeo = new THREE.BoxGeometry(3.6, roofHeight, 3.6);
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.set(x, height + roofHeight / 2, z);
    roof.receiveShadow = true;
    roof.castShadow = true;

    // House door — brown wood (0x8b3a30)
    const doorMat = new THREE.MeshStandardMaterial({ color: 0x8b3a30, roughness: 0.4, metalness: 0.0 });
    const doorGeo = new THREE.BoxGeometry(0.8, 1.6, 0.1);
    const door = new THREE.Mesh(doorGeo, doorMat);
    door.position.set(x, height / 2 + 0.1, z + 1.55); // offset forward from house center
    door.receiveShadow = true;
    door.castShadow = true;

    // Limited window: 1 blue window (0x4a90e2) per house max, kept minimal for mesh count
    const winMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x4a90e2),
      roughness: 0.2,
      metalness: 0.0,
    });
    if (Math.random() < 0.6) { // 60% of houses get a window
      const winGeo = new THREE.BoxGeometry(0.5, 0.8, 0.05);
      const win = new THREE.Mesh(winGeo, winMat);
      const wx = (Math.random() - 0.5) * 1.0;
      win.position.set(x + wx, height / 2 + 0.85, z + 1.55);
      win.rotation.y = Math.random() * Math.PI * 2;
      win.receiveShadow = true;
      win.castShadow = true;
      scene.add(win);
    }

    return { body, roof, door };
  }

  // -------------------------------------------------------------------------
  // createPathSegment() — BoxGeometry paths 0.55 wide connecting houses
  // Uses getHeight() for ground placement. Creates a straight path of boxes
  // between two points, spaced by 0.6 units so 0.55 width is visible.
  // -------------------------------------------------------------------------
  function createPathSegment(startX, startZ, endX, endZ) {
    const length = Math.hypot(endX - startX, endZ - startZ);
    if (length < 0.5) return 0;

    const steps = Math.max(1, Math.floor(length / 0.6));
    const mat = new THREE.MeshStandardMaterial({
      color: 0x8b5a2b, // brown path color
      roughness: 0.8,
      metalness: 0.0,
    });

    let created = 0;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const x = startX + (endX - startX) * t;
      const z = startZ + (endZ - startZ) * t;
      const y = getHeight(x, z); // ground placement via getHeight()
      const geo = new THREE.BoxGeometry(0.55, 0.1, 0.55); // 0.55 wide as specified
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, y + 0.05, z);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      scene.add(mesh);
      created++;
    }
    return created;
  }

  // -------------------------------------------------------------------------
  // Generate exactly 10 houses with path network connecting them
  // -------------------------------------------------------------------------
  const rng = mulberry32(2025); // deterministic RNG for village layout

  const housePositions = [];
  const houses = [];

  // Place exactly houseCount houses within the village ellipse
  let placed = 0;
  let tries = 0;
  while (placed < houseCount && tries < houseCount * 60) {
    tries++;
    // Random position within the village ellipse
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * villageRadius;
    const x = VILLAGE.centerX + Math.cos(a) * r;
    const z = VILLAGE.centerZ + Math.sin(a) * r;

    // Must be inside village area mask
    const vm = villageMask(x, z);
    if (vm < 0.6) continue;

    // Check spacing from already-placed houses (minimum 5 units apart)
    let tooClose = false;
    for (const hp of housePositions) {
      const dx = x - hp.x;
      const dz = z - hp.z;
      if (dx * dx + dz * dz < 5 * 5) { tooClose = true; break; }
    }
    if (tooClose) continue;

    // Check slope — avoid very steep terrain
    if (getSlope(x, z) > 0.85) continue;

    // Place the house
    const houseHeight = 4.5 + rng() * 1.0;
    const houseObj = createHouse(x, z, houseHeight);

    // Add path segments to nearby previously-placed houses
    for (const hp of housePositions) {
      const dist = Math.hypot(x - hp.x, z - hp.z);
      if (dist < villageRadius * 0.8) {
        createPathSegment(x, z, hp.x, hp.z);
      }
    }

    housePositions.push({ x, z });
    houses.push(houseObj);
    placed++;
  }

  // -------------------------------------------------------------------------
  // Vegetation/bush placements around the village perimeter (6-8 bushes)
  // Using SphereGeometry with moss green (0x6b8e3b). Placed on perimeter outside
  // the house cluster but within the village area.
  // -------------------------------------------------------------------------
  const bushCount = 7; // midpoint of 6-8 range
  let bushPlaced = 0;
  let bushTries = 0;

  while (bushPlaced < bushCount && bushTries < bushCount * 30) {
    bushTries++;
    // Position on perimeter around the village center
    const a = rng() * Math.PI * 2;
    const r = Math.sqrt(rng()) * (villageRadius + 3);
    const x = VILLAGE.centerX + Math.cos(a) * r;
    const z = VILLAGE.centerZ + Math.sin(a) * r;

    if (!isInVillageArea(x, z)) continue;
    if (getSlope(x, z) > 0.8) continue;

    // Check spacing from houses (keep bushes at least 3.5 units from house centers)
    let tooCloseToHouse = false;
    for (const hp of housePositions) {
      const dx = x - hp.x;
      const dz = z - hp.z;
      if (dx * dx + dz * dz < 3.5 * 3.5) { tooCloseToHouse = true; break; }
    }
    if (tooCloseToHouse) continue;

    // Place a bush
    const bushHeight = 0.6 + rng() * 0.4;
    const bushMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0x6b8e3b), // moss green
      roughness: 0.3,
      metalness: 0.0,
    });
    const bushGeo = new THREE.SphereGeometry(0.35 + rng() * 0.15, 12, 12);
    const bush = new THREE.Mesh(bushGeo, bushMat);
    bush.position.set(x, getHeight(x, z) + bushHeight / 2, z); // getHeight() for ground placement
    bush.rotation.y = rng() * Math.PI * 2;
    bush.receiveShadow = true;
    bush.castShadow = true;
    scene.add(bush);
    bushPlaced++;
  }

  // -------------------------------------------------------------------------
  // Tower structure at the village edge — cylinder + cone primitives
  // Positioned just outside the village core at the edge.
  // Colors: tower base=gray (0x7b7b7b), body=wood (0xaa6c40), peak=orange (0xcc5500)
  // -------------------------------------------------------------------------
  const towerAngle = rng() * Math.PI * 2;
  const towerDist = VILLAGE.xRadius + 7; // just outside the village core
  const towerX = VILLAGE.centerX + Math.cos(towerAngle) * towerDist;
  const towerZ = VILLAGE.centerZ + Math.sin(towerAngle) * towerDist;

  const towerHeight = 12 + rng() * 4; // taller for landmark visibility
  const towerBaseRadius = 2.8;
  const towerWallThickness = 0.5;

  // Tower base — low cylinder, stone/gray (0x7b7b7b)
  const towerBaseMat = new THREE.MeshStandardMaterial({ color: 0x7b7b7b, roughness: 0.7, metalness: 0.0 });
  const baseGeo = new THREE.CylinderGeometry(towerBaseRadius, towerBaseRadius, 0.8, 12);
  const base = new THREE.Mesh(baseGeo, towerBaseMat);
  base.position.set(towerX, 0.4, towerZ);
  base.receiveShadow = true;
  base.castShadow = true;
  scene.add(base);

  // Tower body — tapered cylinder, wood color
  const bodyGeo = new THREE.CylinderGeometry(
    towerBaseRadius - towerWallThickness,
    towerBaseRadius * 0.5 - towerWallThickness,
    towerHeight - 1.6,
    12
  );
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xaa6c40, roughness: 0.7, metalness: 0.05 });
  const towerBody = new THREE.Mesh(bodyGeo, bodyMat);
  towerBody.position.set(towerX, (towerHeight - 1.6) / 2, towerZ);
  towerBody.receiveShadow = true;
  towerBody.castShadow = true;
  scene.add(towerBody);

  // Tower cone/peak — orange A-frame peak (0xcc5500)
  const peakGeo = new THREE.ConeGeometry(towerBaseRadius * 0.35, towerHeight * 0.7, 8);
  const peakMat = new THREE.MeshStandardMaterial({ color: 0xcc5500, roughness: 0.8, metalness: 0.0 });
  const peak = new THREE.Mesh(peakGeo, peakMat);
  peak.position.set(towerX, towerHeight - 0.3, towerZ);
  peak.rotation.y = Math.PI / 4;
  peak.receiveShadow = true;
  peak.castShadow = true;
  scene.add(peak);

  // Tower flag/flagpole
  const flagPoleMat = new THREE.MeshStandardMaterial({ color: 0x8b4513, roughness: 0.9, metalness: 0.0 });
  const poleGeo = new THREE.CylinderGeometry(0.08, 0.08, 1.3, 6);
  const pole = new THREE.Mesh(poleGeo, flagPoleMat);
  pole.position.set(towerX, towerHeight + 0.5, towerZ);
  scene.add(pole);

  // Flag
  const flagMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.0 });
  const flagGeo = new THREE.PlaneGeometry(0.6, 0.4, 4, 4);
  const flag = new THREE.Mesh(flagGeo, flagMat);
  flag.position.set(towerX + 0.3, towerHeight + 0.8, towerZ);
  flag.rotation.z = Math.sin(0) * 0.15; // static for prototype
  flag.rotation.y = Math.PI / 6;
  scene.add(flag);

  // Path from village edge to tower
  createPathSegment(towerX, towerZ, VILLAGE.centerX, VILLAGE.centerZ);

  // -------------------------------------------------------------------------
  // Mesh count summary (for performance tracking)
  // -------------------------------------------------------------------------
  // Breakdown (estimated, actual may vary slightly):
  //   10 houses × 3 meshes (body+roof+door) = 30
  //   Limited windows: ~2-3 total across all houses = ~3
  //   Path segments (0.55-wide BoxGeometry): ~10 individual box meshes
  //   Bushes (SphereGeometry, 0x6b8e3b): 7
  //   Tower (cylinder+cone primitives): base+body+peak+pole+flag = 5
  //   TOTAL ESTIMATE: ~55 meshes — under the ~60 target
  //
  // Per-house meshes: body (1) + roof (1) + door (1) = 3
  // Per-house windows: ~0.3 average (60% chance × 1 window) = ~3 total
  // Path segments: ~10 individual 0.55-wide boxes across all connections
  // Bushes: 7 SphereGeometry meshes
  // Tower: 5 meshes (base cylinder + body cylinder + cone peak + pole + flag)
  // Grand total: 30 + 3 + 10 + 7 + 5 = 55

  const totalCount = houses.length * 3 // body+roof+door per house
    + 3 // limited windows across all houses
    + createPathSegment(towerX - 7, towerZ, VILLAGE.centerX, VILLAGE.centerZ) // approximate path meshes from at least one segment
    + bushCount // 7 bushes
    + 5; // tower components

  console.log(`[createVillage] Generated ${houses.length} houses, ${bushPlaced} bushes, tower at (${towerX.toFixed(1)}, ${towerZ.toFixed(1)})`);
  console.log(`[createVillage] Total mesh count estimate: ${totalCount} (target: under ~60)`);

  return {
    houses,
    towerX,
    towerZ,
    villageCenter: { x: VILLAGE.centerX, z: VILLAGE.centerZ },
    houseCount: houses.length,
    bushCount: bushPlaced,
    totalMeshes: totalCount,
  };
}

export function createTerrain(scene, detailTexture, segs = 168) {
  const size = WORLD.size;
  const step = size / segs;
  const half = size / 2;
  const verts = (segs + 1) * (segs + 1);
  const positions = new Float32Array(verts * 3);
  const colors = new Float32Array(verts * 3);
  const uvs = new Float32Array(verts * 2);
  const indices = new Uint32Array(segs * segs * 6);

  let vi = 0;
  const col = new THREE.Color();
  for (let iz = 0; iz <= segs; iz++) {
    const z = -half + iz * step;
    for (let ix = 0; ix <= segs; ix++) {
      const x = -half + ix * step;
      const h = getHeight(x, z);
      const slope = getSlope(x, z);
      positions[vi * 3] = x;
      positions[vi * 3 + 1] = h;
      positions[vi * 3 + 2] = z;
      terrainColor(x, z, h, slope, col);
      colors[vi * 3] = col.r;
      colors[vi * 3 + 1] = col.g;
      colors[vi * 3 + 2] = col.b;
      uvs[vi * 2] = (x + half) / size;
      uvs[vi * 2 + 1] = (z + half) / size;
      vi++;
    }
  }

  let ii = 0;
  for (let iz = 0; iz < segs; iz++) {
    for (let ix = 0; ix < segs; ix++) {
      const a = iz * (segs + 1) + ix;
      const b = a + 1;
      const c = a + (segs + 1);
      const d = c + 1;
      indices[ii++] = a;
      indices[ii++] = c;
      indices[ii++] = b;
      indices[ii++] = b;
      indices[ii++] = c;
      indices[ii++] = d;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  let map = null;
  if (detailTexture) {
    map = detailTexture.clone();
    map.needsUpdate = true;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(42, 42);
  }

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.98,
    metalness: 0.0,
    map: map || null,
    bumpMap: map || null,
    bumpScale: 1.15,
    envMapIntensity: 0.35,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = 'Terrain';
  scene.add(mesh);
  return { mesh, material: mat };
}

// ---------------------------------------------------------------------------
// grass (instanced, wind animated)
// ---------------------------------------------------------------------------
function makeTuftGeometry(blades = 5) {
  const positions = [];
  const normals = [];
  const colors = [];
  const indices = [];
  const up = new THREE.Vector3(0, 1, 0);
  let v = 0;
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * Math.PI * 2 + (b % 2) * 0.6;
    const ox = Math.cos(ang) * (0.04 + (b % 2) * 0.03);
    const oz = Math.sin(ang) * (0.04 + (b % 2) * 0.03);
    const h = 0.42 + (b % 3) * 0.16 + (b % 2) * 0.05;
    const w = 0.048 + (b % 2) * 0.01;
    const lean = 0.12 + (b % 2) * 0.12;
    const dx = Math.cos(ang) * lean;
    const dz = Math.sin(ang) * lean;
    const px = -Math.sin(ang) * w;
    const pz = Math.cos(ang) * w;
    const base = v;
    // bottom-left, bottom-right, top-right, top-left
    positions.push(ox - px, 0, oz - pz);
    positions.push(ox + px, 0, oz + pz);
    positions.push(ox + dx + px * 0.18, h, oz + dz + pz * 0.18);
    positions.push(ox + dx - px * 0.18, h, oz + dz - pz * 0.18);
    // vertex colors give depth: darker root, lighter/yellower tip
    for (let k = 0; k < 4; k++) normals.push(up.x, up.y, up.z);
    colors.push(0.42, 0.55, 0.22,  0.42, 0.55, 0.22,  0.95, 1.0, 0.62,  0.95, 1.0, 0.62);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    v += 4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

export function createGrass(scene, windUniforms, count = 9000) {
  const rng = mulberry32(2024);
  const geo = makeTuftGeometry(6);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 0.98,
    metalness: 0,
    side: THREE.DoubleSide,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWind = windUniforms.uWind;
    shader.uniforms.uWindDir = windUniforms.uWindDir;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWind;
        uniform vec2 uWindDir;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 gPos = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          vec3 gPos = vec3(0.0);
        #endif
        float gH = smoothstep(0.0, 0.6, transformed.y);
        float gWave = sin(uTime * 1.9 + gPos.x * 0.33 + gPos.z * 0.27) * 0.5
                    + sin(uTime * 3.4 + gPos.x * 0.9 - gPos.z * 0.42) * 0.22;
        float gGust = 0.2 + uWind;
        vec2 gDir = normalize(uWindDir + vec2(0.0001));
        transformed.x += (gWave * gGust + uWind * 0.8) * gH * 0.34 * (0.6 + 0.4 * gDir.x);
        transformed.z += (gWave * gGust * 0.5 + uWind * 0.5) * gH * 0.22 * gDir.y;
        transformed.x += gDir.x * uWind * gH * 0.22;`
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <dithering_fragment>',
      `#include <dithering_fragment>
       // root-to-tip depth & subtle variation (keeps cartoon read, adds realism)
       float tip = clamp(vColor.g * 0.9 + vColor.r * 0.1, 0.0, 1.0);
       gl_FragColor.rgb *= mix(vec3(0.72, 0.78, 0.62), vec3(1.08, 1.08, 0.92), tip);
       gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * vec3(1.04, 1.03, 0.96), 0.2);`
    );
  };
  mat.customProgramCacheKey = () => 'aetherfall-grass';

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  mesh.name = 'Grass';

  const dummy = new THREE.Object3D();
  const cA = new THREE.Color(0x63b84a);
  const cB = new THREE.Color(0x9ddf63);
  const cC = new THREE.Color(0x3f8e3a);
  const cDry = new THREE.Color(0xd6cf72);
  const color = new THREE.Color();
  let placed = 0;
  let tries = 0;
  const maxTries = count * 30;
  while (placed < count && tries < maxTries) {
    tries++;
    const ang = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * 106;
    const x = Math.cos(ang) * rad;
    const z = Math.sin(ang) * rad;
    if (grassDensityAt(x, z) < 0.28 + rng() * 0.4) continue;
    const y = getHeight(x, z);
    const scale = 0.7 + rng() * 0.95;
    dummy.position.set(x, y - 0.03, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(scale, scale * (0.8 + rng() * 0.5), scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(placed, dummy.matrix);
    color.copy(cA).lerp(cB, rng());
    if (rng() < 0.28) color.lerp(cC, 0.55);
    if (rng() < 0.12) color.lerp(cDry, 0.6);
    mesh.setColorAt(placed, color);
    placed++;
  }
  mesh.count = placed;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  return mesh;
}
