import * as THREE from 'three';

export function sunDirection(azimuthDeg, elevationDeg) {
  const az = THREE.MathUtils.degToRad(azimuthDeg);
  const el = THREE.MathUtils.degToRad(elevationDeg);
  const ce = Math.cos(el);
  return new THREE.Vector3(Math.sin(az) * ce, Math.sin(el), -Math.cos(az) * ce).normalize();
}

const vertexShader = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const fragmentShader = /* glsl */ `
  precision highp float;
  varying vec3 vDir;

  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uZenith;
  uniform vec3 uHorizon;
  uniform vec3 uCloudLit;
  uniform vec3 uCloudShadow;
  uniform float uCloudCover;
  uniform float uCloudSpeed;
  uniform vec2 uWindDir;
  uniform float uSunGlow;
  uniform float uSunDisc;
  uniform float uFlash;
  uniform float uStorm;
  uniform int uOctaves;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float fbm(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
    for (int i = 0; i < 5; i++) {
      if (i >= uOctaves) break;
      sum += amp * noise2(p);
      p = rot * p * 2.03 + vec2(13.7, 7.1);
      amp *= 0.5;
    }
    return sum;
  }

  void main() {
    vec3 dir = normalize(vDir);
    float h = clamp(dir.y, -0.2, 1.0);

    // base sky gradient (brighter, cartoony)
    float t = pow(clamp(h, 0.0, 1.0), 0.48);
    vec3 col = mix(uHorizon, uZenith, t);
    // soft banding / painterly lift
    col += vec3(0.03, 0.04, 0.06) * (1.0 - t) * 0.6;

    // sun position
    vec3 sd = normalize(uSunDir);
    float sdot = max(dot(dir, sd), 0.0);
    vec3 sunCol = mix(vec3(1.0, 0.48, 0.22), vec3(1.0, 0.93, 0.78), smoothstep(0.02, 0.42, sd.y));
    float disc = smoothstep(0.9990, 0.99972, sdot);
    float glow = pow(sdot, 18.0) * 0.42 + pow(sdot, 120.0) * 0.95;
    col += sunCol * glow * uSunGlow;
    col += sunCol * disc * uSunDisc * 2.8;

    // clouds projected on a plane above the viewer
    float horizonFade = smoothstep(0.015, 0.22, dir.y);
    vec2 uv = dir.xz / (max(dir.y, 0.0) + 0.14);
    vec2 wind = normalize(uWindDir + vec2(0.0001));
    vec2 drift = wind * uTime * uCloudSpeed;
    vec2 cuv = uv * 0.62 + drift;
    float n = fbm(cuv);
    float n2 = fbm(cuv * 2.35 + vec2(5.2, -3.7) - drift * 0.6);
    float density = n * 0.72 + n2 * 0.34;

    float threshold = 1.00 - uCloudCover;
    float cover = smoothstep(threshold - 0.10, threshold + 0.18, density);
    cover *= horizonFade;

    // fake cloud self-shadowing: sample density slightly toward the sun
    float litN = fbm(cuv + sd.xz * 0.16);
    float lit = clamp((litN - density) * 2.2 + 0.55 + uCloudCover * 0.12, 0.0, 1.0);
    vec3 cloudCol = mix(uCloudShadow, uCloudLit, lit);
    cloudCol += sunCol * pow(sdot, 5.0) * 0.65 * (1.0 - uStorm) * (1.0 - cover * 0.35);
    // cartoon rim on clouds
    cloudCol += vec3(1.0, 0.98, 0.95) * smoothstep(0.02, 0.12, abs(density - threshold)) * (1.0 - cover) * 0.08;
    // storm clouds: slightly brighter edges
    cloudCol += vec3(0.10, 0.12, 0.16) * uStorm * smoothstep(0.35, 0.65, abs(density - threshold)) * 0.4;

    // lightning illumination from inside the cloud deck
    float boltLight = uFlash * (0.35 + 0.9 * cover);
    col = mix(col, cloudCol, cover);
    col += vec3(0.72, 0.80, 1.0) * boltLight;
    col += vec3(0.55, 0.62, 0.85) * uFlash * 0.35 * (1.0 - cover);

    // distance haze near horizon
    float haze = pow(1.0 - clamp(h, 0.0, 1.0), 5.0);
    col = mix(col, uHorizon, haze * 0.6);

    // below horizon
    col = mix(col, uHorizon * 0.72, smoothstep(0.0, -0.15, dir.y));

    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class SkySystem {
  constructor(scene, quality = 1) {
    this.simple = quality < 0.75;
    if (this.simple) {
      this.background = new THREE.Color(0x9bc8e8);
      scene.background = this.background;
      this.mesh = null;
      return;
    }
    this.uniforms = {
      uTime: { value: 0 },
      uSunDir: { value: sunDirection(-35, 42) },
      uZenith: { value: new THREE.Color(0x1e63c4) },
      uHorizon: { value: new THREE.Color(0xb9d8f2) },
      uCloudLit: { value: new THREE.Color(0xffffff) },
      uCloudShadow: { value: new THREE.Color(0x9fb0c8) },
      uCloudCover: { value: 0.3 },
      uCloudSpeed: { value: 0.01 },
      uWindDir: { value: new THREE.Vector2(0.8, 0.35) },
      uSunGlow: { value: 1.0 },
      uSunDisc: { value: 1.0 },
      uFlash: { value: 0.0 },
      uStorm: { value: 0.0 },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    const geo = new THREE.SphereGeometry(700, 48, 24);
    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.name = 'SkyDome';
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -100;
    scene.add(this.mesh);

    // tiny distant sun sprite for bloom-ish bloom feel (optional)
    this.sunDir = new THREE.Vector3(0, 1, 0);
  }

  follow(camera) {
    if (this.mesh) this.mesh.position.copy(camera.position);
  }

  update(time, params) {
    if (this.simple) {
      this.background.copy(params.horizon).lerp(params.zenith, 0.28);
      return;
    }
    const u = this.uniforms;
    u.uTime.value = time;
    this.sunDir.copy(params.sunDir);
    u.uSunDir.value.copy(params.sunDir);
    u.uZenith.value.copy(params.zenith);
    u.uHorizon.value.copy(params.horizon);
    u.uCloudLit.value.copy(params.cloudLit);
    u.uCloudShadow.value.copy(params.cloudShadow);
    u.uCloudCover.value = params.cloudCover;
    u.uCloudSpeed.value = params.cloudSpeed;
    u.uWindDir.value.set(0.82, 0.38);
    u.uSunGlow.value = params.sunGlow;
    u.uSunDisc.value = params.sunDisc;
    u.uFlash.value = params.flash || 0;
    u.uStorm.value = params.storm;
  }
}
