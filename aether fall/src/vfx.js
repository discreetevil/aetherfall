import * as THREE from 'three';

/**
 * Small pooled VFX toolkit for spell effects (D9).
 * - pooled point lights / decals / rings / particle systems
 * - 3-beat timeline (anticipation -> impact -> dissipation)
 * - additive materials, depthWrite false
 */
export function createVFX(opts) {
  return new VfxSystem(opts);
}

export class VfxSystem {
  constructor({ scene, getHeight } = {}) {
    this.scene = scene;
    this.getHeight = getHeight || (() => 0);
    this.effects = [];
    this._lightPool = [];
    this._decalPool = [];
    this._ringPool = [];
    this._sparkPool = [];
  }

  _getLight() {
    let l = this._lightPool.pop();
    if (!l) {
      l = new THREE.PointLight(0xffffff, 0, 10, 2);
      l.visible = false;
      this.scene.add(l);
    }
    l.visible = true;
    return l;
  }
  _releaseLight(l) {
    if (!l) return;
    l.intensity = 0; l.visible = false; l.distance = 10;
    this._lightPool.push(l);
  }

  _getDecal(radius, color, opacity = 0.35) {
    let d = this._decalPool.pop();
    if (!d) {
      const geo = new THREE.CircleGeometry(1, 28);
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, depthTest: true });
      d = new THREE.Mesh(geo, mat);
      d.rotation.x = -Math.PI / 2;
      d.visible = false;
      this.scene.add(d);
    }
    d.material.color.set(color);
    d.material.opacity = opacity;
    d.scale.setScalar(radius);
    d.visible = true;
    d.renderOrder = 2;
    return d;
  }
  _releaseDecal(d) {
    if (!d) return; d.visible = false; this._decalPool.push(d);
  }

  _getRing(color, opacity = 0.8) {
    let r = this._ringPool.pop();
    if (!r) {
      const geo = new THREE.RingGeometry(0.75, 1, 40);
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      r = new THREE.Mesh(geo, mat);
      r.rotation.x = -Math.PI / 2;
      r.visible = false;
      this.scene.add(r);
    }
    r.material.color.set(color);
    r.material.opacity = opacity;
    r.scale.setScalar(1);
    r.visible = true;
    return r;
  }
  _releaseRing(r) { if (!r) return; r.visible = false; this._ringPool.push(r); }

  _makePoints(count, color, size = 0.12, additive = true) {
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    const life = new Float32Array(count);
    const maxLife = new Float32Array(count);
    for (let i = 0; i < count; i++) { life[i] = -1; maxLife[i] = 1; pos[i * 3 + 1] = -9999; }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color, size, transparent: true, opacity: 0.95,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      depthWrite: false, sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.userData = { vel, life, maxLife, count, gravity: -2.5, drag: 0.96, fade: 1, mode: 'burst' };
    this.scene.add(pts);
    return pts;
  }

  _emitBurst(pts, origin, { count, speedMin = 1, speedMax = 4, upBias = 0.4, lifeMin = 0.25, lifeMax = 0.9, spread = 1, gravity = -2.5, drag = 0.96 }) {
    const pos = pts.geometry.attributes.position.array;
    const { vel, life, maxLife } = pts.userData;
    pts.userData.gravity = gravity;
    pts.userData.drag = drag;
    let spawned = 0;
    for (let i = 0; i < pts.userData.count && spawned < count; i++) {
      if (life[i] > 0) continue;
      const i3 = i * 3;
      pos[i3] = origin.x + (Math.random() - 0.5) * spread * 0.3;
      pos[i3 + 1] = origin.y + (Math.random() - 0.5) * spread * 0.2;
      pos[i3 + 2] = origin.z + (Math.random() - 0.5) * spread * 0.3;
      const theta = Math.random() * Math.PI * 2;
      const u = Math.random() * 2 - 1;
      const rr = Math.sqrt(Math.max(0, 1 - u * u));
      const sp = speedMin + Math.random() * (speedMax - speedMin);
      vel[i3] = rr * Math.cos(theta) * sp;
      vel[i3 + 1] = (u * 0.5 + upBias) * sp;
      vel[i3 + 2] = rr * Math.sin(theta) * sp;
      maxLife[i] = lifeMin + Math.random() * (lifeMax - lifeMin);
      life[i] = maxLife[i];
      spawned++;
    }
    pts.geometry.attributes.position.needsUpdate = true;
  }

  _updatePoints(pts, dt) {
    const pos = pts.geometry.attributes.position.array;
    const { vel, life, maxLife, gravity, drag, count } = pts.userData;
    let alive = 0;
    for (let i = 0; i < count; i++) {
      if (life[i] <= 0) { continue; }
      life[i] -= dt;
      if (life[i] <= 0) { life[i] = 0; pos[i * 3 + 1] = -9999; continue; }
      alive++;
      const i3 = i * 3;
      vel[i3] *= drag;
      vel[i3 + 1] = vel[i3 + 1] * drag + gravity * dt;
      vel[i3 + 2] *= drag;
      pos[i3] += vel[i3] * dt;
      pos[i3 + 1] += vel[i3 + 1] * dt;
      pos[i3 + 2] += vel[i3 + 2] * dt;
      const ground = this.getHeight(pos[i3], pos[i3 + 2]) + 0.05;
      if (pos[i3 + 1] < ground) { pos[i3 + 1] = ground; vel[i3 + 1] *= -0.15; vel[i3] *= 0.6; vel[i3 + 2] *= 0.6; }
    }
    pts.geometry.attributes.position.needsUpdate = true;
    return alive;
  }

  spawnImpact(config) {
    const {
      id = 'generic',
      position,
      radius = 1.5,
      color = 0xffffff,
      accent = 0xffaa55,
      anticipation = 0.12,
      hold = 0.06,
      dissipation = 0.8,
      persistence = 0,
      count = 48,
      ringColor = color,
      decalColor = null,
      lightIntensity = 10,
      lightDistance = 12,
      smoke = false,
    } = config;

    const origin = position.clone();
    const groundY = this.getHeight(origin.x, origin.z);
    origin.y = Math.max(origin.y, groundY + 0.2);

    // anticipation glow (small gathering light)
    const light = this._getLight();
    light.color.set(color);
    light.position.set(origin.x, groundY + 1.2, origin.z);
    light.intensity = 0;
    light.distance = lightDistance;

    // core particles
    const sparks = this._makePoints(Math.min(count, 90), accent, 0.14, true);
    const smokePts = smoke ? this._makePoints(Math.min(24, Math.floor(count * 0.4)), 0x9a8f86, 0.28, false) : null;
    if (smokePts) { smokePts.userData.gravity = 0.6; smokePts.userData.drag = 0.98; smokePts.material.opacity = 0.35; }

    // ring
    const ring = this._getRing(ringColor, 0.9);
    ring.position.set(origin.x, groundY + 0.08, origin.z);
    ring.scale.setScalar(0.2);

    // decal (persistent scorch/frost/mark)
    let decal = null;
    if (decalColor != null && persistence > 0) {
      decal = this._getDecal(radius * 0.9, decalColor, 0.32);
      decal.position.set(origin.x, groundY + 0.02, origin.z);
      decal.scale.setScalar(radius * 0.6);
    }

    const fx = {
      type: 'impact',
      id,
      age: 0,
      anticipation,
      hold,
      dissipation,
      persistence,
      radius,
      origin,
      groundY,
      light,
      ring,
      decal,
      sparks,
      smokePts,
      lightIntensity,
      burstDone: false,
      dead: false,
      total: anticipation + hold + dissipation + Math.max(0, persistence),
    };
    this.effects.push(fx);
    return fx;
  }

  update(dt) {
    if (!dt) return;
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.age += dt;
      const t = fx.age;

      if (fx.type === 'impact') {
        const { anticipation: a, hold, dissipation, persistence } = fx;
        const impactT = a;
        const endFlash = a + hold;
        const endDiss = a + hold + dissipation;
        const endAll = endDiss + Math.max(0, persistence);

        // anticipation: light ramps up, ring shrinks slightly
        if (t < impactT) {
          const u = t / Math.max(0.001, a);
          fx.light.intensity = fx.lightIntensity * (0.15 + u * 0.35);
          fx.ring.material.opacity = 0.2 + u * 0.4;
          fx.ring.scale.setScalar(fx.radius * (0.4 - u * 0.15));
        } else {
          // impact burst once
          if (!fx.burstDone) {
            fx.burstDone = true;
            this._emitBurst(fx.sparks, fx.origin, {
              count: fx.sparks.userData.count,
              speedMin: 1.5, speedMax: 6.5, upBias: 0.55,
              lifeMin: 0.25, lifeMax: Math.max(0.6, dissipation),
              spread: fx.radius * 0.8, gravity: -5.5, drag: 0.94,
            });
            if (fx.smokePts) {
              this._emitBurst(fx.smokePts, fx.origin, {
                count: fx.smokePts.userData.count,
                speedMin: 0.2, speedMax: 1.2, upBias: 0.9,
                lifeMin: 0.5, lifeMax: Math.max(0.8, dissipation * 0.9),
                spread: fx.radius * 0.6, gravity: 0.8, drag: 0.98,
              });
            }
          }
          // flash / hold / dissipation
          if (t < endFlash) {
            fx.light.intensity = fx.lightIntensity;
            fx.ring.material.opacity = 0.95;
            fx.ring.scale.setScalar(fx.radius * (0.5 + (t - impactT) * 2.2));
          } else if (t < endDiss) {
            const u = (t - endFlash) / Math.max(0.001, dissipation);
            fx.light.intensity = fx.lightIntensity * (1 - u);
            fx.ring.material.opacity = 0.9 * (1 - u);
            fx.ring.scale.setScalar(fx.radius * (1.2 + u * 1.8));
          } else {
            fx.light.intensity = 0;
            fx.ring.material.opacity = 0;
          }
        }

        // update particles
        const alive = this._updatePoints(fx.sparks, dt);
        let smokeAlive = 0;
        if (fx.smokePts) smokeAlive = this._updatePoints(fx.smokePts, dt);

        // decal persistence fade
        if (fx.decal) {
          if (t <= endDiss) {
            fx.decal.material.opacity = 0.3;
            fx.decal.scale.setScalar(fx.radius * 0.9);
          } else if (persistence > 0) {
            const u = Math.min(1, (t - endDiss) / persistence);
            fx.decal.material.opacity = 0.3 * (1 - u);
          } else {
            fx.decal.material.opacity = 0;
          }
        }

        if (t >= endAll && alive === 0 && smokeAlive === 0) {
          this._releaseLight(fx.light);
          this._releaseRing(fx.ring);
          if (fx.decal) this._releaseDecal(fx.decal);
          if (fx.sparks) { this.scene.remove(fx.sparks); fx.sparks.geometry.dispose(); fx.sparks.material.dispose(); }
          if (fx.smokePts) { this.scene.remove(fx.smokePts); fx.smokePts.geometry.dispose(); fx.smokePts.material.dispose(); }
          this.effects.splice(i, 1);
        }
      }
    }
  }

  dispose() {
    for (const fx of this.effects) {
      if (fx.light) this._releaseLight(fx.light);
      if (fx.ring) this._releaseRing(fx.ring);
      if (fx.decal) this._releaseDecal(fx.decal);
      if (fx.sparks) { this.scene.remove(fx.sparks); fx.sparks.geometry.dispose(); fx.sparks.material.dispose(); }
      if (fx.smokePts) { this.scene.remove(fx.smokePts); fx.smokePts.geometry.dispose(); fx.smokePts.material.dispose(); }
    }
    this.effects.length = 0;
  }
}
