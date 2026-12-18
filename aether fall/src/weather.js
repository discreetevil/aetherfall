import * as THREE from 'three';
import { sunDirection } from './sky.js';

export const WEATHER_ORDER = ['sunshine', 'cloudy', 'windy', 'rain', 'storm'];

export const PRESETS = {
  sunshine: {
    label: 'Sunshine', blurb: 'Golden skies over the Brightwild ruins',
    sunAzimuth: -32, sunElevation: 50,
    sunIntensity: 4.4, sunColor: 0xfff2b8,
    hemiIntensity: 1.55, hemiSky: 0xcff6ff, hemiGround: 0x7ea35a,
    exposure: 1.12, fogDensity: 0.0022, fogColor: 0xdaf5ff,
    zenith: 0x4aa8ff, horizon: 0xe8fbff,
    cloudCover: 0.24, cloudLit: 0xffffff, cloudShadow: 0xbfd3ea,
    cloudSpeed: 0.014, sunGlow: 1.15, sunDisc: 1.0, storm: 0.0,
    wind: 0.22, rain: 0.0, wetness: 0.0, lightning: 0.0, leaf: 0.35,
  },
  cloudy: {
    label: 'Cloudy', blurb: 'Soft clouds drift over the colorful meadow',
    sunAzimuth: -25, sunElevation: 43,
    sunIntensity: 1.8, sunColor: 0xf2f4ff,
    hemiIntensity: 1.45, hemiSky: 0xc8d8ea, hemiGround: 0x6f7a58,
    exposure: 1.06, fogDensity: 0.0058, fogColor: 0xc9d7e3,
    zenith: 0x7ea2c8, horizon: 0xe2eaf0,
    cloudCover: 0.82, cloudLit: 0xf6f8fb, cloudShadow: 0x8ea0b5,
    cloudSpeed: 0.03, sunGlow: 0.35, sunDisc: 0.0, storm: 0.03,
    wind: 0.45, rain: 0.0, wetness: 0.08, lightning: 0.0, leaf: 0.6,
  },
  windy: {
    label: 'Windy', blurb: 'Playful gales race through grass and treetops',
    sunAzimuth: -42, sunElevation: 44,
    sunIntensity: 3.2, sunColor: 0xfff6d8,
    hemiIntensity: 1.35, hemiSky: 0xbfe7ff, hemiGround: 0x7a8a56,
    exposure: 1.08, fogDensity: 0.0038, fogColor: 0xd4ecfb,
    zenith: 0x56a6f0, horizon: 0xeaf8ff,
    cloudCover: 0.48, cloudLit: 0xffffff, cloudShadow: 0xaec2d8,
    cloudSpeed: 0.085, sunGlow: 0.9, sunDisc: 0.8, storm: 0.02,
    wind: 1.0, rain: 0.0, wetness: 0.04, lightning: 0.0, leaf: 1.0,
  },
  rain: {
    label: 'Rain', blurb: 'A cozy rain shower soaks the stone paths',
    sunAzimuth: -18, sunElevation: 36,
    sunIntensity: 0.9, sunColor: 0xc9d7ea,
    hemiIntensity: 1.05, hemiSky: 0x9fb3cb, hemiGround: 0x5f6a55,
    exposure: 0.98, fogDensity: 0.011, fogColor: 0xa9b8c8,
    zenith: 0x5d7696, horizon: 0xb9c8d6,
    cloudCover: 0.96, cloudLit: 0xd2dbe4, cloudShadow: 0x637182,
    cloudSpeed: 0.05, sunGlow: 0.05, sunDisc: 0.0, storm: 0.28,
    wind: 0.62, rain: 0.68, wetness: 0.85, lightning: 0.0, leaf: 0.5,
  },
  storm: {
    label: 'Storm', blurb: 'Thunder booms over the crown of the ruins',
    sunAzimuth: -10, sunElevation: 30,
    sunIntensity: 0.45, sunColor: 0xb8c8e6,
    hemiIntensity: 0.82, hemiSky: 0x7d8fa8, hemiGround: 0x4a5548,
    exposure: 0.92, fogDensity: 0.017, fogColor: 0x6a7788,
    zenith: 0x34445e, horizon: 0x7a8898,
    cloudCover: 1.08, cloudLit: 0x8a97a8, cloudShadow: 0x2a3242,
    cloudSpeed: 0.12, sunGlow: 0.0, sunDisc: 0.0, storm: 1.0,
    wind: 1.2, rain: 1.0, wetness: 1.0, lightning: 1.0, leaf: 0.85,
  },
};

const COLOR_KEYS = ['sunColor', 'hemiSky', 'hemiGround', 'fogColor', 'zenith', 'horizon', 'cloudLit', 'cloudShadow'];
const NUM_KEYS = [
  'sunAzimuth', 'sunElevation', 'sunIntensity', 'hemiIntensity', 'exposure', 'fogDensity',
  'cloudCover', 'cloudSpeed', 'sunGlow', 'sunDisc', 'storm', 'wind', 'rain', 'wetness', 'lightning', 'leaf',
];

function makeCurrent(preset) {
  const out = {};
  for (const k of COLOR_KEYS) out[k] = new THREE.Color(preset[k]);
  for (const k of NUM_KEYS) out[k] = preset[k];
  out.sunDir = sunDirection(preset.sunAzimuth, preset.sunElevation);
  out.flash = 0;
  return out;
}

const rainVertex = /* glsl */ `
  uniform float uTime;
  uniform vec3 uCam;
  uniform float uWind;
  attribute vec3 aSeed;
  attribute float aEnd;
  varying float vFade;
  void main() {
    vec3 box = vec3(64.0, 34.0, 64.0);
    float speed = 25.0 + fract(aSeed.x * 17.3) * 13.0;
    vec3 p;
    p.x = mod(aSeed.x * box.x + uWind * uTime * 6.5, box.x);
    p.z = mod(aSeed.z * box.z + uWind * uTime * 2.4, box.z);
    p.y = mod(aSeed.y * box.y - uTime * speed, box.y);
    vec3 center = vec3(uCam.x, uCam.y + 7.0, uCam.z);
    vec3 pos = center + vec3(p.x - box.x * 0.5, p.y - box.y * 0.5, p.z - box.z * 0.5);
    vec3 vel = normalize(vec3(uWind * 6.5, -speed, uWind * 2.4));
    float len = 0.5 + uWind * 0.75;
    pos -= vel * aEnd * len;
    vec4 mv = viewMatrix * vec4(pos, 1.0);
    float dist = length(pos - uCam);
    vFade = (1.0 - smoothstep(16.0, 42.0, dist)) * smoothstep(1.0, 4.0, dist);
    gl_Position = projectionMatrix * mv;
  }
`;

const rainFragment = /* glsl */ `
  uniform float uRain;
  varying float vFade;
  void main() {
    if (uRain < 0.01) discard;
    float a = 0.46 * uRain * vFade;
    gl_FragColor = vec4(vec3(0.62, 0.73, 0.88), a);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const leafVertex = /* glsl */ `
  uniform float uTime;
  uniform float uWind;
  uniform vec3 uCam;
  attribute vec3 aColor;
  attribute float aPhase;
  varying vec3 vColor;
  void main() {
    vec3 box = vec3(56.0, 14.0, 56.0);
    vec3 p;
    p.x = mod(position.x * box.x + uTime * (1.6 + uWind * 9.0), box.x);
    p.z = mod(position.z * box.z + uTime * (0.8 + uWind * 3.0) + sin(uTime * 0.7 + aPhase * 6.28) * 3.0, box.z);
    p.y = mod(position.y * box.y + uTime * (0.35 + uWind * 0.9) + sin(uTime * (0.9 + uWind) + aPhase * 6.28) * 1.2, box.y);
    vec3 pos = uCam + vec3(p.x - box.x * 0.5, p.y - 4.0 + sin(uTime * 1.3 + aPhase * 12.0) * 0.4, p.z - box.z * 0.5);
    vec4 mv = viewMatrix * vec4(pos, 1.0);
    gl_PointSize = (0.26 + 0.28 * fract(aPhase * 3.7)) * (240.0 / max(1.0, -mv.z));
    vColor = aColor;
    gl_Position = projectionMatrix * mv;
  }
`;

const leafFragment = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uOpacity;
  varying vec3 vColor;
  void main() {
    vec4 t = texture2D(uMap, gl_PointCoord);
    if (t.a < 0.25) discard;
    gl_FragColor = vec4(t.rgb * vColor, t.a * uOpacity);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class WeatherSystem {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.audio = opts.audio || null;
    this.getHeight = opts.getHeight || (() => 0);
    this.leafTexture = opts.leafTexture || null;
    this.rainCount = opts.rainCount ?? 4200;
    this.leafCount = opts.leafCount ?? 420;
    this.effects = opts.effects !== false;

    this.mode = opts.initial && PRESETS[opts.initial] ? opts.initial : 'sunshine';
    this.current = makeCurrent(PRESETS[this.mode]);
    this.target = makeCurrent(PRESETS[this.mode]);
    this.flash = 0;
    this.flashAge = 999;
    this.strikes = [];
    this.nextStrike = 3.0;
    this._buildRain();
    this._buildLeaves();
    this.lightningGroup = new THREE.Group();
    this.lightningGroup.name = 'Lightning';
    scene.add(this.lightningGroup);
    this._tempDir = new THREE.Vector3();
    this._tempPos = new THREE.Vector3();
  }

  _buildRain() {
    const count = this.rainCount;
    const seeds = new Float32Array(count * 2 * 3);
    const ends = new Float32Array(count * 2);
    const positions = new Float32Array(count * 2 * 3);
    for (let i = 0; i < count; i++) {
      const sx = Math.random();
      const sy = Math.random();
      const sz = Math.random();
      for (let k = 0; k < 2; k++) {
        const idx = i * 2 + k;
        seeds[idx * 3] = sx;
        seeds[idx * 3 + 1] = sy;
        seeds[idx * 3 + 2] = sz;
        ends[idx] = k;
        positions[idx * 3 + 1] = sy;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
    geo.setAttribute('aEnd', new THREE.BufferAttribute(ends, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1000);
    this.rainUniforms = {
      uTime: { value: 0 },
      uCam: { value: new THREE.Vector3() },
      uRain: { value: 0 },
      uWind: { value: 0.2 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.rainUniforms,
      vertexShader: rainVertex,
      fragmentShader: rainFragment,
      transparent: true,
      depthWrite: false,
    });
    this.rain = new THREE.LineSegments(geo, mat);
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 6;
    this.rain.visible = false;
    this.rain.name = 'Rain';
    this.scene.add(this.rain);
  }

  _buildLeaves() {
    const count = this.leafCount;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const phases = new Float32Array(count);
    const palette = [
      new THREE.Color(0xe6a23a), new THREE.Color(0xc76a24), new THREE.Color(0x9a3b1c),
      new THREE.Color(0xd8c36a), new THREE.Color(0xb7b09a),
    ];
    const c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      positions[i * 3] = Math.random();
      positions[i * 3 + 1] = Math.random();
      positions[i * 3 + 2] = Math.random();
      c.copy(palette[Math.floor(Math.random() * palette.length)]);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
      phases[i] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1000);
    this.leafUniforms = {
      uTime: { value: 0 },
      uWind: { value: 0.2 },
      uCam: { value: new THREE.Vector3() },
      uMap: { value: this.leafTexture },
      uOpacity: { value: 0.3 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.leafUniforms,
      vertexShader: leafVertex,
      fragmentShader: leafFragment,
      transparent: true,
      depthWrite: false,
    });
    this.leaves = new THREE.Points(geo, mat);
    this.leaves.frustumCulled = false;
    this.leaves.renderOrder = 5;
    this.leaves.name = 'Leaves';
    this.scene.add(this.leaves);
  }

  setMode(name, instant = false) {
    if (!PRESETS[name]) return;
    this.mode = name;
    this.target = makeCurrent(PRESETS[name]);
    if (instant) {
      this.current = makeCurrent(PRESETS[name]);
      this.flash = 0;
      this.flashAge = 999;
      this._clearBolts();
      this._applyCurrent(0, 0);
    }
  }

  _clearBolts() {
    for (const b of this.strikes) {
      this.lightningGroup.remove(b.group);
      b.group.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        if (o.material) o.material.dispose();
      });
    }
    this.strikes.length = 0;
  }

  _makeBolt(target, intensity) {
    const group = new THREE.Group();
    const h = this.getHeight(target.x, target.z);
    const topY = 54;
    const segments = 11;
    const pts = [];
    let x = target.x + (Math.random() - 0.5) * 8;
    let z = target.z + (Math.random() - 0.5) * 8;
    for (let i = 0; i <= segments; i++) {
      const t = i / segments;
      const y = THREE.MathUtils.lerp(topY, h, Math.pow(t, 0.92));
      const jitter = (1 - t) * 5.0 + 0.4;
      if (i > 0 && i < segments) {
        x += (Math.random() - 0.5) * jitter * 1.5;
        z += (Math.random() - 0.5) * jitter * 1.5;
      }
      const px = i === segments ? target.x : x;
      const pz = i === segments ? target.z : z;
      pts.push(new THREE.Vector3(px, i === segments ? h + 0.05 : y, pz));
    }
    const mat = new THREE.LineBasicMaterial({
      color: 0xdde8ff, transparent: true, opacity: 1.0, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const geo = new THREE.BufferGeometry().setFromPoints(pts);
    const line = new THREE.Line(geo, mat);
    line.frustumCulled = false;
    group.add(line);

    // branch
    if (pts.length > 5) {
      const start = pts[3 + Math.floor(Math.random() * 3)];
      const bpts = [start.clone()];
      let bx = start.x;
      let bz = start.z;
      let by = start.y;
      const dir = Math.random() < 0.5 ? -1 : 1;
      for (let i = 0; i < 4; i++) {
        bx += dir * (1.2 + Math.random() * 2.0);
        bz += (Math.random() - 0.5) * 2.5;
        by -= 3.2 + Math.random() * 2.5;
        bpts.push(new THREE.Vector3(bx, Math.max(this.getHeight(bx, bz), by), bz));
      }
      const bgeo = new THREE.BufferGeometry().setFromPoints(bpts);
      const bmat = mat.clone();
      const bline = new THREE.Line(bgeo, bmat);
      bline.frustumCulled = false;
      group.add(bline);
    }

    // brief point light at strike location
    const light = new THREE.PointLight(0xbdd2ff, 180 * intensity, 90, 1.6);
    light.position.set(target.x, h + 9, target.z);
    group.add(light);

    this.lightningGroup.add(group);
    this.strikes.push({ group, age: 0, life: 0.42, mats: group.children.filter((c) => c.material).map((c) => c.material), light });
  }

  _strike(playerPos, camera, now) {
    // bias strikes toward the direction the camera is looking
    camera.getWorldDirection(this._tempDir);
    const fwd = Math.atan2(this._tempDir.x, this._tempDir.z);
    const ang = fwd + (Math.random() - 0.5) * 2.4;
    const dist = 42 + Math.random() * 52;
    const target = new THREE.Vector3(playerPos.x + Math.sin(ang) * dist, 0, playerPos.z + Math.cos(ang) * dist);
    // keep inside the map
    const r = Math.hypot(target.x, target.z);
    if (r > 110) target.multiplyScalar(110 / r);

    const visible = Math.random() > 0.22;
    if (visible) {
      this._makeBolt(target, 1.0);
    }
    this.flashAge = 0;
    const volume = THREE.MathUtils.clamp(1.15 - dist / 110, 0.3, 1.0) * (visible ? 1 : 0.75);
    if (this.audio && this.audio.ctx) {
      const delay = (visible ? 0.08 : 0.35) + dist / 180;
      this.audio.playThunder(delay, volume);
    }
    this.nextStrike = (visible ? 2.4 : 1.4) + Math.random() * 4.2;
  }

  _applyCurrent(time, flash) {
    const c = this.current;
    this.rainUniforms.uTime.value = time;
    this.rainUniforms.uRain.value = c.rain;
    this.rainUniforms.uWind.value = c.wind;
    this.rain.visible = this.rainCount > 0 && c.rain > 0.02;

    this.leafUniforms.uTime.value = time;
    this.leafUniforms.uWind.value = c.wind;
    this.leafUniforms.uOpacity.value = 0.12 + c.leaf * 0.88;
    this.leaves.visible = c.leaf > 0.12 && this.leafCount > 0;

    c.flash = flash;
  }

  update(dt, time, camera, playerPos) {
    // smooth numeric + colour transitions
    const k = 1 - Math.exp(-dt * 0.62);
    const cur = this.current;
    const tgt = this.target;
    for (const key of NUM_KEYS) cur[key] += (tgt[key] - cur[key]) * k;
    for (const key of COLOR_KEYS) cur[key].lerp(tgt[key], k);
    cur.sunDir.copy(sunDirection(cur.sunAzimuth, cur.sunElevation));

    // camera-following particle volumes
    this.rainUniforms.uCam.value.copy(camera.position);
    this.leafUniforms.uCam.value.copy(camera.position);

    // lightning scheduling
    if (this.effects && cur.lightning > 0.35) {
      this.nextStrike -= dt;
      if (this.nextStrike <= 0) this._strike(playerPos, camera, time);
    } else {
      this.nextStrike = 2.2 + Math.random() * 2.0;
    }

    // flash envelope (triple pulse)
    let flash = 0;
    if (this.flashAge < 1.2) {
      this.flashAge += dt;
      const a = this.flashAge;
      const pulse = (start, dur, amp) => {
        if (a < start || a > start + dur) return 0;
        const u = (a - start) / dur;
        return amp * (1 - u) * (1 - u);
      };
      flash = Math.min(1.25, pulse(0.0, 0.07, 1.0) + pulse(0.11, 0.16, 0.8) + pulse(0.31, 0.24, 0.45));
      flash *= THREE.MathUtils.clamp(cur.lightning, 0, 1);
    }
    this.flash = flash;

    // age visible bolts
    for (let i = this.strikes.length - 1; i >= 0; i--) {
      const b = this.strikes[i];
      b.age += dt;
      const remain = b.life - b.age;
      if (remain <= 0) {
        this.lightningGroup.remove(b.group);
        b.group.traverse((o) => {
          if (o.geometry) o.geometry.dispose();
          if (o.material) o.material.dispose();
        });
        this.strikes.splice(i, 1);
        continue;
      }
      const flicker = (Math.sin(b.age * 95) * 0.35 + 0.65) * Math.min(1, remain / 0.18);
      for (const m of b.mats) m.opacity = flicker;
      if (b.light) b.light.intensity = 180 * flicker;
    }

    this._applyCurrent(time, flash);
    return cur;
  }
}
