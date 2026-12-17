import * as THREE from 'three';
import { createVFX } from './vfx.js';

/**
 * Enum for skill effect types
 */
const EffectType = {
  PROJECTILE: 'projectile',
  AREA: 'area',
  LINEAR: 'linear',
  STRIKE: 'strike',
};

/**
 * Status effect types
 */
const StatusEffect = {
  SLOW: 'slow',
  BURN: 'burn',
  POISON: 'poison',
  FROSTBITE: 'frostbite'
};

const VFX_KIND = {
  fireball: 'projectile',
  icestorm: 'area',
  heal: 'area',
  lightning: 'strike',
  wind_gust: 'projectile',
  poison_cloud: 'area',
  earthquake: 'area',
  holy_light: 'area',
  dark_shadow: 'projectile',

  // New skills
  supa_nova: 'area',
  explosion_reference: 'projectile',
  destructive_laser: 'projectile',
  spirit_bomb: 'area',
  nova_burst: 'projectile',

  // 20 Additional Skills
  meteor:        'area',
  blizzard:      'area',
  thunderstorm:  'strike',
  arcane_blast:  'projectile',
  shadow_bolt:   'projectile',
  holy_radiance: 'area',
  poison_nova:   'area',
  earth_tremor:  'area',
  wind_cyclone:  'projectile',
  frost_nova:    'area',
  divine_smite:  'strike',
  draconic_breath:'projectile',
  soul_fire:     'projectile',
  mana_burst:    'area',
  obsidian_shield:'strike',
  tempest:       'projectile',
  comet:         'projectile',
  inferno:       'area',
  glacier:       'area',
  lightning_chain:'projectile',
  nova:          'area',
};

const VFX_PRESET = {
  fireball:     { color: 0xff7a2f, accent: 0xffd36a, ringColor: 0xffb04a, decalColor: 0x2a1208, smoke: true,  lightIntensity: 11, lightDistance: 12, anticipation: 0.16, hold: 0.06, dissipation: 1.1 },
  icestorm:     { color: 0x9fd8ff, accent: 0xdff6ff, ringColor: 0xbfe9ff, decalColor: 0xbfe9ff, smoke: false, lightIntensity: 9,  lightDistance: 13, anticipation: 0.22, hold: 0.08, dissipation: 1.2 },
  heal:         { color: 0xf5d37a, accent: 0xfff6d8, ringColor: 0xffe8a8, decalColor: 0xf5c03b, smoke: false, lightIntensity: 7,  lightDistance: 10, anticipation: 0.22, hold: 0.10, dissipation: 1.4 },
  lightning:    { color: 0xd19fdd, accent: 0x8ff6ff, ringColor: 0xc98bff, decalColor: 0x6a2ea8, smoke: false, lightIntensity: 13, lightDistance: 12, anticipation: 0.12, hold: 0.05, dissipation: 0.7 },
  wind_gust:    { color: 0xdff6ff, accent: 0xbfefff, ringColor: 0xdff6ff, decalColor: null,     smoke: false, lightIntensity: 5,  lightDistance: 8,  anticipation: 0.10, hold: 0.04, dissipation: 0.6 },
  poison_cloud: { color: 0x9adf5a, accent: 0xd6ff8a, ringColor: 0x8fd45a, decalColor: 0x2e4a16, smoke: true,  lightIntensity: 6,  lightDistance: 10, anticipation: 0.20, hold: 0.10, dissipation: 1.0 },
  earthquake:   { color: 0xc89b62, accent: 0xf0d0a0, ringColor: 0xd6b07a, decalColor: 0x5a3a22, smoke: true,  lightIntensity: 5,  lightDistance: 10, anticipation: 0.18, hold: 0.08, dissipation: 1.1 },
  holy_light:   { color: 0xfff0b0, accent: 0xffffff, ringColor: 0xffe89a, decalColor: 0xf5c03b, smoke: false, lightIntensity: 10, lightDistance: 12, anticipation: 0.20, hold: 0.10, dissipation: 1.2 },
  dark_shadow:  { color: 0x8b5cf6, accent: 0xd19fdd, ringColor: 0x982dd2, decalColor: 0x2a1038, smoke: true,  lightIntensity: 7,  lightDistance: 10, anticipation: 0.16, hold: 0.06, dissipation: 0.9 },

  // New skill presets
  supa_nova:     { color: 0xffd700, accent: 0xffedb3, ringColor: 0xffb300, decalColor: 0x4a0f00, smoke: true,  lightIntensity: 15, lightDistance: 15, anticipation: 0.20, hold: 0.10, dissipation: 1.5 },
  explosion_reference: { color: 0xff4500, accent: 0xff6b4a, ringColor: 0xff8c00, decalColor: 0x2a0f00, smoke: true,  lightIntensity: 12, lightDistance: 13, anticipation: 0.14, hold: 0.05, dissipation: 1.0 },
  destructive_laser: { color: 0xffec66, accent: 0xffa726, ringColor: 0xffd400, decalColor: 0x3a2a00, smoke: true,  lightIntensity: 10, lightDistance: 20, anticipation: 0.10, hold: 0.08, dissipation: 1.2 },
  spirit_bomb:   { color: 0xe5e5e5, accent: 0xffffff, ringColor: 0xbfbfbf, decalColor: 0x2a2a2a, smoke: false, lightIntensity: 14, lightDistance: 18, anticipation: 0.30, hold: 0.20, dissipation: 2.0 },
  nova_burst:    { color: 0xffa500, accent: 0xffd6a5, ringColor: 0xff8c00, decalColor: 0x3a2500, smoke: true,  lightIntensity: 9,  lightDistance: 10, anticipation: 0.12, hold: 0.05, dissipation: 0.8 },

  // ===== 20 New Skills =====
  meteor:        { color: 0xffa500, accent: 0xff6b2c, ringColor: 0xff8c00, decalColor: 0x3a2500, smoke: true,  lightIntensity: 10, lightDistance: 12, anticipation: 0.25, hold: 0.15, dissipation: 1.6 },
  blizzard:      { color: 0x89cff0, accent: 0xcaf0ff, ringColor: 0x7de4ff, decalColor: 0x1a3a5c, smoke: false, lightIntensity: 10, lightDistance: 15, anticipation: 0.30, hold: 0.20, dissipation: 1.8 },
  thunderstorm:  { color: 0xffd700, accent: 0xffffff, ringColor: 0xffedb3, decalColor: 0x4a0f00, smoke: true,  lightIntensity: 12, lightDistance: 18, anticipation: 0.18, hold: 0.12, dissipation: 1.5 },
  arcane_blast:  { color: 0xbc13fe, accent: 0xf0a5ff, ringColor: 0xff00ff, decalColor: 0x8a0fbf, smoke: true,  lightIntensity: 9,   lightDistance: 10, anticipation: 0.20, hold: 0.10, dissipation: 1.2 },
  shadow_bolt:   { color: 0x6c5ce7, accent: 0xa855f7, ringColor: 0x9b59b6, decalColor: 0x3d1a5c, smoke: true,  lightIntensity: 7,   lightDistance: 8,  anticipation: 0.15, hold: 0.08, dissipation: 1.0 },
  holy_radiance: { color: 0xffd700, accent: 0xfff9e7, ringColor: 0xfff1c2, decalColor: 0xfdd835, smoke: false, lightIntensity: 11, lightDistance: 14, anticipation: 0.22, hold: 0.12, dissipation: 1.5 },
  poison_nova:   { color: 0x64dd17, accent: 0xc0ff99, ringColor: 0x81c784, decalColor: 0x3e5e00, smoke: true,  lightIntensity: 6,   lightDistance: 9,  anticipation: 0.25, hold: 0.15, dissipation: 1.8 },
  earth_tremor:  { color: 0x795548, accent: 0xc9a46a, ringColor: 0xffb74d, decalColor: 0x5d4037, smoke: true,  lightIntensity: 5,   lightDistance: 10, anticipation: 0.30, hold: 0.25, dissipation: 1.6 },
  wind_cyclone:  { color: 0x00bcd4, accent: 0x81d4fa, ringColor: 0x4dd0e1, decalColor: null,     smoke: true,  lightIntensity: 6,   lightDistance: 12, anticipation: 0.15, hold: 0.10, dissipation: 1.5 },
  frost_nova:    { color: 0xe91e63, accent: 0xff8a65, ringColor: 0xc2185c, decalColor: 0xa7001d, smoke: false, lightIntensity: 9,   lightDistance: 8,  anticipation: 0.28, hold: 0.18, dissipation: 1.8 },
  divine_smite:  { color: 0xffd700, accent: 0xfff3e0, ringColor: 0xfff1e6, decalColor: 0xfffafafa, smoke: false, lightIntensity: 10, lightDistance: 16, anticipation: 0.20, hold: 0.12, dissipation: 1.5 },
  draconic_breath:{ color: 0xff5252, accent: 0xff0000, ringColor: 0xff9800, decalColor: 0xbf360c, smoke: true,  lightIntensity: 13, lightDistance: 25, anticipation: 0.20, hold: 0.25, dissipation: 3.0 },
  soul_fire:     { color: 0xff0000, accent: 0xffab40, ringColor: 0xff5722, decalColor: 0x7b1f2d, smoke: true,  lightIntensity: 8,   lightDistance: 10, anticipation: 0.18, hold: 0.12, dissipation: 1.5 },
  mana_burst:    { color: 0x00e676, accent: 0x8cff9e, ringColor: 0x0a0dff, decalColor: 0x00bfa5, smoke: false, lightIntensity: 7,   lightDistance: 9,  anticipation: 0.15, hold: 0.08, dissipation: 1.0 },
  obsidian_shield:{ color: 0x212121, accent: 0x9e9e9e, ringColor: 0xc9c8c8, decalColor: 0x607d8b, smoke: false, lightIntensity: 3,   lightDistance: 5,  anticipation: 0.05, hold: 0.50, dissipation: 3.0 },
  tempest:       { color: 0x009688, accent: 0x00bcd4, ringColor: 0xffa500, decalColor: null,     smoke: true,  lightIntensity: 8,   lightDistance: 14, anticipation: 0.12, hold: 0.08, dissipation: 1.2 },
  comet:         { color: 0xffea00, accent: 0xfff176, ringColor: 0xffd700, decalColor: 0xfff176, smoke: true,  lightIntensity: 15, lightDistance: 30, anticipation: 0.35, hold: 0.20, dissipation: 2.5 },
  inferno:       { color: 0xff5722, accent: 0xff9800, ringColor: 0xffc9a9, decalColor: 0xbf360c, smoke: true,  lightIntensity: 14, lightDistance: 20, anticipation: 0.20, hold: 0.25, dissipation: 3.0 },
  glacier:       { color: 0x03a9f4, accent: 0x8cdefd, ringColor: 0x82a0ff, decalColor: 0x1a237e, smoke: false, lightIntensity: 8,   lightDistance: 11, anticipation: 0.25, hold: 0.20, dissipation: 2.2 },
  lightning_chain:{ color: 0xffeb3b, accent: 0xfff176, ringColor: 0xffa0f0, decalColor: 0xff5722, smoke: true,  lightIntensity: 10, lightDistance: 15, anticipation: 0.10, hold: 0.05, dissipation: 1.5 },
  nova:          { color: 0xffd700, accent: 0xffedb3, ringColor: 0xffb300, decalColor: 0x4a0f00, smoke: true,  lightIntensity: 20, lightDistance: 25, anticipation: 0.30, hold: 0.25, dissipation: 2.2 },
};

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

/**
 * Represents a single skill/spell in the game.
 */
export class Skill {
  constructor(manager, data) {
    this.manager = manager;
    this.id = data.id;
    this.name = data.name;
    this.description = data.description || '';
    this.castTime = data.castTime !== undefined ? data.castTime : 0.5;
    this.cooldown = data.cooldown !== undefined ? data.cooldown : 0;
    this.damage = data.damage !== undefined ? data.damage : 0;
    this.radius = data.radius !== undefined ? data.radius : 1;
    this.effectType = data.effectType || EffectType.AREA;
    this.launchEffect = data.launchEffect; // function(startPos, direction, skill)
    this.impactEffect = data.impactEffect; // function(hitPos, skill)
    this.persistence = data.persistence !== undefined ? data.persistence : 0; // seconds the effect lingers
    this.statusEffects = data.statusEffects || [];
    this.active = false;
    this.cooldownTimer = null;
    this.persistenceLeft = 0;
    this.launchObjects = []; // Three.js objects to clean up
    this.impactObjects = [];
    this.terrainModifications = []; // tracked for compatibility
    this._projectile = null;
  }

  get kind() {
    return VFX_KIND[this.id] || this.effectType || EffectType.AREA;
  }

  get preset() {
    return VFX_PRESET[this.id] || VFX_PRESET.fireball;
  }

  cast(startPos, direction) {
    if (this.active) return;
    if (this.cooldown > 0 && this.manager.cooldowns.has(this.id)) {
      const exp = this.manager.cooldowns.get(this.id);
      if (performance.now() < exp) return;
    }
    this.active = true;
    this.persistenceLeft = 0;
    this._projectile = null;

    this._dispatchBus('aether:skillcast', { id: this.id, pos: { x: startPos.x, y: startPos.y, z: startPos.z } });

    // anticipation cue (small, time-scaled visual handled by vfx impact/cast pulse)
    if (this.manager.vfx) {
      this.manager.vfx.spawnImpact({
        id: this.id + '_cast',
        position: startPos.clone(),
        radius: Math.max(0.6, this.radius * 0.35),
        color: this.preset.color,
        accent: this.preset.accent,
        ringColor: this.preset.ringColor,
        decalColor: null,
        anticipation: clamp(this.castTime * 0.2, 0.08, 0.2),
        hold: 0.03,
        dissipation: 0.25,
        persistence: 0,
        count: 10,
        lightIntensity: Math.max(2, this.preset.lightIntensity * 0.35),
        lightDistance: 6,
        smoke: false,
      });
    }

    if (this.launchEffect) {
      this.launchEffect(startPos, direction, this);
    }

    this.manager.startCooldown(this);
    this._execute(startPos.clone(), direction ? direction.clone() : new THREE.Vector3(0, 0, 1));
  }

  _execute(startPos, direction) {
    const kind = this.kind;
    if (kind === EffectType.PROJECTILE || kind === 'projectile') {
      this._spawnProjectile(startPos, direction);
    } else {
      // area/strike: impact at target/start position
      this._triggerImpact(startPos.clone());
      this._beginPersistence();
    }
  }

  _spawnProjectile(startPos, direction) {
    const radius = 0.18;
    const coreGeo = new THREE.SphereGeometry(radius, 12, 12);
    const coreMat = new THREE.MeshStandardMaterial({
      color: this.preset.color,
      emissive: new THREE.Color(this.preset.accent),
      emissiveIntensity: 2.2,
      roughness: 0.25,
      metalness: 0.05,
    });
    const mesh = new THREE.Mesh(coreGeo, coreMat);
    mesh.position.copy(startPos);
    mesh.castShadow = false;

    // glow shell
    const glowGeo = new THREE.SphereGeometry(radius * 2.2, 10, 10);
    const glowMat = new THREE.MeshBasicMaterial({
      color: this.preset.color,
      transparent: true,
      opacity: 0.28,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const glow = new THREE.Mesh(glowGeo, glowMat);
    mesh.add(glow);

    // simple trail points
    const trailCount = 18;
    const trailGeo = new THREE.BufferGeometry();
    const trailPos = new Float32Array(trailCount * 3);
    for (let i = 0; i < trailCount; i++) {
      trailPos[i * 3] = startPos.x;
      trailPos[i * 3 + 1] = startPos.y;
      trailPos[i * 3 + 2] = startPos.z;
    }
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPos, 3));
    const trailMat = new THREE.PointsMaterial({
      color: this.preset.accent,
      size: 0.12,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const trail = new THREE.Points(trailGeo, trailMat);
    trail.frustumCulled = false;
    this.manager.scene.add(trail);

    const light = this.manager.vfx ? this.manager.vfx._getLight() : null;
    if (light) {
      light.color.set(this.preset.color);
      light.intensity = Math.max(2, this.preset.lightIntensity * 0.5);
      light.distance = 8;
      light.position.copy(startPos);
    }

    this.manager.scene.add(mesh);
    this.launchObjects.push(mesh, trail);

    this._projectile = {
      mesh, trail, trailPos, trailIndex: 0, light,
      dir: direction.clone().normalize(),
      speed: 20,
      age: 0,
      maxAge: 5,
      lastPos: startPos.clone(),
    };
  }

  _updateProjectile(dt) {
    const p = this._projectile;
    if (!p) return;
    p.age += dt;
    if (p.age > p.maxAge) {
      this._destroyProjectile();
      this._endSkill();
      return;
    }
    const move = p.dir.clone().multiplyScalar(p.speed * dt);
    p.mesh.position.add(move);
    p.mesh.rotation.x += dt * 4;
    p.mesh.rotation.y += dt * 6;
    if (p.light) p.light.position.copy(p.mesh.position);

    // trail ring buffer
    const i3 = (p.trailIndex % 18) * 3;
    p.trailPos[i3] = p.mesh.position.x;
    p.trailPos[i3 + 1] = p.mesh.position.y;
    p.trailPos[i3 + 2] = p.mesh.position.z;
    p.trailIndex++;
    p.trail.geometry.attributes.position.needsUpdate = true;

    // simple collision: ground hit or out of play radius
    const h = this.manager.getHeight(p.mesh.position.x, p.mesh.position.z);
    const r = Math.hypot(p.mesh.position.x - (this.manager.WORLD?.castle?.x || 0), p.mesh.position.z - (this.manager.WORLD?.castle?.z || 0));
    const outOfBounds = r > (this.manager.WORLD?.playRadius || 120) + 20;
    if (p.mesh.position.y <= h + 0.25 || outOfBounds) {
      const hitPos = p.mesh.position.clone();
      hitPos.y = Math.max(hitPos.y, h + 0.1);
      this._destroyProjectile();
      this._triggerImpact(hitPos);
      this._beginPersistence();
    }
  }

  _destroyProjectile() {
    const p = this._projectile;
    if (!p) return;
    if (p.mesh) { this.manager.scene.remove(p.mesh); p.mesh.geometry.dispose(); p.mesh.material.dispose(); }
    if (p.trail) { this.manager.scene.remove(p.trail); p.trail.geometry.dispose(); p.trail.material.dispose(); }
    if (p.light && this.manager.vfx) this.manager.vfx._releaseLight(p.light);
    this.launchObjects = this.launchObjects.filter(o => o !== p.mesh && o !== p.trail);
    this._projectile = null;
  }

  _triggerImpact(hitPos) {
    this._dispatchBus('aether:skillimpact', { id: this.id, x: hitPos.x, y: hitPos.y, z: hitPos.z, radius: this.radius });

    if (this.impactEffect) {
      this.impactEffect(hitPos, this);
      return;
    }

    const preset = this.preset;
    if (this.manager.vfx) {
      this.manager.vfx.spawnImpact({
        id: this.id,
        position: hitPos.clone(),
        radius: this.radius,
        color: preset.color,
        accent: preset.accent,
        ringColor: preset.ringColor,
        decalColor: preset.decalColor,
        anticipation: 0.05,
        hold: preset.hold,
        dissipation: preset.dissipation,
        persistence: this.persistence || 0,
        count: Math.round(clamp(this.radius * 28, 24, 90)),
        lightIntensity: preset.lightIntensity,
        lightDistance: preset.lightDistance,
        smoke: !!preset.smoke,
      });
    } else {
      // fallback: minimal visible marker
      this._fallbackImpact(hitPos);
    }
  }

  _fallbackImpact(hitPos) {
    const geo = new THREE.RingGeometry(this.radius * 0.4, this.radius, 24);
    const mat = new THREE.MeshBasicMaterial({ color: this.preset.color, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(geo, mat); m.rotation.x = -Math.PI/2; m.position.copy(hitPos); m.position.y = this.manager.getHeight(hitPos.x, hitPos.z) + 0.05;
    this.manager.scene.add(m); this.impactObjects.push(m);
  }

  _beginPersistence() {
    this.persistenceLeft = Math.max(0, this.persistence || 0);
    if (this.persistenceLeft <= 0) {
      // no lingering gameplay effect; end after a short beat so active flag clears
      this.persistenceLeft = 0.01;
    }
  }

  _dispatchBus(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail })); } catch (_) {}
  }

  cleanupPersistence() {
    for (const obj of this.launchObjects) { try { this.manager.scene.remove(obj); } catch (_) {} }
    this.launchObjects = [];
    for (const obj of this.impactObjects) { try { this.manager.scene.remove(obj); } catch (_) {} }
    this.impactObjects = [];
    for (const mod of this.terrainModifications) { try { if (mod.mesh) this.manager.scene.remove(mod.mesh); } catch (_) {} }
    this.terrainModifications = [];
  }

  dispose() {
    this._destroyProjectile();
    this.cleanupPersistence();
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
  }

  update(dt) {
    if (this._projectile) this._updateProjectile(dt);
    if (this.active && !this._projectile && this.persistenceLeft > 0) {
      this.persistenceLeft -= dt;
      if (this.persistenceLeft <= 0) {
        this.persistenceLeft = 0;
        this.active = false;
        this._dispatchBus('aether:skillend', { id: this.id });
        this.manager.onSkillEnd(this);
      }
    }
  }
}

/**
 * Manages all skills: cooldowns, registration, dispatch, per-frame updates.
 */
export class SkillManager {
  constructor(opts = {}) {
    this.scene = opts.scene;
    this.audio = opts.audio;
    this.getHeight = opts.getHeight;
    this.WORLD = opts.WORLD || { playRadius: 50 };
    this.dt = 0;
    this.skills = new Map();
    this.cooldowns = new Map();
    this.activeSkills = new Map();
    this.vfx = createVFX({ scene: this.scene, getHeight: this.getHeight });
  }

  registerSkill(id, data) {
    const skill = new Skill(this, { ...data, id });
    this.skills.set(id, skill);
    return skill;
  }

  startCooldown(skill) {
    if (skill.cooldown <= 0) return;
    const expires = performance.now() + skill.cooldown * 1000;
    this.cooldowns.set(skill.id, expires);
  }

  onSkillEnd(skill) {
    this.activeSkills.delete(skill.id);
  }

  cast(id, startPos, direction) {
    const skill = this.skills.get(id);
    if (!skill) return false;
    // cooldown check
    if (skill.cooldown > 0) {
      const exp = this.cooldowns.get(id);
      if (exp && performance.now() < exp) return false;
    }
    if (skill.active) return false;
    this.activeSkills.set(id, skill);
    skill.cast(startPos, direction);
    return true;
  }

  // Compatibility alias for existing main.js integration.
  castSkill(id, startPos, direction) {
    return this.cast(id, startPos, direction);
  }

  getCooldownRemaining(id) {
    const exp = this.cooldowns.get(id);
    if (!exp) return 0;
    return Math.max(0, (exp - performance.now()) / 1000);
  }

  isActive(id) {
    const s = this.skills.get(id);
    return !!(s && s.active);
  }

  update(dt) {
    this.dt = dt;
    if (this.vfx) this.vfx.update(dt);
    for (const skill of this.skills.values()) {
      if (skill.active) skill.update(dt);
    }
    // cleanup expired cooldowns map entries lazily
    const now = performance.now();
    for (const [id, exp] of this.cooldowns) {
      if (now >= exp) this.cooldowns.delete(id);
    }
  }

  dispose() {
    for (const skill of this.skills.values()) skill.dispose();
    if (this.vfx) this.vfx.dispose();
    this.skills.clear();
    this.cooldowns.clear();
    this.activeSkills.clear();
  }
}
