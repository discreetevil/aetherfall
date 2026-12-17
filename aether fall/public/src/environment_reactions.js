// Aetherfall — environment reactions to spell impacts (surface response only).
// Subscribes to window 'aether:skillimpact' / 'aether:skillend' (COORDINATION.md §6.1).
// The spell's own ground decal (skills.js/vfx.js) is canonical: this module NEVER adds a
// second filled ground disc. It only (a) tints/roughens the terrain material, (b) draws
// thin ripple ring LINES, (c) spawns small surface glints/embers, (d) adds steam wisps on
// wet ground for fire/earth — all smoothly faded and restored within detail.persistence.
// Pooled, no per-frame allocations, no side effects until initEnvironmentReactions().

import * as THREE from 'three';

const MAX_REACTIONS = 12;
const GLINT_COUNT = 128;
const WISP_COUNT = 40;
const SCHOOLS = ['fire', 'frost', 'heal', 'lightning', 'wind', 'poison', 'earth', 'holy', 'arcane'];
const SCHOOL_BY_ID = {
  fireball: 'fire', icestorm: 'frost', heal: 'heal', lightning: 'lightning',
  wind_gust: 'wind', poison_cloud: 'poison', earthquake: 'earth',
  holy_light: 'holy', dark_shadow: 'arcane',
};
const DEFAULT_RADIUS = { fire: 2, frost: 3, heal: 4, lightning: 2.5, wind: 1, poison: 3, earth: 4, holy: 3, arcane: 5 };
const DEFAULT_PERSISTENCE = { fire: 3, frost: 4, heal: 6, lightning: 2, wind: 1, poison: 6, earth: 3, holy: 4, arcane: 8 };

// tint = terrain color multiplier at full strength; rough = roughness multiplier;
// glint = accent RGB (0..1); flags select embellishments.
const STYLE = {
  fire:      { tint: [0.52, 0.32, 0.22], rough: 0.82, glint: [1.00, 0.42, 0.12], ember: true, sparkle: true },
  frost:     { tint: [0.74, 0.91, 1.14], rough: 0.42, glint: [0.70, 0.93, 1.00], sparkle: true },
  heal:      { tint: [1.20, 1.14, 0.86], rough: 0.86, glint: [1.00, 0.90, 0.55], ring: true, sparkle: true },
  holy:      { tint: [1.24, 1.12, 0.80], rough: 0.82, glint: [1.00, 0.95, 0.72], ring: true, sparkle: true },
  lightning: { tint: [1.12, 0.92, 1.24], rough: 0.72, glint: [1.00, 0.45, 1.00], ring: true, sparkle: true, flicker: true },
  arcane:    { tint: [1.02, 0.84, 1.24], rough: 0.76, glint: [0.76, 0.52, 1.00], ring: true, sparkle: true, flicker: true },
  wind:      { tint: null,               rough: 1.00, glint: [0.84, 0.96, 1.00], ring: true },
  poison:    { tint: [0.80, 0.94, 0.72], rough: 0.90, glint: [0.66, 1.00, 0.36], sparkle: true },
  earth:     { tint: [0.74, 0.66, 0.56], rough: 1.16, glint: [0.86, 0.74, 0.56], ring: true, sparkle: true, dust: true },
};

function toSchool(value) {
  if (!value) return 'arcane';
  const k = String(value).toLowerCase();
  if (SCHOOL_BY_ID[k]) return SCHOOL_BY_ID[k];
  return SCHOOLS.indexOf(k) >= 0 ? k : 'arcane';
}

function smooth01(t) {
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
}

function makeSoftTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (!g) return null;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function initEnvironmentReactions(opts = {}) {
  const o = opts || {};
  const scene = o.scene || null;
  const terrain = o.terrain || null;
  const weather = o.weather || null;
  const player = o.player || null;
  const getHeight = o.getHeight || null;
  const getGroundHeight = o.getGroundHeight || null;
  let disposed = false;
  let clock = 0;
  let wetness = 0;

  // ---- terrain material snapshot (ground surface response) -----------------
  const matRecords = [];
  const addMaterial = (m) => {
    if (!m) return;
    if (Array.isArray(m)) { m.forEach(addMaterial); return; }
    if (!m.color || typeof m.roughness !== 'number') return;
    for (let i = 0; i < matRecords.length; i++) if (matRecords[i].mat === m) return;
    matRecords.push({ mat: m, baseColor: m.color.clone(), baseRoughness: m.roughness });
  };
  if (terrain) {
    addMaterial(terrain.material);
    if (terrain.mesh) addMaterial(terrain.mesh.material);
  }

  const groundHeightAt = (x, z, fallback) => {
    try {
      if (typeof getGroundHeight === 'function') {
        const h = getGroundHeight(x, z);
        if (Number.isFinite(h)) return h;
      }
      if (typeof getHeight === 'function') {
        const h = getHeight(x, z);
        if (Number.isFinite(h)) return h;
      }
    } catch (e) { /* tolerate missing terrain helpers */ }
    return Number.isFinite(fallback) ? fallback : 0;
  };

  // ---- pooled glints + steam wisps (one Points draw call each) --------------
  const softTex = scene ? makeSoftTexture() : null;
  const makePoints = (count, size, opacity) => {
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) pos[i * 3 + 1] = -999;
    const geo = new THREE.BufferGeometry();
    const pAttr = new THREE.BufferAttribute(pos, 3);
    const cAttr = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    pAttr.setUsage(THREE.DynamicDrawUsage);
    cAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', pAttr);
    geo.setAttribute('color', cAttr);
    const mat = new THREE.PointsMaterial({
      size, map: softTex || null, vertexColors: true, transparent: true, opacity,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
    });
    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    points.renderOrder = 7;
    scene.add(points);
    return { points, pAttr, cAttr };
  };
  const glints = scene ? makePoints(GLINT_COUNT, 0.24, 0.95) : null;
  const wisps = scene ? makePoints(WISP_COUNT, 1.15, 0.55) : null;

  // flat pool arrays: pos(3), col(3), base(3), vel(3), life, max, grav/sway
  const gPos = new Float32Array(GLINT_COUNT * 3), gCol = new Float32Array(GLINT_COUNT * 3);
  const gBase = new Float32Array(GLINT_COUNT * 3), gVel = new Float32Array(GLINT_COUNT * 3);
  const gLife = new Float32Array(GLINT_COUNT), gMax = new Float32Array(GLINT_COUNT);
  const gGrav = new Float32Array(GLINT_COUNT), gSway = new Float32Array(GLINT_COUNT);
  const wPos = new Float32Array(WISP_COUNT * 3), wCol = new Float32Array(WISP_COUNT * 3);
  const wBase = new Float32Array(WISP_COUNT * 3), wVel = new Float32Array(WISP_COUNT * 3);
  const wLife = new Float32Array(WISP_COUNT), wMax = new Float32Array(WISP_COUNT), wSway = new Float32Array(WISP_COUNT);
  for (let i = 0; i < GLINT_COUNT; i++) gPos[i * 3 + 1] = -999;
  for (let i = 0; i < WISP_COUNT; i++) wPos[i * 3 + 1] = -999;
  let gCursor = 0;
  let wCursor = 0;

  function spawnGlint(x, y, z, cr, cg, cb, vx, vy, vz, life, grav, sway) {
    let idx = -1;
    for (let n = 0; n < GLINT_COUNT; n++) {
      const i = (gCursor + n) % GLINT_COUNT;
      if (gLife[i] <= 0) { idx = i; gCursor = (i + 1) % GLINT_COUNT; break; }
    }
    if (idx < 0) return;
    const i3 = idx * 3;
    gPos[i3] = x; gPos[i3 + 1] = y; gPos[i3 + 2] = z;
    gVel[i3] = vx; gVel[i3 + 1] = vy; gVel[i3 + 2] = vz;
    gBase[i3] = cr; gBase[i3 + 1] = cg; gBase[i3 + 2] = cb;
    gCol[i3] = cr * 0.5; gCol[i3 + 1] = cg * 0.5; gCol[i3 + 2] = cb * 0.5;
    gLife[idx] = life; gMax[idx] = life; gGrav[idx] = grav; gSway[idx] = sway;
  }

  function spawnSteam(slot) {
    let idx = -1;
    for (let n = 0; n < WISP_COUNT; n++) {
      const i = (wCursor + n) % WISP_COUNT;
      if (wLife[i] <= 0) { idx = i; wCursor = (i + 1) % WISP_COUNT; break; }
    }
    if (idx < 0) return;
    const ang = Math.random() * 6.283;
    const rr = slot.radius * (0.15 + 0.7 * Math.random());
    const wx = slot.x + Math.cos(ang) * rr;
    const wz = slot.z + Math.sin(ang) * rr;
    const i3 = idx * 3;
    wPos[i3] = wx; wPos[i3 + 1] = groundHeightAt(wx, wz, slot.y) + 0.15; wPos[i3 + 2] = wz;
    wVel[i3] = (Math.random() - 0.5) * 0.35;
    wVel[i3 + 1] = 0.6 + Math.random() * 0.8;
    wVel[i3 + 2] = (Math.random() - 0.5) * 0.35;
    const b = 0.3 + 0.22 * wetness;
    wBase[i3] = b * 0.92; wBase[i3 + 1] = b * 0.96; wBase[i3 + 2] = b;
    wCol[i3] = 0; wCol[i3 + 1] = 0; wCol[i3 + 2] = 0;
    const life = 0.9 + Math.random() * 0.8;
    wLife[idx] = life; wMax[idx] = life; wSway[idx] = 0.2 + Math.random() * 0.35;
  }

  function spawnAmbient(slot, wet) {
    const st = slot.style;
    const ang = Math.random() * 6.283;
    const rr = slot.radius * (0.15 + 0.8 * Math.sqrt(Math.random()));
    const gx = slot.x + Math.cos(ang) * rr;
    const gz = slot.z + Math.sin(ang) * rr;
    const gy = groundHeightAt(gx, gz, slot.y) + 0.05 + Math.random() * 0.1;
    const wetGlint = wet > 0.15 && Math.random() < wet * 0.5;
    const j = 0.55 + Math.random() * 0.45;
    let cr, cg, cb, up, grav;
    if (wetGlint) {
      cr = 0.74 * j; cg = 0.88 * j; cb = 1.0 * j; up = 0.04 + Math.random() * 0.1; grav = 0.1;
    } else {
      cr = st.glint[0] * j; cg = st.glint[1] * j; cb = st.glint[2] * j;
      up = st.ember ? 0.3 + Math.random() * 0.55 : 0.14 + Math.random() * 0.4;
      grav = st.ember ? -0.14 : 0.3;
    }
    spawnGlint(gx, gy, gz, cr, cg, cb, (Math.random() - 0.5) * 0.22, up, (Math.random() - 0.5) * 0.22,
      wetGlint ? 0.45 + Math.random() * 0.5 : 0.55 + Math.random() * 0.75, grav, wetGlint ? 0.1 : 0.22);
  }

  // ---- reaction slots + pooled thin ripple ring lines (never filled discs) ---
  const slots = [];
  const ringMeshes = [];
  const ringGeo = scene ? new THREE.RingGeometry(0.94, 1.0, 48) : null;
  for (let i = 0; i < MAX_REACTIONS; i++) {
    const slot = {
      active: false, id: '', school: 'fire', style: STYLE.fire, x: 0, y: 0, z: 0,
      radius: 2, power: 0.6, persistence: 3, fadeOut: 0.6, age: 0, seed: 0, born: 0,
      weight: 0, sparkAcc: 0, wispAcc: 0, rings: [],
    };
    if (scene) {
      for (let r = 0; r < 2; r++) {
        const mat = new THREE.MeshBasicMaterial({
          color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, fog: false,
          depthWrite: false, blending: THREE.AdditiveBlending,
          polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        });
        const mesh = new THREE.Mesh(ringGeo, mat);
        mesh.rotation.x = -Math.PI / 2;
        mesh.visible = false;
        mesh.frustumCulled = false;
        mesh.renderOrder = 3;
        scene.add(mesh);
        slot.rings.push(mesh);
        ringMeshes.push(mesh);
      }
    }
    slots.push(slot);
  }
  let seq = 0;

  function deactivate(slot) {
    slot.active = false;
    slot.weight = 0;
    for (let r = 0; r < slot.rings.length; r++) {
      slot.rings[r].visible = false;
      slot.rings[r].material.opacity = 0;
    }
  }

  function emitBurst(slot) {
    const st = slot.style;
    if (st.sparkle) {
      const n = 10 + Math.round(8 * Math.min(1, slot.power));
      for (let k = 0; k < n; k++) {
        const ang = Math.random() * 6.283;
        const rr = slot.radius * (0.2 + 0.8 * Math.sqrt(Math.random()));
        const gx = slot.x + Math.cos(ang) * rr;
        const gz = slot.z + Math.sin(ang) * rr;
        const gy = groundHeightAt(gx, gz, slot.y) + 0.06 + Math.random() * 0.12;
        const j = 0.75 + Math.random() * 0.35;
        spawnGlint(gx, gy, gz, st.glint[0] * j, st.glint[1] * j, st.glint[2] * j,
          Math.cos(ang) * 0.25 + (Math.random() - 0.5) * 0.3,
          st.ember ? 0.35 + Math.random() * 0.6 : 0.15 + Math.random() * 0.45,
          Math.sin(ang) * 0.25 + (Math.random() - 0.5) * 0.3,
          0.5 + Math.random() * 0.9, st.ember ? -0.12 : 0.35, 0.25);
      }
    }
    // rain-wet ground: fire/earth impacts hiss up brief steam wisps
    if ((st.dust || st.ember) && wetness > 0.2) {
      const wn = Math.round(4 + 7 * wetness);
      for (let k = 0; k < wn; k++) spawnSteam(slot);
    }
  }

  function triggerImpact(detail) {
    if (disposed || !detail) return;
    const id = detail.id ? String(detail.id) : '';
    let school = detail.school ? String(detail.school).toLowerCase() : '';
    if (SCHOOLS.indexOf(school) < 0) school = toSchool(id || school);
    const st = STYLE[school];
    const p = detail.pos || (player && player.position) || {};
    const x = Number.isFinite(p.x) ? p.x : 0;
    const z = Number.isFinite(p.z) ? p.z : 0;
    const y = groundHeightAt(x, z, Number.isFinite(p.y) ? p.y : 0);
    const radius = Number.isFinite(detail.radius) ? Math.max(0.5, detail.radius) : (DEFAULT_RADIUS[school] || 2);
    const persistence = Number.isFinite(detail.persistence) ? Math.max(0.2, detail.persistence) : (DEFAULT_PERSISTENCE[school] || 3);
    const power = Number.isFinite(detail.power) ? Math.max(0, Math.min(1.2, detail.power)) : 0.5;
    // free slot, else evict oldest reaction
    let slot = null;
    for (let i = 0; i < MAX_REACTIONS; i++) if (!slots[i].active) { slot = slots[i]; break; }
    if (!slot) {
      slot = slots[0];
      for (let i = 1; i < MAX_REACTIONS; i++) if (slots[i].born < slot.born) slot = slots[i];
    }
    slot.active = true;
    slot.id = id; slot.school = school; slot.style = st;
    slot.x = x; slot.y = y; slot.z = z;
    slot.radius = radius; slot.power = power;
    slot.persistence = persistence; slot.fadeOut = Math.min(0.8, persistence * 0.4);
    slot.age = 0; slot.seed = Math.random() * 6.283; slot.born = ++seq;
    slot.weight = 0; slot.sparkAcc = 0; slot.wispAcc = 0;
    // lift ring slightly above the highest ground sample so it does not bury on slopes
    let ringY = y;
    for (let k = 0; k < 4; k++) {
      const a = k * 1.5708 + 0.785;
      const h = groundHeightAt(x + Math.cos(a) * radius * 0.8, z + Math.sin(a) * radius * 0.8, y);
      if (h > ringY) ringY = h;
    }
    for (let r = 0; r < slot.rings.length; r++) {
      const ring = slot.rings[r];
      ring.position.set(x, ringY + 0.07 + r * 0.012, z);
      ring.material.color.setRGB(st.glint[0], st.glint[1], st.glint[2]);
      ring.material.opacity = 0;
      ring.scale.setScalar(radius * 0.2);
      ring.visible = !!st.ring;
    }
    emitBurst(slot);
  }

  function triggerEnd(detail) {
    if (disposed || !detail) return;
    const id = detail.id ? String(detail.id) : '';
    const school = toSchool(detail.school || id);
    let best = null;
    for (let i = 0; i < MAX_REACTIONS; i++) {
      const s = slots[i];
      if (!s.active) continue;
      if (id && s.id && s.id !== id) continue;
      if (!id && s.school !== school) continue;
      if (!best || s.born > best.born) best = s;
    }
    if (!best) return;
    best.fadeOut = Math.min(best.fadeOut, 0.35);
    best.persistence = Math.min(best.persistence, best.age + 0.35);
  }

  const onImpact = (e) => triggerImpact(e && e.detail);
  const onEnd = (e) => triggerEnd(e && e.detail);
  if (typeof window !== 'undefined') {
    window.addEventListener('aether:skillimpact', onImpact);
    window.addEventListener('aether:skillend', onEnd);
  }

  // ---- per-frame updates -----------------------------------------------------
  function applyMaterial(tintR, tintG, tintB, roughMul, wet) {
    if (matRecords.length === 0) return;
    // align with main.js wet-ground baseline (color * (1 - 0.16w), roughness * (1 - 0.42w))
    const wetScalar = 1 - 0.16 * wet;
    const wetRough = 1 - 0.42 * wet;
    const cr = Math.max(0.3, Math.min(1.7, tintR)) * wetScalar;
    const cg = Math.max(0.3, Math.min(1.7, tintG)) * wetScalar;
    const cb = Math.max(0.3, Math.min(1.7, tintB)) * wetScalar;
    for (let i = 0; i < matRecords.length; i++) {
      const rec = matRecords[i];
      rec.mat.color.setRGB(rec.baseColor.r * cr, rec.baseColor.g * cg, rec.baseColor.b * cb);
      rec.mat.roughness = Math.max(0.08, Math.min(1, rec.baseRoughness * wetRough * roughMul));
    }
  }

  function updateGlints(d, now) {
    if (!glints) return;
    let dirty = false;
    for (let i = 0; i < GLINT_COUNT; i++) {
      if (gLife[i] <= 0) continue;
      dirty = true;
      gLife[i] -= d;
      const i3 = i * 3;
      if (gLife[i] <= 0) {
        gCol[i3] = gCol[i3 + 1] = gCol[i3 + 2] = 0;
        gPos[i3 + 1] = -999;
        continue;
      }
      const t = gLife[i] / gMax[i]; // 1 -> 0
      gVel[i3 + 1] -= gGrav[i] * d;
      gPos[i3] += gVel[i3] * d + Math.sin(now * 2.6 + i * 1.7) * gSway[i] * d;
      gPos[i3 + 1] += gVel[i3 + 1] * d;
      gPos[i3 + 2] += gVel[i3 + 2] * d + Math.cos(now * 2.2 + i * 2.1) * gSway[i] * d;
      const twinkle = 0.7 + 0.3 * Math.sin(now * (5 + (i & 3)) + i);
      const a = Math.min(1, (1 - t) * 9 + 0.15) * Math.min(1, t * 2.4) * twinkle;
      gCol[i3] = gBase[i3] * a; gCol[i3 + 1] = gBase[i3 + 1] * a; gCol[i3 + 2] = gBase[i3 + 2] * a;
    }
    if (dirty) { glints.pAttr.needsUpdate = true; glints.cAttr.needsUpdate = true; }
  }

  function updateWisps(d, now) {
    if (!wisps) return;
    let dirty = false;
    for (let i = 0; i < WISP_COUNT; i++) {
      if (wLife[i] <= 0) continue;
      dirty = true;
      wLife[i] -= d;
      const i3 = i * 3;
      if (wLife[i] <= 0) {
        wCol[i3] = wCol[i3 + 1] = wCol[i3 + 2] = 0;
        wPos[i3 + 1] = -999;
        continue;
      }
      const t = wLife[i] / wMax[i];
      wPos[i3] += wVel[i3] * d + Math.sin(now * 1.9 + i * 1.3) * wSway[i] * d;
      wPos[i3 + 1] += wVel[i3 + 1] * d;
      wPos[i3 + 2] += wVel[i3 + 2] * d + Math.cos(now * 1.6 + i * 1.9) * wSway[i] * d;
      const a = Math.min(1, (1 - t) * 6) * t * smooth01(t * 1.4);
      wCol[i3] = wBase[i3] * a; wCol[i3 + 1] = wBase[i3 + 1] * a; wCol[i3 + 2] = wBase[i3 + 2] * a;
    }
    if (dirty) { wisps.pAttr.needsUpdate = true; wisps.cAttr.needsUpdate = true; }
  }

  function update(dt, time, params) {
    if (disposed) return;
    const d = Number.isFinite(dt) ? Math.max(0, Math.min(dt, 0.1)) : 0;
    clock += d;
    const now = Number.isFinite(time) ? time : clock;
    let wet = 0;
    if (params && Number.isFinite(params.wetness)) wet = params.wetness;
    else if (weather) {
      if (weather.current && Number.isFinite(weather.current.wetness)) wet = weather.current.wetness;
      else if (Number.isFinite(weather.wetness)) wet = weather.wetness;
    }
    wetness = wet < 0 ? 0 : wet > 1 ? 1 : wet;

    let tintR = 1, tintG = 1, tintB = 1, roughMul = 1;
    for (let i = 0; i < MAX_REACTIONS; i++) {
      const s = slots[i];
      if (!s.active) continue;
      s.age += d;
      if (s.age >= s.persistence) { deactivate(s); continue; }
      const w = smooth01(s.age / 0.1) * smooth01((s.persistence - s.age) / Math.max(0.05, s.fadeOut));
      s.weight = w;
      const st = s.style;

      // (a) terrain material response
      if (st.tint) {
        let strength = w * (0.55 + 0.45 * Math.min(1, s.power));
        if (s.school === 'frost') strength *= 1 + 0.35 * wetness; // wet ground frosts harder/cooler
        if (st.flicker) {
          const flick = Math.exp(-s.age * 2.4) * (0.55 + 0.45 * Math.sin(s.age * 47 + s.seed)) + 0.18;
          strength *= flick;
        }
        tintR *= 1 + (st.tint[0] - 1) * strength;
        tintG *= 1 + (st.tint[1] - 1) * strength;
        const tb = st.tint[2] + (s.school === 'frost' ? 0.08 * wetness : 0);
        tintB *= 1 + (tb - 1) * strength;
        roughMul *= 1 + (st.rough - 1) * strength;
      }

      // (b) thin ripple ring lines
      if (st.ring && s.rings.length) {
        const pulse = 0.55 + 0.45 * Math.min(1, s.power);
        for (let r = 0; r < s.rings.length; r++) {
          const ring = s.rings[r];
          let scale, alpha;
          if (s.school === 'wind') {
            const period = 0.85 + r * 0.28;
            const ph = ((s.age + r * 0.45) / period) % 1;
            scale = s.radius * (0.18 + 0.88 * ph);
            alpha = (1 - ph) * (1 - ph) * 0.55 * w * pulse;
          } else if (r === 0) {
            const ph = Math.min(1, s.age / 0.55);
            const e = 1 - (1 - ph) * (1 - ph);
            scale = s.radius * (0.16 + 0.86 * e);
            alpha = (1 - ph) * (1 - ph) * 0.6 * pulse * (0.6 + 0.4 * w);
          } else {
            const ph = (s.age / 1.5) % 1;
            scale = s.radius * (0.35 + 0.65 * ph);
            alpha = (1 - ph) * 0.22 * pulse * w;
          }
          ring.scale.setScalar(scale);
          ring.material.opacity = alpha;
          ring.visible = alpha > 0.004;
        }
      }

      // (c) surface glints/embers + wet-ground shimmer + hiss steam
      if (d > 0) {
        const baseRate = st.sparkle ? 2.6 + 4.2 * Math.min(1, s.power) : 0;
        const wetRate = wetness > 0.15 ? wetness * 3.4 : 0;
        s.sparkAcc += d * (baseRate + wetRate) * (0.35 + 0.65 * w);
        let guard = 0;
        while (s.sparkAcc >= 1 && guard++ < 3) { s.sparkAcc -= 1; spawnAmbient(s, wetness); }
        if ((st.dust || st.ember) && wetness > 0.2 && s.age < Math.min(1.1, s.persistence * 0.5)) {
          s.wispAcc += d * (3 + 5 * wetness);
          let wg = 0;
          while (s.wispAcc >= 1 && wg++ < 2) { s.wispAcc -= 1; spawnSteam(s); }
        }
      }
    }

    applyMaterial(tintR, tintG, tintB, roughMul, wetness);
    updateGlints(d, now);
    updateWisps(d, now);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (typeof window !== 'undefined') {
      window.removeEventListener('aether:skillimpact', onImpact);
      window.removeEventListener('aether:skillend', onEnd);
    }
    for (let i = 0; i < matRecords.length; i++) {
      const rec = matRecords[i];
      rec.mat.color.copy(rec.baseColor);
      rec.mat.roughness = rec.baseRoughness;
    }
    const kill = (pts) => {
      if (!pts) return;
      if (pts.points.parent) pts.points.parent.remove(pts.points);
      pts.points.geometry.dispose();
      pts.points.material.dispose();
    };
    kill(glints);
    kill(wisps);
    if (softTex) softTex.dispose();
    for (let i = 0; i < ringMeshes.length; i++) {
      const m = ringMeshes[i];
      if (m.parent) m.parent.remove(m);
      m.material.dispose();
    }
    if (ringGeo) ringGeo.dispose();
    for (let i = 0; i < MAX_REACTIONS; i++) {
      slots[i].active = false;
      slots[i].rings.length = 0;
    }
  }

  return {
    update,
    dispose,
    get activeCount() {
      let n = 0;
      for (let i = 0; i < MAX_REACTIONS; i++) if (slots[i].active) n++;
      return n;
    },
  };
}
