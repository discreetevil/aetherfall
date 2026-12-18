import * as THREE from 'three';
import {
  getHeight, getSlope, pathMask, pathCenterX, mulberry32, grassDensityAt, WORLD,
  RIVER, riverCenterX, riverLevel, riverRange,
} from './terrain.js';

// ---------------------------------------------------------------------------
// material enhancement: procedural stone / wood / foliage grain (no textures)
// ---------------------------------------------------------------------------
function grainPatch(material, { freq = 1.7, strength = 0.34, moss = 0.0, key = 'stone' }) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uGrainFreq = { value: freq };
    shader.uniforms.uGrainStrength = { value: strength };
    shader.uniforms.uMossAmount = { value: moss };
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGrainPos;
        varying vec3 vGrainNrm;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vGrainPos = position;
        vGrainNrm = normalize(normal);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vGrainPos;
        varying vec3 vGrainNrm;
        uniform float uGrainFreq;
        uniform float uGrainStrength;
        uniform float uMossAmount;
        float gHash(vec3 p) {
          p = fract(p * 0.1031);
          p += dot(p, p.yzx + 33.33);
          return fract((p.x + p.y) * p.z);
        }
        float gNoise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float n000 = gHash(i);
          float n100 = gHash(i + vec3(1.0, 0.0, 0.0));
          float n010 = gHash(i + vec3(0.0, 1.0, 0.0));
          float n110 = gHash(i + vec3(1.0, 1.0, 0.0));
          float n001 = gHash(i + vec3(0.0, 0.0, 1.0));
          float n101 = gHash(i + vec3(1.0, 0.0, 1.0));
          float n011 = gHash(i + vec3(0.0, 1.0, 1.0));
          float n111 = gHash(i + vec3(1.0, 1.0, 1.0));
          return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y),
                     mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z);
        }
        float gFbm(vec3 p) {
          return gNoise(p) * 0.56 + gNoise(p * 2.13 + vec3(3.1, 1.7, 5.3)) * 0.29
               + gNoise(p * 4.31 + vec3(7.7, 2.2, 1.3)) * 0.15;
        }`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float grain = gFbm(vGrainPos * uGrainFreq);
        float grainFine = gNoise(vGrainPos * uGrainFreq * 4.7 + vec3(1.3));
        diffuseColor.rgb *= 1.0 + ((grain - 0.5) * 0.85 + (grainFine - 0.5) * 0.3) * uGrainStrength * 2.0;
        if (uMossAmount > 0.001) {
          float upness = clamp(vGrainNrm.y * 0.9 + 0.1, 0.0, 1.0);
          float mossN = gNoise(vGrainPos * 1.5 + vec3(9.0, 2.0, 4.0)) * 0.65
                      + gNoise(vGrainPos * 4.2 + vec3(2.0, 8.0, 1.0)) * 0.35;
          float mossMask = upness * smoothstep(0.52, 0.78, mossN) * uMossAmount;
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.88, 0.54) + vec3(0.005, 0.02, 0.0), mossMask);
        }`
      );
  };
  material.customProgramCacheKey = () => 'aetherfall-grain-' + key;
  material.needsUpdate = true;
}

function boostCartoonyColor(mat, sat=0.18, light=0.06) {
  if (!mat || !mat.color) return;
  const c = mat.color;
  // simple saturation/lightness lift
  const avg = (c.r + c.g + c.b) / 3;
  c.r = Math.min(1, avg + (c.r - avg) * (1 + sat) + light);
  c.g = Math.min(1, avg + (c.g - avg) * (1 + sat) + light);
  c.b = Math.min(1, avg + (c.b - avg) * (1 + sat) + light);
}

function enhanceMaterials(root, quality = 1) {
  const useGrain = quality >= 0.75;
  const materials = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const m of mats) if (m) materials.set(m.name, m);
  });
  for (const [name, m] of materials) {
    if (!m) continue;
    m.envMapIntensity = 0.55;
    if (name.startsWith('Stone')) {
      boostCartoonyColor(m, 0.1, 0.06);
      if (useGrain) grainPatch(m, {
        freq: name === 'StoneMoss' ? 1.25 : 1.55,
        strength: 0.2,
        moss: name === 'StoneMoss' ? 1.0 : 0.55,
        key: 'stone',
      });
      m.roughness = Math.min(1, (m.roughness ?? 0.9) * 0.98);
    } else if (name === 'Rock' || name === 'RockWarm') {
      boostCartoonyColor(m, 0.1, 0.06);
      if (useGrain) grainPatch(m, { freq: 1.2, strength: 0.2, moss: name === 'RockWarm' ? 0.8 : 0.2, key: 'rock' });
    } else if (name === 'DeadWood' || name === 'Wood') {
      boostCartoonyColor(m, 0.18, 0.05);
      if (useGrain) grainPatch(m, { freq: 4.8, strength: 0.18, moss: 0.0, key: 'wood' });
    } else if (name === 'Pine' || name === 'PineLight' || name === 'Bush') {
      boostCartoonyColor(m, 0.28, 0.08);
      if (useGrain) grainPatch(m, { freq: 2.2, strength: 0.16, moss: 0.0, key: 'foliage' });
    } else if (name.startsWith('Autumn')) {
      boostCartoonyColor(m, 0.35, 0.1);
      if (useGrain) grainPatch(m, { freq: 2.0, strength: 0.14, moss: 0.0, key: 'foliage' });
    } else if (name === 'Crystal' || name === 'CrystalCyan' || name === 'CrystalPurple') {
      boostCartoonyColor(m, 0.25, 0.05);
      if ('emissiveIntensity' in m) m.emissiveIntensity = (m.emissiveIntensity || 1) * 1.4;
    } else if (name === 'Flame' || name === 'FlameCore' || name === 'Ember') {
      if ('emissiveIntensity' in m) m.emissiveIntensity = (m.emissiveIntensity || 1) * 1.25;
    }
  }
  return materials;
}

// ---------------------------------------------------------------------------
// placement
// ---------------------------------------------------------------------------
export function buildWorld(scene, gltfs, opts = {}) {
  const quality = opts.quality || 1;
  const glowTexture = opts.glowTexture;
  const terrainHeight = opts.getHeight || getHeight;
  const colliders = [];
  const braziers = [];
  const materialState = [];

  const assets = {};
  for (const gltf of gltfs) {
    // each exported object is a node (Group of per-material meshes) directly under the scene
    for (const child of gltf.scene.children) {
      if (child.name && !assets[child.name]) assets[child.name] = child;
    }
  }
  enhanceMaterials(gltfs[0].scene, quality);
  enhanceMaterials(gltfs[1].scene, quality);

  // collect unique materials with base roughness for wetness
  const seen = new Set();
  for (const gltf of gltfs) {
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m || seen.has(m.uuid)) continue;
        seen.add(m.uuid);
        if (m.isMeshStandardMaterial && !/Flame|Ember|Crystal|Eye/.test(m.name)) {
          materialState.push({ mat: m, baseRough: m.roughness, baseColor: m.color.clone(), wetScale: /Wood|Leather|Pine|Autumn|Bush/.test(m.name) ? 0.25 : 0.55 });
        }
      }
    });
  }

  function addCollider(x, z, r) {
    colliders.push({ x, z, r });
  }

  function place(name, x, z, o = {}) {
    const src = assets[name];
    if (!src) {
      console.warn('Missing asset', name);
      return null;
    }
    const obj = src.clone(true);
    const s = o.scale ?? 1;
    const rot = o.rot ?? 0;
    const yoff = o.yoff ?? 0;
    obj.position.set(x, terrainHeight(x, z) + yoff, z);
    obj.rotation.set(0, rot, 0);
    obj.scale.setScalar(s);
    obj.traverse((m) => {
      if (m.isMesh) {
        m.castShadow = o.castShadow !== false;
        m.receiveShadow = true;
      }
    });
    obj.name = name + '_placed';
    scene.add(obj);

    // colliders
    const c = o.colliders;
    if (c === 'wall') {
      const len = o.length || 8;
      const n = 5;
      for (let i = 0; i < n; i++) {
        const lx = -len / 2 + 0.6 + (i / (n - 1)) * (len - 1.2);
        addCollider(x + Math.cos(rot) * lx * s, z - Math.sin(rot) * lx * s, 0.62 * s);
      }
    } else if (c === 'arch') {
      for (const side of [-1, 1]) {
        addCollider(x + Math.cos(rot) * 2.0 * side * s, z - Math.sin(rot) * 2.0 * side * s, 0.72 * s);
      }
    } else if (c === 'tower') {
      addCollider(x, z, (o.radius || 3.0) * s * 0.92);
    } else if (c === 'pillar') {
      addCollider(x, z, 0.62 * s);
    } else if (typeof c === 'number') {
      addCollider(x, z, c * s);
    }
    return obj;
  }

  // -------------------------------------------------------------------------
  // -------------------------------------------------------------------------
  // THE HOLLOW CROWN - uneven remains of a fallen castle on the plateau
  // (fewer, more intentional pieces; broken silhouette; mossy/aged feel)
  // -------------------------------------------------------------------------
  const R = {};
  // gate arch (south side, facing the path) - slightly skewed, one side feels heavier
  place('Arch', 0.2, -5.4, { rot: 0.04, scale: 1.0, colliders: 'arch', castShadow: true });
  // broken stairs climbing to the gate (kept aligned to walkable stair lift)
  place('Stairs', 0, 0.9, { rot: Math.PI, scale: 1.06, yoff: -0.32, castShadow: true });

  // front curtain walls - uneven heights/length feel via scale/rotation (one side more collapsed)
  place('Wall_A', -7.4, -8.0, { rot: 0.13, scale: 0.96, colliders: 'wall', length: 8 });
  place('Wall_B', 7.8, -7.8, { rot: -0.10, scale: 0.9, colliders: 'wall', length: 5.5 });

  // towers - intentionally unequal (one stout, one broken/lower, keep as fallen remains)
  place('Tower', -14.0, -16.4, { rot: 0.35, scale: 0.95, colliders: 'tower', radius: 3.0, yoff: -0.16 });
  place('Tower', 14.8, -19.0, { rot: 2.05, scale: 0.72, colliders: 'tower', radius: 3.0, yoff: -0.22 }); // lower, more ruined

  // central keep remnant (offset, not symmetrical)
  place('Tower', 1.4, -29.2, { rot: 0.75, scale: 1.08, colliders: 'tower', radius: 3.0, yoff: -0.2 });

  // side + rear walls (gaps create "fallen castle" read; varied pieces)
  place('Wall_C', -17.0, -25.4, { rot: Math.PI / 2 + 0.10, scale: 0.92, colliders: 'wall', length: 6.5 });
  place('Wall_B', 17.4, -27.2, { rot: -Math.PI / 2 + 0.08, scale: 0.85, colliders: 'wall', length: 5.5 });
  place('Wall_B', -14.8, -33.2, { rot: -0.72, scale: 0.82, colliders: 'wall', length: 5.5 });
  place('Wall_C', -6.0, -38.8, { rot: 0.22, scale: 0.9, colliders: 'wall', length: 6.5 });
  // leave a breach on the far side (no full enclosing wall) for silhouette/read

  // colonnade and fallen columns - fewer, more readable
  place('Pillar_Tall', -5.6, -14.2, { rot: 0.22, colliders: 'pillar' });
  place('Pillar_Broken', 5.2, -14.6, { rot: -0.45, colliders: 'pillar' });
  place('Pillar_Broken', -8.2, -33.0, { rot: 0.95, colliders: 'pillar' });
  place('Pillar_Broken', 6.0, -24.8, { rot: 0.18, colliders: 'pillar' });
  place('Pillar_Broken', 10.2, -35.2, { rot: 2.35, scale: 0.92, colliders: 'pillar' });

  // rubble - clustered, uneven (individual stones visible via asset detail)
  place('Rubble_A', -9.4, -9.6, { rot: 0.55, scale: 1.05 });
  place('Rubble_B', 9.8, -9.0, { rot: 2.0, scale: 0.85 });
  place('Rubble_A', -4.2, -31.2, { rot: 1.25, scale: 1.15 });
  place('Rubble_B', 11.8, -13.6, { rot: 1.7, scale: 1.1 });
  place('Rubble_B', -12.6, -27.4, { rot: 0.7, scale: 0.95 });
  place('Rubble_B', 15.8, -33.8, { rot: 1.0, scale: 1.15 });
  // a few fallen stones near breach to sell "collapsed" story
  place('Rubble_B', 3.8, -39.6, { rot: 0.4, scale: 0.75 });
  place('Rubble_A', 7.0, -12.2, { rot: 2.8, scale: 0.6 });

  // braziers (flames + light + glow sprite)
  const brazierSpots = [
    [-3.6, -5.6, 0.0],
    [3.6, -5.6, 0.0],
    [-4.6, -17.8, 0.0],
    [4.6, -17.8, 0.0],
  ];
  const flameSrc = assets['Flame'];
  brazierSpots.forEach(([bx, bz], i) => {
    const baseY = terrainHeight(bx, bz);
    place('Brazier', bx, bz, { rot: i * 1.1, colliders: 0.55 });
    const group = new THREE.Group();
    group.position.set(bx, baseY, bz);
    group.rotation.y = i * 1.1;
    let flame = null;
    if (flameSrc) {
      flame = flameSrc.clone(true);
      flame.position.set(0, 0, 0);
      flame.traverse((m) => {
        if (m.isMesh) {
          m.castShadow = false;
          m.receiveShadow = false;
        }
      });
      group.add(flame);
    }
    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture, color: 0xff9a45, blending: THREE.AdditiveBlending,
        transparent: true, depthWrite: false, opacity: 0.6, fog: true,
      })
    );
    glow.position.set(0, 2.05, 0);
    glow.scale.set(3.4, 3.4, 1);
    group.add(glow);
    const light = quality >= 0.75 ? new THREE.PointLight(0xff8a3c, 36, 22, 2.0) : null;
    if (light) {
      light.position.set(0, 2.15, 0);
      group.add(light);
    }
    scene.add(group);
    braziers.push({ group, glow, light, flame, seed: i * 2.13 });
  });

  // -------------------------------------------------------------------------
  // NATURE: scattered trees, boulders, bushes
  // -------------------------------------------------------------------------
  const rng = mulberry32(90417);
  const prng = mulberry32(51723);
  const occupied = [];
  const POND = RIVER.pond;
  const [RIVER_Z0, RIVER_Z1] = riverRange();
  function isDryLand(x, z, margin = 1.8) {
    if (Math.hypot(x - POND.x, z - POND.z) < POND.radius + 2.6 + margin) return false;
    if (z > RIVER_Z0 - margin && z < RIVER_Z1 + margin && Math.abs(x - riverCenterX(z)) < RIVER.halfWidth + margin) return false;
    return true;
  }
  function isFree(x, z, spacing) {
    for (let i = 0; i < occupied.length; i++) {
      const o = occupied[i];
      const dx = x - o.x;
      const dz = z - o.z;
      if (dx * dx + dz * dz < (spacing + o.s) * (spacing + o.s)) return false;
    }
    return true;
  }
  function scatter(names, count, spacing, scaleRange, radiusRange, addColliders, colliderR) {
    let placed = 0;
    let tries = 0;
    while (placed < count && tries < count * 40) {
      tries++;
      const a = rng() * Math.PI * 2;
      const rr = Math.sqrt(rng()) * radiusRange[1];
      if (rr < radiusRange[0]) continue;
      const x = Math.cos(a) * rr;
      const z = Math.sin(a) * rr;
      if (pathMask(x, z) > 0.08) continue;
      // keep the path shoulders clear for the fences, stepping stones & lanterns
      if (z > -7 && z < 48 && Math.abs(x - pathCenterX(z)) < 4.7) continue;
      const dc = Math.hypot(x - WORLD.castle.x, z - WORLD.castle.z);
      if (dc < 21) continue;
      if (Math.hypot(x - 0.8, z - 37) < 5) continue;
      if (!isDryLand(x, z, 2.0)) continue;
      if (getSlope(x, z) > 0.85) continue;
      if (!isFree(x, z, spacing)) continue;
      const name = names[Math.floor(rng() * names.length)];
      if (!assets[name]) continue;
      const s = scaleRange[0] + rng() * (scaleRange[1] - scaleRange[0]);
      const rot = rng() * Math.PI * 2;
      place(name, x, z, { rot, scale: s, yoff: -0.08, colliders: addColliders ? colliderR : undefined });
      occupied.push({ x, z, s: spacing * 0.5 });
      placed++;
    }
  }

  const low = quality < 0.75;
  scatter(['Autumn_A', 'Autumn_B', 'Autumn_A'], Math.round(28 * quality), 2.8, [0.9, 1.5], [18, 104], true, 0.42);
  scatter(['Pine_A', 'Pine_B', 'Pine_A', 'Pine_B'], Math.round(36 * quality), 2.6, [0.95, 1.55], [18, 108], true, 0.36);
  scatter(['TreeDead_A', 'TreeDead_B', 'TreeDead_A'], Math.round(6 * quality), 3.8, [0.8, 1.25], [26, 96], true, 0.48);
  scatter(['Rock_A', 'Rock_B', 'Rock_C', 'Rock_C'], Math.round(34 * quality), 2.2, [0.75, 1.5], [12, 108], true, 0.95);
  scatter(['Bush_A', 'Bush_A'], Math.round(48 * quality), 1.3, [0.8, 1.5], [8, 104], false, 0);

  // hand-placed landmark trees & arcane crystal clusters
  place('TreeDead_A', -6.8, 29.5, { rot: 0.4, scale: 1.1, yoff: -0.1, colliders: 0.5 });
  place('Autumn_B', 9.6, 31.0, { rot: 2.2, scale: 1.05, yoff: -0.1, colliders: 0.45 });
  place('Pine_A', -11.0, 39.0, { rot: 0.5, scale: 1.15, yoff: -0.1, colliders: 0.4 });
  place('Rock_C', 6.4, 26.0, { rot: 1.3, scale: 1.0, yoff: -0.12, colliders: 0.95 });

  const crystalSpots = [
    [-21.5, 12.5, 1.45], [19.2, 6.2, 1.25], [-27.0, -33.5, 1.3],
    [23.5, -35.0, 1.2], [3.8, -46.5, 1.5], [-33.0, 25.0, 1.1],
  ];
  const crystalLights = [];
  crystalSpots.forEach(([cx, cz, s], i) => {
    place(i % 2 === 0 ? 'Crystal_A' : 'Crystal_B', cx, cz, { rot: i * 1.7, scale: s, yoff: -0.1, colliders: 1.0 });
    if (i < 3 && quality >= 0.75) {
      const gy = terrainHeight(cx, cz);
      const light = new THREE.PointLight(0x4fd8ff, 16, 15, 2.0);
      light.position.set(cx, gy + 2.3, cz);
      scene.add(light);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture, color: 0x4fd8ff, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.32,
      }));
      glow.position.set(cx, gy + 1.7, cz);
      glow.scale.set(6, 6, 1);
      scene.add(glow);
      crystalLights.push({ light, glow, seed: i * 1.7, base: 16 });
    }
  });

  // -------------------------------------------------------------------------
  // cartoony procedural props — instanced for speed, cozy "small magic" mood
  // -------------------------------------------------------------------------
  const _m4 = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _p = new THREE.Vector3();
  const _s = new THREE.Vector3();
  const _e = new THREE.Euler();
  const _c = new THREE.Color();
  const pick = (arr) => arr[(prng() * arr.length) | 0];

  function instanced(geo, mat, items, { castShadow = false, receiveShadow = false, order = 0 } = {}) {
    if (!items.length) return null;
    const mesh = new THREE.InstancedMesh(geo, mat, items.length);
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      _p.set(it.x, it.y, it.z);
      _e.set(it.rx || 0, it.ry || 0, it.rz || 0);
      _q.setFromEuler(_e);
      _s.set(it.sx ?? it.s ?? 1, it.sy ?? it.s ?? 1, it.sz ?? it.s ?? 1);
      _m4.compose(_p, _q, _s);
      mesh.setMatrixAt(i, _m4);
      if (it.color !== undefined) mesh.setColorAt(i, _c.set(it.color));
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
  }
  const flatMat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...extra });

  // ---- cabro path is painted into terrain (not raised). Keep approach clear/readable. ----

  // ---- wooden fences lining the first stretches of the path ----------------
  const fencePosts = [], fenceRails = [];
  function addFenceRun(zStart, zEnd, side, step = 2.15) {
    let prev = null;
    for (let z = zStart; z >= zEnd - 0.001; z -= step) {
      const x = pathCenterX(z) + side * (3.3 + Math.sin(z * 0.45) * 0.1);
      const y = terrainHeight(x, z);
      fencePosts.push({ x, y: y + 0.36, z, ry: (prng() - 0.5) * 0.5, rz: (prng() - 0.5) * 0.1, sx: 0.13, sy: 0.8, sz: 0.13, color: 0xa9805a });
      occupied.push({ x, z, s: 0.9 });
      if (prev) {
        const dx = x - prev.x, dz = z - prev.z, dy = y - prev.y;
        const len = Math.hypot(dx, dz);
        const ry = Math.atan2(-dz, dx);
        for (const h of [0.3, 0.58]) {
          fenceRails.push({ x: (x + prev.x) / 2, y: (y + prev.y) / 2 + h, z: (z + prev.z) / 2, ry, rz: Math.atan2(dy, len), sx: len + 0.1, sy: 0.085, sz: 0.075, color: 0xbe9568 });
        }
      }
      prev = { x, y, z };
    }
  }
  addFenceRun(43.6, 36.4, -1);
  addFenceRun(35.4, 28.2, 1);
  addFenceRun(23.8, 16.4, -1);
  addFenceRun(20.6, 13.4, 1);
  instanced(new THREE.BoxGeometry(1, 1, 1), flatMat(0xffffff, { roughness: 0.9 }), fencePosts, { castShadow: true, receiveShadow: true });
  instanced(new THREE.BoxGeometry(1, 1, 1), flatMat(0xffffff, { roughness: 0.9 }), fenceRails, { castShadow: true });

  // ---- storybook lanterns along the path ------------------------------------
  const lanternPosts = [], lanternArms = [], lanternTops = [], lanternBodies = [];
  const lanterns = [];
  const lanternBodyMat = new THREE.MeshStandardMaterial({ color: 0xfff0c4, emissive: 0xffa63a, emissiveIntensity: 1.7, roughness: 0.4, flatShading: true });
  [
    { z: 39.5, side: 1 }, { z: 32.5, side: -1 }, { z: 24.5, side: 1 }, { z: 12.0, side: -1 }, { z: 5.6, side: -1 },
  ].forEach(({ z, side }, i) => {
    const x = pathCenterX(z) + side * 3.7;
    const y = terrainHeight(x, z);
    const dir = -side; // arm reaches toward the path
    lanternPosts.push({ x, y: y + 1.25, z, sx: 0.1, sy: 2.5, sz: 0.1, color: 0x6b4a33 });
    lanternPosts.push({ x, y: y + 0.1, z, sx: 0.36, sy: 0.2, sz: 0.36, color: 0x7d6d5f });
    lanternArms.push({ x: x + dir * 0.3, y: y + 2.42, z, sx: 0.62, sy: 0.075, sz: 0.075, color: 0x6b4a33 });
    const lx = x + dir * 0.56, ly = y + 2.06;
    lanternArms.push({ x: lx, y: ly + 0.25, z, sx: 0.03, sy: 0.28, sz: 0.03, color: 0x3a2c22 });
    lanternBodies.push({ x: lx, y: ly, z, sx: 0.26, sy: 0.34, sz: 0.26 });
    lanternTops.push({ x: lx, y: ly + 0.24, z, ry: Math.PI / 4, sx: 0.3, sy: 0.17, sz: 0.3, color: 0x4a3628 });
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture, color: 0xffb45a, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: 0.55 }));
    glow.position.set(lx, ly, z);
    glow.scale.set(2.6, 2.6, 1);
    scene.add(glow);
    lanterns.push({ glow, seed: i * 1.9 });
  });
  instanced(new THREE.BoxGeometry(1, 1, 1), flatMat(0xffffff, { roughness: 0.85 }), lanternPosts, { castShadow: true });
  instanced(new THREE.BoxGeometry(1, 1, 1), flatMat(0xffffff, { roughness: 0.85 }), lanternArms);
  instanced(new THREE.ConeGeometry(1, 1, 4), flatMat(0xffffff, { roughness: 0.82 }), lanternTops, { castShadow: true });
  instanced(new THREE.BoxGeometry(1, 1, 1), lanternBodyMat, lanternBodies);

  // ---- wayfinding signpost near the spawn meadow ----------------------------
  {
    const sx = pathCenterX(41.6) + 3.85, sz = 41.6, sy = terrainHeight(sx, sz);
    const sign = new THREE.Group();
    sign.position.set(sx, sy, sz);
    sign.rotation.y = -0.34;
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a6038, roughness: 0.85, flatShading: true });
    const woodLight = new THREE.MeshStandardMaterial({ color: 0xc59a66, roughness: 0.8, flatShading: true });
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.11, 2.2, 6), woodMat);
    post.position.y = 1.1; post.castShadow = true; sign.add(post);
    const board = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.34, 0.07), woodLight);
    board.position.set(0.36, 1.86, 0.06); board.rotation.z = 0.035; board.castShadow = true; sign.add(board);
    const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.3, 4), woodLight);
    arrow.rotation.set(0, Math.PI / 4, -Math.PI / 2); arrow.scale.set(1, 1, 0.32); arrow.position.set(0.99, 1.86, 0.06); arrow.castShadow = true; sign.add(arrow);
    const board2 = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.28, 0.07), woodLight);
    board2.position.set(-0.24, 1.5, 0.06); board2.rotation.z = -0.05; board2.castShadow = true; sign.add(board2);
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.2, 4), woodMat);
    cap.position.y = 2.28; cap.rotation.y = Math.PI / 4; sign.add(cap);
    const runeMat = new THREE.MeshStandardMaterial({ color: 0xaeeaff, emissive: 0x4fd8ff, emissiveIntensity: 1.1, roughness: 0.4 });
    for (let i = 0; i < 3; i++) {
      const rune = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.045, 0.02), runeMat);
      rune.position.set(0.2 + i * 0.24, 1.86, 0.1);
      rune.rotation.z = 0.035;
      sign.add(rune);
    }
    scene.add(sign);
    occupied.push({ x: sx, z: sz, s: 1.2 });
  }

  // ---- chunky storybook mushrooms -------------------------------------------
  {
    const spots = [[-18, 10, 1.15], [-10, 18, 0.85], [24, 14, 1.0], [36, 6, 0.9], [-30, -10, 1.2], [14, 28, 0.85], [-8, -44, 1.0], [30, -40, 1.1], [11.5, 17.5, 0.9], [-12.5, 31.5, 1.0]];
    const stems = [], caps = [], dots = [];
    const capCols = [0xff5f7a, 0xff8a4a, 0xb48cff, 0xff6b6b];
    spots.forEach(([x, z, sc], si) => {
      if (!isDryLand(x, z, 0.6)) return;
      const y = terrainHeight(x, z);
      const ry = prng() * Math.PI * 2;
      stems.push({ x, y: y + 0.3 * sc, z, ry, sx: 0.85 * sc, sy: 0.62 * sc, sz: 0.85 * sc, color: 0xfff0d8 });
      caps.push({ x, y: y + 0.58 * sc, z, ry, sx: sc, sy: 0.72 * sc, sz: sc, color: capCols[si % capCols.length] });
      for (let i = 0; i < 3; i++) { const a = (i / 3) * 6.283 + ry; dots.push({ x: x + Math.cos(a) * 0.3 * sc, y: y + 0.985 * sc, z: z + Math.sin(a) * 0.3 * sc, s: 0.105 * sc, color: 0xfff6e8 }); }
      for (let i = 0; i < 2; i++) { const a = 0.9 + ry + i * Math.PI; dots.push({ x: x + Math.cos(a) * 0.5 * sc, y: y + 0.855 * sc, z: z + Math.sin(a) * 0.5 * sc, s: 0.105 * sc, color: 0xfff6e8 }); }
    });
    instanced(new THREE.CylinderGeometry(0.17, 0.25, 1, 8), flatMat(0xffffff, { roughness: 0.85 }), stems, { castShadow: true });
    instanced(new THREE.SphereGeometry(0.62, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), flatMat(0xffffff, { roughness: 0.7 }), caps, { castShadow: true });
    instanced(new THREE.IcosahedronGeometry(1, 0), flatMat(0xffffff, { roughness: 0.6 }), dots);
  }

  // ---- wildflower patches (instanced blooms, stems and sunny hearts) --------
  const flowerSpots = [];
  {
    const good = (x, z) => {
      if (pathMask(x, z) > 0.04) return false;
      if (Math.hypot(x - WORLD.castle.x, z - WORLD.castle.z) < 23) return false;
      if (!isDryLand(x, z, 0.8)) return false;
      if (getSlope(x, z) > 0.7) return false;
      return true;
    };
    [[-4.6, 40.5], [5.2, 39.2], [-5.8, 33.5], [6.4, 31.5], [-6.8, 24.0], [6.6, 16.5], [-7.2, 11.5], [9.6, 8.0], [15.5, 24.0], [-14.0, 30.5], [21.0, 33.0], [-22.0, 36.0], [28.0, 22.0], [-19.5, 6.0], [12.0, -4.0], [-24.0, -8.0], [25.0, -10.0], [-16.0, 44.0], [17.0, 43.5], [36.0, 30.0]].forEach(([x, z]) => { if (good(x, z)) flowerSpots.push([x, z]); });
    const extra = Math.round(30 * Math.max(0.55, quality));
    let tries = 0;
    while (flowerSpots.length < 20 + extra && tries++ < 700) {
      const a = prng() * Math.PI * 2, rr = 8 + Math.sqrt(prng()) * 92;
      const x = Math.cos(a) * rr, z = Math.sin(a) * rr;
      if (good(x, z)) flowerSpots.push([x, z]);
    }
  }
  {
    const flowerStems = [], flowerBlooms = [], flowerHearts = [];
    const palette = [0xff6fb5, 0xffd257, 0x7fe4ff, 0xff8f7a, 0xbe9bff, 0xfff4f8, 0xffa63d, 0x7df2c6, 0xff9ad6];
    for (const [px, pz] of flowerSpots) {
      const colA = palette[(prng() * palette.length) | 0];
      const colB = prng() < 0.35 ? palette[(prng() * palette.length) | 0] : colA;
      const n = 5 + ((prng() * 4) | 0);
      const spread = 1.0 + prng() * 0.9;
      for (let i = 0; i < n; i++) {
        const a = prng() * Math.PI * 2, r = Math.sqrt(prng()) * spread;
        const fx = px + Math.cos(a) * r, fz = pz + Math.sin(a) * r;
        const fy = terrainHeight(fx, fz);
        const h = 0.3 + prng() * 0.3;
        const lx = (prng() - 0.5) * 0.3, lz = (prng() - 0.5) * 0.3;
        flowerStems.push({ x: fx, y: fy, z: fz, sx: 1, sy: h, sz: 1, rx: lz, rz: -lx, ry: prng() * 6.28 });
        flowerBlooms.push({ x: fx - lx * 0.25, y: fy + h + 0.03, z: fz + lz * 0.25, s: 0.72 + prng() * 0.6, rx: prng() * 0.9, ry: prng() * 6.28, rz: prng() * 0.9, color: prng() < 0.52 ? colA : colB });
        flowerHearts.push({ x: fx - lx * 0.25, y: fy + h + 0.085, z: fz + lz * 0.25, s: 0.8 + prng() * 0.45 });
      }
    }
    const stemGeo = new THREE.CylinderGeometry(0.022, 0.036, 1, 5, 1); stemGeo.translate(0, 0.5, 0);
    instanced(stemGeo, flatMat(0x4fae4f, { roughness: 0.9 }), flowerStems);
    instanced(new THREE.IcosahedronGeometry(0.17, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.55, flatShading: true, emissive: 0x2a1c1c, emissiveIntensity: 0.35 }), flowerBlooms);
    instanced(new THREE.OctahedronGeometry(0.075, 0), new THREE.MeshStandardMaterial({ color: 0xffe27a, emissive: 0xffae2a, emissiveIntensity: 0.7, roughness: 0.5, flatShading: true }), flowerHearts);
  }

  // ---- pond life: lily pads, lotus blossoms, cattail reeds ------------------
  {
    const padItems = [], lotusItems = [], reedStems = [], reedHeads = [];
    const padCols = [0x4fae62, 0x6cc472, 0x3d9a58, 0x86d07a];
    for (let i = 0; i < Math.round(18 * Math.max(0.6, quality)); i++) {
      // keep pads clear of the central channel where the stream joins the pond
      let x, z, tries = 0;
      do {
        const a = prng() * Math.PI * 2, rr = 2.2 + Math.sqrt(prng()) * 8.2;
        x = POND.x + Math.cos(a) * rr; z = POND.z + Math.sin(a) * rr;
        tries++;
      } while (Math.abs(x - riverCenterX(z)) < RIVER.halfWidth + 1.2 && tries < 12);
      const s = 0.55 + prng() * 0.5;
      const y = POND.level + 0.085;
      padItems.push({ x, y, z, ry: prng() * 6.28, sx: s, sy: 1, sz: s * (0.85 + prng() * 0.2), color: pick(padCols) });
      if (i < 6) lotusItems.push({ x: x + 0.1, y: y + 0.1, z, ry: prng() * 6.28, sx: 0.95, sy: 0.75, sz: 0.95, color: i % 2 ? 0xff9fd0 : 0xfff0f6 });
    }
    instanced(new THREE.CylinderGeometry(1, 1.04, 0.05, 10), flatMat(0xffffff, { roughness: 0.6 }), padItems);
    instanced(new THREE.OctahedronGeometry(0.24, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, flatShading: true, emissive: 0x40202e, emissiveIntensity: 0.4 }), lotusItems);
    const reedSpots = [];
    for (let i = 0; i < 16; i++) { const a = 1.7 + (i / 15) * 2.9 + (prng() - 0.5) * 0.14; const rr = POND.radius + 0.25 + prng() * 1.0; reedSpots.push([POND.x + Math.cos(a) * rr, POND.z + Math.sin(a) * rr]); }
    for (let i = 0; i < 12; i++) {
      const z = RIVER_Z0 + 6 + i * ((RIVER_Z1 - RIVER_Z0 - 20) / 11) + prng() * 1.4;
      if (Math.hypot(riverCenterX(z) - POND.x, z - POND.z) < POND.radius + 2) continue;
      const sgn = i % 2 ? 1 : -1;
      reedSpots.push([riverCenterX(z) + sgn * (RIVER.halfWidth + 0.25 + prng() * 0.35), z]);
    }
    for (const [x, z] of reedSpots) {
      const y = terrainHeight(x, z) - 0.06;
      const h = 1.0 + prng() * 0.8;
      const lean = (prng() - 0.5) * 0.16;
      reedStems.push({ x, y, z, sx: 1, sy: h, sz: 1, rx: lean, rz: (prng() - 0.5) * 0.16, color: prng() < 0.5 ? 0x7db857 : 0x5f9e48 });
      reedHeads.push({ x: x + lean * h * 0.4, y: y + h * 0.88, z, sx: 1, sy: 0.3, sz: 1, color: 0x7a4a2c });
    }
    const reedGeo = new THREE.CylinderGeometry(0.022, 0.04, 1, 5, 1); reedGeo.translate(0, 0.5, 0);
    instanced(reedGeo, flatMat(0xffffff, { roughness: 0.9 }), reedStems);
    instanced(new THREE.CylinderGeometry(0.075, 0.075, 1, 6), flatMat(0xffffff, { roughness: 0.9 }), reedHeads);
  }

  // ---- banners (kept away from the spawn camera line) -----------------------
  function addBanner(x, z, rot = 0) {
    const y = terrainHeight(x, z);
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.065, 3.3, 8), new THREE.MeshStandardMaterial({ color: 0x8a6a4a, roughness: 0.8 }));
    pole.position.y = 1.65; pole.castShadow = true; g.add(pole);
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 1.22, 4, 6), new THREE.MeshStandardMaterial({ color: 0x4fd8ff, side: THREE.DoubleSide, roughness: 0.7, emissive: 0x1a6f99, emissiveIntensity: 0.25 }));
    cloth.position.set(0.48, 2.25, 0); cloth.castShadow = true; g.add(cloth);
    const trim = new THREE.Mesh(new THREE.PlaneGeometry(0.86, 0.16, 4, 1), new THREE.MeshStandardMaterial({ color: 0xffd86b, side: THREE.DoubleSide, roughness: 0.6, emissive: 0xc98a20, emissiveIntensity: 0.3 }));
    trim.position.set(0.48, 1.66, 0.005); cloth.add(trim); trim.position.set(0, -0.59, 0.004);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), new THREE.MeshStandardMaterial({ color: 0xffd86b, emissive: 0xffb84a, emissiveIntensity: 0.3 }));
    tip.position.y = 3.35; g.add(tip);
    g.position.set(x, y, z); g.rotation.y = rot; scene.add(g);
    return { cloth, baseY: y };
  }
  const banners = [];
  [{ x: -5.9, z: 6.2, r: 0.2 }, { x: 5.9, z: 6.2, r: -0.2 }, { x: -18, z: -18, r: 0.8 }, { x: 18, z: -22, r: -0.6 }, { x: 6.6, z: 43.5, r: -0.5 }].forEach((b) => banners.push(addBanner(b.x, b.z, b.r)));

  // ---- floating rune stones hovering over the hero hill ---------------------
  const floaters = { mesh: null, base: [] };
  {
    const items = [];
    for (let i = 0; i < 6; i++) {
      const x = 44 + (prng() - 0.5) * 11, z = 18 + (prng() - 0.5) * 11;
      const baseY = terrainHeight(x, z) + 3.2 + prng() * 2.6;
      const s = 0.75 + prng() * 0.55;
      const rx = prng() * 3, ry = prng() * 3, rz = prng() * 3, seed = prng() * 10;
      floaters.base.push({ x, baseY, z, s, rx, ry, rz, seed });
      items.push({ x, y: baseY, z, rx, ry, rz, s });
    }
    floaters.mesh = instanced(new THREE.DodecahedronGeometry(0.8, 0), new THREE.MeshStandardMaterial({ color: 0xc4cde0, roughness: 0.5, flatShading: true, emissive: 0x5fc8ff, emissiveIntensity: 0.22 }), items, { castShadow: true });
  }

  // ---- drifting fireflies near the pond and flower patches ------------------
  const flyCount = Math.round(46 * Math.max(0.5, quality));
  const flyPos = new Float32Array(flyCount * 3);
  const flyCol = new Float32Array(flyCount * 3);
  const flySeed = [];
  let flyGeo, flyMat;
  {
    const cols = [0xfff0a0, 0xa8f6ff, 0xffb6e6, 0xd8ffb0].map((h) => new THREE.Color(h));
    for (let i = 0; i < flyCount; i++) {
      let x, z;
      if (i < flyCount * 0.45 || !flowerSpots.length) {
        const a = prng() * Math.PI * 2, rr = 2 + prng() * 13;
        x = POND.x + Math.cos(a) * rr; z = POND.z + Math.sin(a) * rr;
      } else {
        const s = flowerSpots[(prng() * flowerSpots.length) | 0];
        x = s[0] + (prng() - 0.5) * 4.5; z = s[1] + (prng() - 0.5) * 4.5;
      }
      const y = terrainHeight(x, z) + 0.8 + prng() * 1.7;
      flySeed.push({ x, y, z, ph: prng() * 6.28, sp: 0.4 + prng() * 0.7, rad: 0.6 + prng() * 1.2 });
      const c = cols[i % cols.length];
      flyCol[i * 3] = c.r; flyCol[i * 3 + 1] = c.g; flyCol[i * 3 + 2] = c.b;
      flyPos[i * 3] = x; flyPos[i * 3 + 1] = y; flyPos[i * 3 + 2] = z;
    }
    flyGeo = new THREE.BufferGeometry();
    flyGeo.setAttribute('position', new THREE.BufferAttribute(flyPos, 3));
    flyGeo.setAttribute('color', new THREE.BufferAttribute(flyCol, 3));
    flyMat = new THREE.PointsMaterial({ map: glowTexture || null, size: 0.62, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, vertexColors: true, sizeAttenuation: true });
    const flies = new THREE.Points(flyGeo, flyMat);
    flies.frustumCulled = false;
    flies.renderOrder = 6;
    scene.add(flies);
  }

  // -------------------------------------------------------------------------
  // water (stream/pond landmark)
  // -------------------------------------------------------------------------
  const waterGeo = new THREE.PlaneGeometry(40, 90, 1, 1);
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x58cfff, transparent: true, opacity: 0.72, roughness: 0.18, metalness: 0.05, emissive: 0x1a6ea8, emissiveIntensity: 0.25 });
  const water = new THREE.Mesh(waterGeo, waterMat);
  water.rotation.x = -Math.PI/2;
  water.position.set(-32, 1.65, 10);
  water.receiveShadow = false;
  scene.add(water);
  const pondGeo = new THREE.CircleGeometry(10, 28);
  const pond = new THREE.Mesh(pondGeo, waterMat.clone());
  pond.rotation.x = -Math.PI/2;
  pond.position.set(-34, 1.68, 18);
  scene.add(pond);

  // floating sparkles near crystals/water for cartoony magic feel
  const sparkleCount = Math.round(90 * (quality||1));
  const sparkleGeo = new THREE.BufferGeometry();
  const spos = new Float32Array(sparkleCount*3);
  for(let i=0;i<sparkleCount;i++){ spos[i*3]=(Math.random()-0.5)*120; spos[i*3+1]=3+Math.random()*10; spos[i*3+2]=(Math.random()-0.5)*120; }
  sparkleGeo.setAttribute('position', new THREE.BufferAttribute(spos,3));
  const sparkleMat = new THREE.PointsMaterial({ color:0xdffcff, size:0.22, transparent:true, opacity:0.75, depthWrite:false });
  const sparkles = new THREE.Points(sparkleGeo, sparkleMat);
  scene.add(sparkles);

  // -------------------------------------------------------------------------
  // animated world update
  // -------------------------------------------------------------------------
  let wetnessApplied = -1;
  const _fDummy = new THREE.Object3D();
  function update(dt, time, params) {
    // banners
    for(const b of banners){ if(b&&b.cloth){ b.cloth.rotation.y = Math.sin(time*1.6)*0.18; b.cloth.position.z = Math.sin(time*1.6)*0.04; } }
    // floaters (instanced) - bob + slow spin
    if (floaters.mesh && floaters.base.length) {
      for (let i = 0; i < floaters.base.length; i++) {
        const f = floaters.base[i];
        const bob = Math.sin(time * 1.2 + f.seed) * 0.35;
        _fDummy.position.set(f.x, f.baseY + bob, f.z);
        _fDummy.rotation.set(f.rx + time * 0.15, f.ry + time * 0.4, f.rz);
        _fDummy.scale.setScalar(f.s);
        _fDummy.updateMatrix();
        floaters.mesh.setMatrixAt(i, _fDummy.matrix);
      }
      floaters.mesh.instanceMatrix.needsUpdate = true;
    }
    // water shimmer
    water.material.emissiveIntensity = 0.2 + Math.sin(time*1.2)*0.05;
    pond.material.emissiveIntensity = 0.22 + Math.sin(time*1.4+1)*0.06;
    water.position.y = 1.62 + Math.sin(time*0.8)*0.04;
    pond.position.y = 1.66 + Math.sin(time*0.9+0.5)*0.04;
    sparkles.rotation.y += dt*0.01;
    sparkleMat.opacity = 0.45 + (0.25 + Math.sin(time*1.5)*0.15);
    // braziers
    for (const b of braziers) {
      const f1 = Math.sin(time * 9.0 + b.seed) * 0.5 + Math.sin(time * 14.3 + b.seed * 2.0) * 0.3;
      const f2 = Math.sin(time * 11.0 + b.seed * 3.0) * 0.5;
      if (b.light) {
        b.light.intensity = 34 + f1 * 7;
        b.light.position.x = Math.sin(time * 7.0 + b.seed) * 0.08;
      }
      b.glow.material.opacity = 0.5 + f1 * 0.08;
      b.glow.scale.setScalar(3.3 + f2 * 0.25);
      if (b.flame) {
        b.flame.rotation.y = time * 0.9 + b.seed;
        b.flame.scale.set(1 + f2 * 0.05, 1 + f1 * 0.09, 1 + f2 * 0.05);
      }
    }
    // crystals
    for (const c of crystalLights) {
      const p = 0.5 + 0.5 * Math.sin(time * 1.3 + c.seed);
      c.light.intensity = c.base * (0.72 + p * 0.5);
      c.glow.material.opacity = 0.24 + p * 0.16;
    }
    // wetness on all ruin / nature materials
    const wet = params.wetness || 0;
    if (Math.abs(wet - wetnessApplied) > 0.01) {
      wetnessApplied = wet;
      for (const ms of materialState) {
        ms.mat.roughness = ms.baseRough * (1 - ms.wetScale * 0.72 * wet);
        ms.mat.color.copy(ms.baseColor).multiplyScalar(1 - 0.2 * wet * (ms.wetScale > 0.4 ? 1 : 0.5));
      }
    }
  }

  return { colliders, braziers, crystalLights, materials: materialState, update, assets };
}
