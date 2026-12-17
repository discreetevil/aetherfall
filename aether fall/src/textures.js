import * as THREE from 'three';

function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function tileNoise(x, y, period) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);
  const h = (a, b) => {
    a = ((a % period) + period) % period;
    b = ((b % period) + period) % period;
    let n = Math.imul(a, 374761393) + Math.imul(b, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    n ^= n >>> 16;
    return (n >>> 0) / 4294967296;
  };
  const a = h(ix, iy);
  const b = h(ix + 1, iy);
  const c = h(ix, iy + 1);
  const d = h(ix + 1, iy + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}

function tileFbm(x, y, basePeriod, octaves) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  let fx = x;
  let fy = y;
  for (let i = 0; i < octaves; i++) {
    sum += amp * tileNoise(fx * period, fy * period, period);
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

export function makeGroundDetailTexture(renderer, size = 512) {
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // Layered noise: broad clumps + fine grass-blade streaks + pebble grain
      const broad = tileFbm(u, v, 6, 4);
      const clump = tileFbm(u + 0.31, v - 0.17, 14, 3);
      const blades = tileNoise(u * 180 + clump * 6.0, v * 42, 180);
      const blades2 = tileNoise(u * 38, v * 160 - clump * 4.0, 160);
      const fine = tileNoise(u * 128, v * 128, 128);
      const streak = Math.max(blades, blades2);
      const grain = 0.45 + (broad - 0.5) * 0.55 + (clump - 0.5) * 0.35 + (streak - 0.5) * 0.25 + (fine - 0.5) * 0.2;
      const val = Math.max(0, Math.min(255, Math.round(138 + grain * 110)));
      const gTint = Math.max(0, Math.min(255, Math.round(val * 1.03 + (clump - 0.5) * 10)));
      const i = (y * size + x) * 4;
      data[i] = Math.max(0, Math.min(255, val - 4));
      data[i + 1] = gTint;
      data[i + 2] = Math.max(0, Math.min(255, val - 10));
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  // tiny pebble specks / dirt flecks (subtle, breaks up "paint")
  const rng = mulberry(77);
  for (let i = 0; i < 520; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const r = 0.4 + rng() * 1.4;
    const dark = rng() < 0.6;
    ctx.fillStyle = dark ? 'rgba(45,38,24,0.12)' : 'rgba(255,252,225,0.10)';
    ctx.beginPath();
    ctx.ellipse(x, y, r * 1.5, r, rng() * 3.14, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
  tex.needsUpdate = true;
  return tex;
}

export function makeLeafTexture() {
  const size = 64;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  // leaf shape
  const grad = ctx.createLinearGradient(12, 52, 52, 12);
  grad.addColorStop(0, '#b25a16');
  grad.addColorStop(0.5, '#e09a2f');
  grad.addColorStop(1, '#f1c65c');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(32, 4);
  ctx.bezierCurveTo(56, 20, 58, 42, 32, 60);
  ctx.bezierCurveTo(6, 42, 8, 20, 32, 4);
  ctx.fill();
  ctx.strokeStyle = 'rgba(80,35,10,0.55)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(32, 8);
  ctx.lineTo(32, 58);
  ctx.stroke();
  // stem
  ctx.strokeStyle = 'rgba(70,42,16,0.8)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(32, 56);
  ctx.lineTo(36, 64);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function makeGlowTexture() {
  const size = 128;
  const canvas = makeCanvas(size);
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.22)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

export function makeRainDropTexture() {
  return null; // rain uses line segments, not sprites
}

function mulberry(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
