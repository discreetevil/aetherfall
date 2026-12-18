import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  createTerrain, createGrass, getHeight, getGroundHeight, WORLD,
} from './terrain.js';
import { makeGroundDetailTexture, makeLeafTexture, makeGlowTexture } from './textures.js';
import { SkySystem } from './sky.js';
import { WeatherSystem, PRESETS, WEATHER_ORDER } from './weather.js';
import { GameAudio } from './audio.js';
import { Player, ThirdPersonCamera } from './character.js';
import { buildWorld } from './world.js';
import { SkillManager } from './skills.js';
import { getSettings, remapSetting, isKeyMapping } from './settings.js';
import { initRender, initLowTier } from './render.js';

const settings = getSettings();
const CYCLE_SECONDS = 20;

// ---------------------------------------------------------------------------
// DOM
// ---------------------------------------------------------------------------
const $ = (id) => document.getElementById(id);
const canvas = $('scene');
const elLoading = $('loading');
const elLoadingBar = $('loading-bar');
const elLoadingText = $('loading-text');
const elStart = $('start');
const elEnter = $('enter-btn');
const elHud = $('hud');

const elWeatherName = $('weather-name');
const elWeatherBlurb = $('weather-blurb');
const elAutoBtn = $('auto-btn');
const elSoundBtn = $('sound-btn');
const elSoundLabel = $('sound-label');
// weather dock removed from UI; legacy variable kept for conditional checks
const weatherButtons = []; // no-op since weather dock HTML was removed

// --- Device detect ---
const isTouchDevice = 'maxTouchPoints' in navigator && navigator.maxTouchPoints > 0;
const prefersCoarsePointer = matchMedia('(pointer: coarse)').matches;
const isMobile = isTouchDevice || prefersCoarsePointer;

// NOTE: quality/DPR are resolved inside boot() where renderer and quality exist.

function setLoading(progress, text) {
  elLoadingBar.style.width = `${Math.round(progress * 100)}%`;
  if (text) elLoadingText.textContent = text;
}

// ---------------------------------------------------------------------------
// tiny dust puff system (footsteps)
// ---------------------------------------------------------------------------
class FootDust {
  constructor(scene, glowTexture, count = 22) {
    this.pool = [];
    this.scene = scene;
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: glowTexture, color: 0xc9b99a, transparent: true, opacity: 0,
        depthWrite: false, blending: THREE.NormalBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      scene.add(sprite);
      this.pool.push({ sprite, life: 0, maxLife: 0.7, vel: new THREE.Vector3() });
    }
    this.cursor = 0;
  }
  spawn(pos, intensity = 1) {
    const p = this.pool[this.cursor++ % this.pool.length];
    p.sprite.position.set(pos.x + (Math.random() - 0.5) * 0.25, pos.y + 0.12, pos.z + (Math.random() - 0.5) * 0.25);
    p.vel.set((Math.random() - 0.5) * 0.5, 0.35 + Math.random() * 0.3, (Math.random() - 0.5) * 0.5);
    p.life = p.maxLife = 0.55 + Math.random() * 0.3;
    p.baseScale = 0.35 + Math.random() * 0.25;
    p.baseOpacity = 0.16 + Math.random() * 0.08 * intensity;
    p.sprite.visible = true;
  }
  update(dt, wetness) {
    for (const p of this.pool) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.sprite.visible = false;
        continue;
      }
      const u = 1 - p.life / p.maxLife;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.vel.multiplyScalar(1 - dt * 2.5);
      const s = p.baseScale * (0.5 + u * 1.8);
      p.sprite.scale.set(s, s, 1);
      p.sprite.material.opacity = p.baseOpacity * (1 - u) * (1 - wetness * 0.8);
    }
  }
}

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------
async function boot() {
  const params = new URLSearchParams(location.search);
  const forcedQuality = params.get('quality');
  const initialWeather = PRESETS[params.get('weather')] ? params.get('weather') : 'sunshine';

  // Isolated Three.js + raw WebGL diagnostic on a fresh canvas.
  if (params.has('threetest')) {
    $('loading')?.classList.add('hidden');
    $('start')?.classList.add('hidden');
    $('hud')?.classList.add('hidden');
    const testCanvas = document.createElement('canvas');
    Object.assign(testCanvas.style, {
      position: 'fixed', inset: '0', width: '100vw', height: '100vh',
      zIndex: '1', display: 'block',
    });
    document.body.appendChild(testCanvas);
    const panel = document.createElement('pre');
    Object.assign(panel.style, {
      position: 'fixed', left: '16px', top: '16px', zIndex: '9999',
      padding: '12px 14px', color: '#fff', background: 'rgba(0,0,0,.82)',
      border: '1px solid #55d6c2', borderRadius: '8px',
      font: '13px/1.5 ui-monospace, monospace',
    });
    document.body.appendChild(panel);
    try {
      const testRenderer = new THREE.WebGLRenderer({ canvas: testCanvas, antialias: false });
      testRenderer.setSize(window.innerWidth, window.innerHeight, false);
      testRenderer.info.autoReset = false;
      const testScene = new THREE.Scene();
      testScene.background = new THREE.Color(0x10243a);
      const testCamera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 10);
      testCamera.position.set(0, 0, 3);
      testCamera.lookAt(0, 0, 0);
      const testMesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshBasicMaterial({ color: 0x55d6c2 }));
      testScene.add(testMesh);
      const gl = testRenderer.getContext();
      testRenderer.render(testScene, testCamera);
      const threeCalls = testRenderer.info.render.calls;
      const threeTriangles = testRenderer.info.render.triangles;
      gl.finish();
      const threePixel = new Uint8Array(4);
      gl.readPixels(Math.floor(testCanvas.width / 2), Math.floor(testCanvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, threePixel);
      const threeError = gl.getError();

      // Draw a raw WebGL triangle on the same canvas/context as a control.
      let rawStatus = 'not-run';
      let rawPixel = new Uint8Array(4);
      try {
        const vertexSource = '#version 300 es\nin vec2 position;\nvoid main(){gl_Position=vec4(position,0.0,1.0);}';
        const fragmentSource = '#version 300 es\nprecision mediump float;\nout vec4 outColor;\nvoid main(){outColor=vec4(0.2,0.85,0.65,1.0);}';
        const compile = (type, source) => {
          const shader = gl.createShader(type);
          gl.shaderSource(shader, source);
          gl.compileShader(shader);
          if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'Shader compile failed');
          return shader;
        };
        const program = gl.createProgram();
        gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
        gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Program link failed');
        gl.useProgram(program);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.8,-0.7, 0.8,-0.7, 0,0.8]), gl.STATIC_DRAW);
        const location = gl.getAttribLocation(program, 'position');
        gl.enableVertexAttribArray(location);
        gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
        gl.viewport(0, 0, testCanvas.width, testCanvas.height);
        gl.clearColor(0.05, 0.12, 0.2, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.finish();
        gl.readPixels(Math.floor(testCanvas.width / 2), Math.floor(testCanvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, rawPixel);
        rawStatus = 'drawn';
      } catch (err) {
        rawStatus = 'failed: ' + (err?.message || String(err));
      }
      panel.textContent = [
        'THREE.JS + RAW WEBGL CONTROL TEST',
        'Three version: ' + THREE.REVISION,
        'WebGL: ' + gl.getParameter(gl.VERSION),
        'renderer: ' + gl.getParameter(gl.RENDERER),
        'canvas: ' + testCanvas.width + 'x' + testCanvas.height,
        'scene children: ' + testScene.children.length,
        'mesh visible: ' + testMesh.visible,
        'Three draw calls: ' + threeCalls,
        'Three triangles: ' + threeTriangles,
        'Three center pixel: ' + Array.from(threePixel).join(','),
        'Three GL error: 0x' + threeError.toString(16),
        'raw triangle: ' + rawStatus,
        'raw center pixel: ' + Array.from(rawPixel).join(','),
        'context lost: ' + gl.isContextLost(),
        'final GL error: 0x' + gl.getError().toString(16),
      ].join(String.fromCharCode(10));
    } catch (err) {
      panel.textContent = 'THREE.JS TEST ERROR: ' + (err?.stack || err?.message || String(err));
    }
    return;
  }

  // Isolated raw WebGL diagnostic: distinguishes browser GPU support from Three.js.
  if (params.has('rawtest')) {
    $('loading')?.classList.add('hidden');
    $('start')?.classList.add('hidden');
    $('hud')?.classList.add('hidden');
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false })
      || canvas.getContext('webgl', { alpha: false, antialias: false });
    const panel = document.createElement('pre');
    Object.assign(panel.style, {
      position: 'fixed', left: '16px', top: '16px', zIndex: '9999',
      padding: '12px 14px', color: '#fff', background: 'rgba(0,0,0,.82)',
      border: '1px solid #55d6c2', borderRadius: '8px',
      font: '13px/1.5 ui-monospace, monospace',
    });
    document.body.appendChild(panel);
    if (!gl) {
      panel.textContent = 'RAW WEBGL: UNAVAILABLE';
      return;
    }
    const is2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
    const vertexSource = is2
      ? '#version 300 es\nin vec2 position;\nvoid main(){gl_Position=vec4(position,0.0,1.0);}'
      : 'attribute vec2 position;\nvoid main(){gl_Position=vec4(position,0.0,1.0);}';
    const fragmentSource = is2
      ? '#version 300 es\nprecision mediump float;\nout vec4 outColor;\nvoid main(){outColor=vec4(0.2,0.85,0.65,1.0);}'
      : 'precision mediump float;\nvoid main(){gl_FragColor=vec4(0.2,0.85,0.65,1.0);}';
    const compile = (type, source) => {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'Shader compilation failed');
      return shader;
    };
    try {
      const program = gl.createProgram();
      gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
      gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'Program link failed');
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.8,-0.7, 0.8,-0.7, 0,0.8]), gl.STATIC_DRAW);
      const location = gl.getAttribLocation(program, 'position');
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
      gl.viewport(0, 0, canvas.width = window.innerWidth, canvas.height = window.innerHeight);
      gl.clearColor(0.05, 0.12, 0.2, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const pixel = new Uint8Array(4);
      gl.readPixels(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      const details = [
        'RAW WEBGL: ACTIVE',
        'version: ' + gl.getParameter(gl.VERSION),
        'renderer: ' + gl.getParameter(gl.RENDERER),
        'webgl2: ' + is2,
        'context lost: ' + gl.isContextLost(),
        'center pixel: ' + Array.from(pixel).join(','),
        'draw error: 0x' + gl.getError().toString(16),
      ];
      panel.textContent = details.join(String.fromCharCode(10));
      canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        panel.textContent += String.fromCharCode(10) + 'CONTEXT LOST';
      });
    } catch (err) {
      panel.textContent = 'RAW WEBGL ERROR: ' + (err?.stack || err?.message || String(err));
    }
    return;
  }

  // ---- renderer ----------------------------------------------------------
  let renderer;
  try {
    // Three.js r163+ requires WebGL2; never pass a WebGL1 context here.
    renderer = new THREE.WebGLRenderer({
      canvas, antialias: false,
      failIfMajorPerformanceCaveat: false,
    });
  } catch (err) {
    elLoadingText.textContent = 'WebGL could not be started in this browser. Enable hardware acceleration or try another browser.';
    console.error(err);
    return;
  }
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const gpuName = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  const isSoftwareGpu = /swiftshader|llvmpipe|software|microsoft basic/i.test(String(gpuName));
  const supportsWebGL2 = renderer.capabilities.isWebGL2;
  // Conservative default for integrated/older GPUs; high can be explicitly requested.
  let quality = 0.25;
  if (forcedQuality === 'medium') quality = 0.42;
  if (forcedQuality === 'high') quality = 1.0;
  const low = quality < 0.75;

  const pixelRatio = low ? 0.6 : Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 1.75);
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  // ---- scene / camera ----------------------------------------------------
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xcff1ff, 0.0026);
  const camera = new THREE.PerspectiveCamera(55, window.innerWidth / window.innerHeight, 0.1, 1600);

  function runStageTest(stageName) {
    $('loading')?.classList.add('hidden');
    $('start')?.classList.add('hidden');
    $('hud')?.classList.add('hidden');
    if (params.has('nofog')) scene.fog = null;
    if (params.has('nolights')) {
      for (const child of [...scene.children]) if (child.isLight) scene.remove(child);
    }
    camera.position.set(0, 28, 42);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    const gl = renderer.getContext();
    let frame = 0;
    let error = 'none';
    const panel = document.createElement('pre');
    Object.assign(panel.style, {
      position: 'fixed', left: '12px', top: '12px', zIndex: '9999',
      padding: '10px 12px', color: '#d9f7ff', background: 'rgba(0,0,0,.84)',
      border: '1px solid rgba(143,233,230,.6)', borderRadius: '8px',
      font: '12px/1.45 ui-monospace, monospace', whiteSpace: 'pre-wrap',
    });
    document.body.appendChild(panel);
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      error = 'context lost: ' + (event.statusMessage || 'no status message');
    });
    function loop() {
      requestAnimationFrame(loop);
      try {
        renderer.render(scene, camera);
        frame++;
      } catch (err) {
        error = err?.stack || err?.message || String(err);
      }
      panel.textContent = [
        'AETHERFALL STAGE TEST: ' + stageName,
        'mode: ' + (params.has('nofog') ? 'no-fog ' : '') + (params.has('nolights') ? 'no-lights' : 'default'),
        'scene children: ' + scene.children.length,
        'frames: ' + frame,
        'draw calls: ' + renderer.info.render.calls,
        'triangles: ' + renderer.info.render.triangles,
        'canvas: ' + canvas.width + 'x' + canvas.height,
        'context lost: ' + gl.isContextLost(),
        'GL error: 0x' + gl.getError().toString(16),
        'error: ' + error,
      ].join(String.fromCharCode(10));
    }
    loop();
  }

  // ---- render foundation (P0-2) ----
  if (low) {
    initLowTier(renderer, scene, camera);
  } else {
    initRender(renderer, scene, camera);
  }
  renderer.setSize(window.innerWidth, window.innerHeight, false);

  // Isolated renderer diagnostic: bypasses all game systems and renders one
  // primitive so WebGL/Three.js stability can be separated from scene load.
  if (params.has('test')) {
    const loadingOverlay = document.querySelector('#loading');
    if (loadingOverlay) loadingOverlay.classList.add('hidden');
    const testScene = new THREE.Scene();
    testScene.background = new THREE.Color(0x10243a);
    const testCamera = new THREE.PerspectiveCamera(50, window.innerWidth / window.innerHeight, 0.1, 10);
    testCamera.position.set(0, 0, 3);
    testScene.add(new THREE.Mesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshNormalMaterial()));
    const testStatus = document.createElement('div');
    Object.assign(testStatus.style, {
      position: 'fixed', left: '16px', top: '16px', zIndex: '9999',
      padding: '12px 14px', color: '#fff', background: 'rgba(0,0,0,.8)',
      border: '1px solid #55d6c2', borderRadius: '8px',
      font: '13px/1.5 ui-monospace, monospace',
    });
    document.body.appendChild(testStatus);
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      testStatus.textContent = 'THREE.JS TEST: CONTEXT LOST';
    });
    function testLoop() {
      requestAnimationFrame(testLoop);
      try {
        renderer.render(testScene, testCamera);
        const gl = renderer.getContext();
        testStatus.textContent = `THREE.JS TEST: ACTIVE\nrenderer: ${gl.getParameter(gl.RENDERER) || 'unavailable'}\nversion: ${gl.getParameter(gl.VERSION) || 'unavailable'}\nwebgl2: ${renderer.capabilities.isWebGL2}\ncontext lost: ${gl.isContextLost()}\nsize: ${canvas.width}x${canvas.height}\ndraw calls: ${renderer.info.render.calls}\ntriangles: ${renderer.info.render.triangles}`;
      } catch (err) {
        testStatus.textContent = `THREE.JS TEST ERROR: ${err?.message || String(err)}`;
      }
    }
    testLoop();
    return;
  }

  const sky = new SkySystem(scene, quality);

  const hemi = new THREE.HemisphereLight(0xcff4ff, 0x7a8a4a, 1.45);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(0xfff4c8, 4.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(low ? 1024 : 2048, low ? 1024 : 2048);
  sun.shadow.camera.left = -52;
  sun.shadow.camera.right = 52;
  sun.shadow.camera.top = 52;
  sun.shadow.camera.bottom = -52;
  sun.shadow.camera.near = 5;
  sun.shadow.camera.far = 210;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);

  // colorful fill for cartoony readability
  const fill = new THREE.DirectionalLight(0x9fd7ff, 0.55);
  fill.position.set(40, 30, 50);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xffd59a, 0.35);
  rim.position.set(-50, 25, -40);
  scene.add(rim);

  // ---- textures & terrain ------------------------------------------------
  setLoading(0.08, 'Shaping the hills…');
  const groundTexture = low ? null : makeGroundDetailTexture(renderer);
  const leafTexture = makeLeafTexture();
  const glowTexture = makeGlowTexture();

  const terrain = createTerrain(scene, groundTexture, quality);
  if (params.get('stage') === 'terrain') { runStageTest('terrain'); return; }

  const windUniforms = {
    uTime: { value: 0 },
    uWind: { value: 0.22 },
    uWindDir: { value: new THREE.Vector2(0.82, 0.38) },
  };
  const grassCount = low ? 0 : Math.round(9500 * quality);
  const grass = createGrass(scene, windUniforms, grassCount);

  // ---- audio -------------------------------------------------------------
  const audio = new GameAudio();
  if (isMobile && typeof audio.setQualityTier === 'function') audio.setQualityTier('low');

  // ---- GLB assets --------------------------------------------------------
  setLoading(0.2, 'Carving broken stone…');
  const loader = new GLTFLoader();
  const loadModel = (url, progress) => new Promise((resolve, reject) => {
    loader.load(url, (gltf) => {
      setLoading(progress, undefined);
      resolve(gltf);
    }, undefined, reject);
  });

  let ruinsGltf, natureGltf, charGltf;
  try {
    [ruinsGltf, natureGltf, charGltf] = await Promise.all([
      loadModel('/assets/ruins.glb', 0.55),
      loadModel('/assets/nature.glb', 0.78),
      loadModel('/assets/character.glb', 0.92),
    ]);
  } catch (err) {
    elLoadingText.textContent = 'Unable to load the world models (ruins.glb, nature.glb, character.glb). Check that the files exist in public/assets and refresh.';
    console.error(err);
    return;
  }
  setLoading(0.96, 'Lighting the braziers…');

  const world = buildWorld(scene, [ruinsGltf, natureGltf], { quality, glowTexture, getHeight });

  // ---- skill manager -------------------------------------------------------
  const skillManager = new SkillManager({
    scene,
    audio,
    getHeight,
    WORLD,
  });

  // register default skills
  skillManager.registerSkill('fireball', {
    name: 'Fireball',
    description: 'A fiery projectile that explodes on impact.',
    castTime: 0.5,
    cooldown: 3,
    damage: 15,
    radius: 2,
    effectType: 'area',
    persistence: 3,
  });
  skillManager.registerSkill('icestorm', {
    name: 'Ice Storm',
    description: 'A hail of ice shards that slows enemies.',
    castTime: 0.8,
    cooldown: 5,
    damage: 10,
    radius: 3,
    effectType: 'area',
    persistence: 4,
  });
  skillManager.registerSkill('heal', {
    name: 'Healing Aura',
    description: 'Restores health to nearby allies over time.',
    castTime: 1.0,
    cooldown: 8,
    damage: 0,
    radius: 4,
    effectType: 'area',
    persistence: 6,
  });
  skillManager.registerSkill('lightning', {
    name: 'Lightning',
    description: 'Calls down a lightning strike at the targeted location.',
    castTime: 1.5,
    cooldown: 6,
    damage: 20,
    radius: 2.5,
    effectType: 'area',
    persistence: 2,
  });
  skillManager.registerSkill('wind_gust', {
    name: 'Wind Gust',
    description: 'Launches a projectile that pushes enemies backward.',
    castTime: 0.3,
    cooldown: 4,
    damage: 5,
    radius: 1,
    effectType: 'projectile',
    persistence: 1,
  });
  skillManager.registerSkill('poison_cloud', {
    name: 'Poison Cloud',
    description: 'Creates a lingering toxic area that damages over time.',
    castTime: 0.8,
    cooldown: 10,
    damage: 8,
    radius: 3,
    effectType: 'area',
    persistence: 6,
  });
  // Additional magic types
  skillManager.registerSkill('earthquake', {
    name: 'Earthquake',
    description: 'Shakes the ground and damages nearby enemies.',
    castTime: 1.2,
    cooldown: 8,
    damage: 12,
    radius: 4,
    effectType: 'area',
    persistence: 3,
  });
  skillManager.registerSkill('holy_light', {
    name: 'Holy Light',
    description: 'Emits a blessed area that damages undead and heals allies.',
    castTime: 1.0,
    cooldown: 7,
    damage: 6,
    radius: 3,
    effectType: 'area',
    persistence: 4,
  });
  skillManager.registerSkill('dark_shadow', {
    name: 'Dark Shadow',
    description: 'Creates a shadow zone that reduces enemy damage and grants stealth.',
    castTime: 0.5,
    cooldown: 12,
    damage: 0,
    radius: 5,
    effectType: 'area',
    persistence: 8,
  });

  // New skill registrations
  skillManager.registerSkill('supa_nova', {
    name: 'Supa Nova',
    description: 'A massive supernova-style explosion referencing Konosuba and small magic.',
    castTime: 1.5,
    cooldown: 18,
    damage: 50,
    radius: 6,
    effectType: 'area',
    persistence: 3,
  });
  skillManager.registerSkill('explosion_reference', {
    name: 'Explosion Reference',
    description: 'A massive explosion referenced from Konosuba anime and small magic game.',
    castTime: 1.2,
    cooldown: 15,
    damage: 35,
    radius: 5,
    effectType: 'projectile',
    persistence: 2,
  });
  skillManager.registerSkill('destructive_laser', {
    name: 'Destructive Laser',
    description: 'A wide destructive laser beam similar to the Kamehameha from Dragon Ball.',
    castTime: 0.8,
    cooldown: 12,
    damage: 15,
    radius: 3,
    effectType: 'projectile',
    persistence: 1,
  });
  skillManager.registerSkill('spirit_bomb', {
    name: 'Spirit Bomb',
    description: 'A massive energy sphere referenced from Dragon Ball, collecting negative energy.',
    castTime: 3.0,
    cooldown: 30,
    damage: 100,
    radius: 8,
    effectType: 'area',
    persistence: 5,
  });
  skillManager.registerSkill('nova_burst', {
    name: 'Nova Burst',
    description: 'A quick burst of nova energy referencing small magic mechanics.',
    castTime: 0.5,
    cooldown: 10,
    damage: 25,
    radius: 3,
    effectType: 'projectile',
    persistence: 1,
  });

  // ---- weather & player --------------------------------------------------
  const weather = new WeatherSystem(scene, {
    audio, getHeight, leafTexture,
    rainCount: low ? 0 : Math.round(4200 * quality),
    leafCount: low ? 0 : Math.round(420 * quality),
    effects: !low,
    initial: initialWeather,
  });
  weather.setMode(initialWeather, true);

  const dust = new FootDust(scene, glowTexture, low ? 4 : 22);
  // cartoony atmosphere haze rings (subtle)
  const ringGeo = new THREE.RingGeometry(18, 18.25, 80);
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xfff2b0, transparent:true, opacity:0.08, side:THREE.DoubleSide, depthWrite:false });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = -Math.PI/2;
  ring.position.set(0, 0.08, -22);
  scene.add(ring);

  const player = new Player(scene, charGltf.scene, {
    audio, colliders: world.colliders, getHeight, glowTexture,
    onStep: (pos, surface, sprinting) => {
      if (sprinting) dust.spawn(pos, 1);
    },
  });
  const camCtrl = new ThirdPersonCamera(camera, canvas);
  camCtrl.snap(player);

  // ------------------------------------------------------------------------
  // UI state
  // ------------------------------------------------------------------------
  let started = false;
  let autoEnabled = !params.has('weather') && params.get('auto') !== '0';
  let nextCycle = CYCLE_SECONDS;
  let cycleIndex = WEATHER_ORDER.indexOf(initialWeather);
  if (cycleIndex < 0) cycleIndex = 0;

  function refreshWeatherUI(name) {
    const preset = PRESETS[name];
    if (elWeatherName) elWeatherName.textContent = preset?.label;
    if (elWeatherBlurb) elWeatherBlurb.textContent = preset?.blurb;
    if (weatherButtons.length) {
      for (const btn of weatherButtons) {
        btn.classList.toggle('active', btn.dataset.weather === name);
      }
    }
  }

  function refreshAutoUI() {
    elAutoBtn.classList.toggle('active', autoEnabled);
  }

  function refreshSoundUI() {
    elSoundBtn.classList.toggle('muted', audio.muted);
    elSoundLabel.textContent = audio.muted ? 'Sound off' : 'Sound on';
  }

  function selectWeather(name, { user = false } = {}) {
    if (!PRESETS[name]) return;
    weather.setMode(name);
    cycleIndex = WEATHER_ORDER.indexOf(name);
    refreshWeatherUI(name);
    if (user) {
      autoEnabled = false;
      refreshAutoUI();
    }
  }

  function cycleWeather() {
    cycleIndex = (cycleIndex + 1) % WEATHER_ORDER.length;
    const name = WEATHER_ORDER[cycleIndex];
    weather.setMode(name);
    refreshWeatherUI(name);
  }

  function toggleAuto() {
    autoEnabled = !autoEnabled;
    nextCycle = CYCLE_SECONDS;
    refreshAutoUI();
  }

  function toggleSound() {
    if (!audio.started) audio.init();
    audio.setMuted(!audio.muted);
    refreshSoundUI();
  }

  // Track selected character
  let selectedCharacter = 'default';

  // Character selection handler
  document.querySelectorAll('#char-selector .char-card').forEach(card => {
    card.addEventListener('click', () => {
      // Deselect previously selected
      document.querySelectorAll('#char-selector .char-card.selected').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      selectedCharacter = card.dataset.character;
    });
  });

  function start() {
    if (started) return;
    started = true;
    audio.init();
    audio.resume();

    // Set up player based on selected character
    if (selectedCharacter === 'tank') {
      // Tank character - HP 225, MP 60
      player.maxHP = 225;
      player.HP = 225;
      player.maxMP = 60;
      player.MP = 60;
      // Could also swap player model here if needed
    } else if (selectedCharacter === 'hunter') {
      // Hunter character - HP 160, MP 95
      player.maxHP = 160;
      player.HP = 160;
      player.maxMP = 95;
      player.MP = 95;
    } else if (selectedCharacter === 'assassin') {
      // Assassin character - HP 95, MP 85
      player.maxHP = 95;
      player.HP = 95;
      player.maxMP = 85;
      player.MP = 85;
    } else if (selectedCharacter === 'support') {
      // Support character - HP 135, MP 180
      player.maxHP = 135;
      player.HP = 135;
      player.maxMP = 180;
      player.MP = 180;
    } else {
      // Default - keep existing stats
    }

    player.enabled = true;
    camCtrl.yaw = 0;
    camCtrl.pitch = 0.19;
    camCtrl.snap(player);
    elStart.classList.add('hidden');
    elHud.classList.remove('hidden');
    // Hide settings panel if visible
    const settingsPanel = $('settings-panel');
    if (settingsPanel) settingsPanel.classList.add('hidden');
    nextCycle = CYCLE_SECONDS;
    refreshAutoUI();
    refreshSoundUI();
    // Initialize touch controls after game start (so player exists)
    initTouchControls();
  }

  // Open settings panel from start screen
  function openStartSettingsPanel() {
    elStart.classList.add('hidden');
    const panel = $('settings-panel');
    if (panel) panel.classList.remove('hidden');
    settingsBtn.classList.add('hidden');
  }

  // Close settings panel from start screen and return
  function closeStartSettingsPanel() {
    const panel = $('settings-panel');
    if (panel) panel.classList.add('hidden');
    elStart.classList.remove('hidden');
    settingsBtn.classList.remove('hidden');
  }

  refreshWeatherUI(weather.mode);
  refreshAutoUI();
  refreshSoundUI();

  elEnter.addEventListener('click', start);
  elAutoBtn.addEventListener('click', toggleAuto);
  elSoundBtn.addEventListener('click', toggleSound);
  // weather dock buttons removed from UI; handled via Settings panel instead

  window.addEventListener('keydown', (e) => {
    if (!started) {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') start();
      return;
    }
    if (e.repeat) return;

    // --- toggles via settings (direct comparison) ---
    if (e.code === settings.toggleSound) {
      toggleSound();
      return;
    }
    if (e.code === settings.toggleAuto) {
      toggleAuto();
      return;
    }

    // --- weather hot-keys using settings map (remappable) ---
    if (e.code.startsWith('Digit')) {
      // check against configured weather keys first
      const weatherIdMap = {
        'Digit1': 'sunshine',
        'Digit2': 'cloudy',
        'Digit3': 'windy',
        'Digit4': 'rain',
        'Digit5': 'storm',
      };
      const mappedWeather = weatherIdMap[e.code];
      if (mappedWeather && PRESETS[mappedWeather]) {
        selectWeather(mappedWeather, { user: true });
      } else {
        // fallback: default digit 1-5 -> weather indices 0-4
        const idx = parseInt(e.code.slice(5), 10) - 1;
        if (idx >= 0 && idx < WEATHER_ORDER.length) {
          selectWeather(WEATHER_ORDER[idx], { user: true });
        }
      }
      return;
    }

    // --- spell casting using configured keys (all 9 skills) ---
    const dir = new THREE.Vector3(-Math.sin(player.heading), 0, -Math.cos(player.heading));
    const spellMap = {
      'spellFireball': 'fireball',
      'spellIceStorm': 'icestorm',
      'spellHeal': 'heal',
      'spellLightning': 'lightning',
      'spellWindGust': 'wind_gust',
      'spellPoisonCloud': 'poison_cloud',
      'spellEarthquake': 'earthquake',
      'spellHolyLight': 'holy_light',
      'spellDarkShadow': 'dark_shadow',
      'spellSupaNova': 'supa_nova',
      'spellExplosionReference': 'explosion_reference',
      'spellDestructiveLaser': 'destructive_laser',
      'spellSpiritBomb': 'spirit_bomb',
      'spellNovaBurst': 'nova_burst',
    };
    const castMap = {
      'spellFireball': settings.spellFireball,
      'spellIceStorm': settings.spellIceStorm,
      'spellHeal': settings.spellHeal,
      'spellLightning': settings.spellLightning,
      'spellWindGust': settings.spellWindGust,
      'spellPoisonCloud': settings.spellPoisonCloud,
      'spellEarthquake': settings.spellEarthquake,
      'spellHolyLight': settings.spellHolyLight,
      'spellDarkShadow': settings.spellDarkShadow,
      'spellSupaNova': settings.spellSupaNova,
      'spellExplosionReference': settings.spellExplosionReference,
      'spellDestructiveLaser': settings.spellDestructiveLaser,
      'spellSpiritBomb': settings.spellSpiritBomb,
      'spellNovaBurst': settings.spellNovaBurst,
    };
    for (const [settingId, skillId] of Object.entries(castMap)) {
      if (e.code === settings[settingId]) {
        skillManager.castSkill(skillId, player.position, dir);
        if (skillManager.audio) skillManager.audio.playSpellCast(skillId);
        return;
      }
    }
  });

  // --- Touch controls (mobile) ---------------------------------------------
  const touchOverlay = $('touch-controls');
  const joyBase = $('joystick-base');
  const joyThumb = $('joystick-thumb');
  const btnJump = $('btn-jump');
  const btnSprint = $('btn-sprint');
  const touchSpells = Array.from(document.querySelectorAll('.touch-spell'));
  const TOUCH_SPELL_IDS = {
    fireball: 'fireball', icestorm: 'icestorm', heal: 'heal', lightning: 'lightning',
    wind_gust: 'wind_gust', poison_cloud: 'poison_cloud', earthquake: 'earthquake',
    holy_light: 'holy_light', dark_shadow: 'dark_shadow',
    supa_nova: 'supa_nova', explosion_reference: 'explosion_reference', destructive_laser: 'destructive_laser', spirit_bomb: 'spirit_bomb', nova_burst: 'nova_burst',
  };
  const castFromTouch = (skillId) => {
    const dir = new THREE.Vector3(-Math.sin(player.heading), 0, -Math.cos(player.heading));
    skillManager.castSkill(skillId, player.position, dir);
    if (skillManager.audio) skillManager.audio.playSpellCast(skillId);
  };
  if (isMobile && touchOverlay && joyBase && joyThumb) {
    touchOverlay.classList.remove('hidden');
    const MOVE = { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS' };
    let joyPointer = null;
    const clearMove = () => { Object.values(MOVE).forEach((k) => player.keys.delete(k)); };
    const applyJoy = (dx, dy) => {
      const max = 42;
      // Apply sensitivity to the maximum range
      const effectiveMax = max * sensitivity;
      const len = Math.hypot(dx, dy);
      const s = len > effectiveMax ? effectiveMax / len : 1;
      const nx = dx * s, ny = dy * s;
      joyThumb.style.transform = `translate(${nx}px, ${ny}px)`;
      clearMove();
      // Adjust dead zone for sensitivity
      const deadZone = 8 / sensitivity;
      if (nx < -deadZone) player.keys.add(MOVE.left);
      if (nx > deadZone) player.keys.add(MOVE.right);
      if (ny < -deadZone) player.keys.add(MOVE.up);
      if (ny > deadZone) player.keys.add(MOVE.down);
    };
    const joyFromEvent = (e) => {
      const r = joyBase.getBoundingClientRect();
      // Apply sensitivity multiplier
      const dx = (e.clientX - (r.left + r.width / 2)) * sensitivity;
      const dy = (e.clientY - (r.top + r.height / 2)) * sensitivity;
      applyJoy(dx, dy);
    };
    joyBase.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      joyPointer = e.pointerId;
      joyBase.setPointerCapture(e.pointerId);
      joyFromEvent(e);
    });
    joyBase.addEventListener('pointermove', (e) => {
      if (e.pointerId !== joyPointer) return;
      e.preventDefault();
      joyFromEvent(e);
    });
    const endJoy = (e) => {
      if (e.pointerId !== joyPointer) return;
      joyPointer = null;
      clearMove();
      joyThumb.style.transform = 'translate(0px, 0px)';
    };
    joyBase.addEventListener('pointerup', endJoy);
    joyBase.addEventListener('pointercancel', endJoy);
    if (btnJump) btnJump.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (started) player.jumpQueued = true;
    });
    if (btnSprint) {
      btnSprint.addEventListener('pointerdown', (e) => { e.preventDefault(); player.keys.add('ShiftLeft'); });
      const stopSprint = () => player.keys.delete('ShiftLeft');
      btnSprint.addEventListener('pointerup', stopSprint);
      btnSprint.addEventListener('pointercancel', stopSprint);
      btnSprint.addEventListener('pointerleave', stopSprint);
    }
    for (const btn of touchSpells) {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        if (!started) { start(); return; }
        const id = TOUCH_SPELL_IDS[btn.dataset.spell];
        if (id) castFromTouch(id);
      });
    }
  }

  // --- Settings panel ---
  const settingsBtn = $('settings-btn');
  const closeSettingsBtn = $('close-settings-btn');
  const saveSettingsBtn = $('save-settings-btn');
  const showHintsChx = $('show-hints');
  const showWeatherDockChx = $('show-weather-dock');

  function openSettingsPanel() {
    settingsBtn.classList.add('hidden');
    const panel = $('settings-panel');
    panel.classList.remove('hidden');
    // populate key inputs + tag each with its setting ID
    const keyMap = {
      'moveForward': $('key-forward'),
      'moveBackward': $('key-backward'),
      'moveLeft': $('key-left'),
      'moveRight': $('key-right'),
      'jump': $('key-jump'),
      'sprint': $('key-sprint'),
      'spellFireball': $('key-fireball'),
      'spellIceStorm': $('key-icestorm'),
      'spellHeal': $('key-heal'),
      'spellLightning': $('key-lightning'),
      'spellWindGust': $('key-windgust'),
      'spellPoisonCloud': $('key-poisoncloud'),
      'spellEarthquake': $('key-earthquake'),
      'spellHolyLight': $('key-holylight'),
      'spellDarkShadow': $('key-darkshadow'),
      'spellSupaNova': $('key-supanova'),
      'spellExplosionReference': $('key-explosionreference'),
      'spellDestructiveLaser': $('key-destructivelaser'),
      'spellSpiritBomb': $('key-spiritbomb'),
      'spellNovaBurst': $('key-novaburst'),
    };
    // collect currently assigned codes for duplicate detection
    const assignedCodes = new Set(Object.values(settings));
    Object.entries(keyMap).forEach(([settingId, input]) => {
      input.dataset.setting = settingId;
      const code = settings[settingId];
      if (code) input.value = code;
      // clear duplicate if this input already holds a key held elsewhere
      if (input.value && assignedCodes.has(input.value) && input.value !== code) {
        settings[input.dataset.setting] = '';
        saveSettings();
      }
    });
    showHintsChx.checked = settings.showHints !== undefined ? settings.showHints : true;
    showWeatherDockChx.checked = settings.showWeatherDock !== undefined ? settings.showWeatherDock : true;
    // touch controls toggle
    const touchToggle = $('touch-controls-toggle');
    if (touchToggle) {
      touchToggle.checked = isMobile || prefersCoarsePointer;
    }
    // joystick sensitivity slider
    const sensitivitySlider = $('joy-sensitivity');
    if (sensitivitySlider) {
      sensitivitySlider.value = settings.joystickSensitivity || 1.0;
    }
  }

  function closeSettingsPanel() {
    const panel = $('settings-panel');
    if (!panel) return;
    panel.classList.add('hidden');
    if (started) {
      settingsBtn.classList.remove('hidden');
    } else {
      // we came from start screen
      elStart.classList.remove('hidden');
      settingsBtn.classList.remove('hidden');
    }
  }

  function saveSettingsFromPanel() {
    const keyMap = {
      'moveForward': $('key-forward'),
      'moveBackward': $('key-backward'),
      'moveLeft': $('key-left'),
      'moveRight': $('key-right'),
      'jump': $('key-jump'),
      'sprint': $('key-sprint'),
      'spellFireball': $('key-fireball'),
      'spellIceStorm': $('key-icestorm'),
      'spellHeal': $('key-heal'),
      'spellLightning': $('key-lightning'),
      'spellWindGust': $('key-windgust'),
      'spellPoisonCloud': $('key-poisoncloud'),
      'spellEarthquake': $('key-earthquake'),
      'spellHolyLight': $('key-holylight'),
      'spellDarkShadow': $('key-darkshadow'),
      'spellSupaNova': $('key-supanova'),
      'spellExplosionReference': $('key-explosionreference'),
      'spellDestructiveLaser': $('key-destructivelaser'),
      'spellSpiritBomb': $('key-spiritbomb'),
      'spellNovaBurst': $('key-novaburst'),
    };

    // remap keys
    Object.entries(keyMap).forEach(([settingId, input]) => {
      const newCode = input.value.trim();
      if (newCode && newCode !== settings[settingId]) {
        remapSetting(settingId, newCode);
      }
    });

    // update boolean settings
    settings.showHints = showHintsChx.checked;
    settings.showWeatherDock = showWeatherDockChx.checked;
    
    // update joystick sensitivity from slider
    const sensitivityInput = document.getElementById('joy-sensitivity');
    if (sensitivityInput) {
      const newSensitivity = parseFloat(sensitivityInput.value);
      if (newSensitivity >= 0.5 && newSensitivity <= 2.0) {
        settings.joystickSensitivity = newSensitivity;
      }
    }
    saveSettings();

    // update UI visibility
    if (!settings.showHints) {
      const hintDiv = document.querySelector('.controls-hint');
      if (hintDiv) hintDiv.style.display = 'none';
    }
    if (!settings.showWeatherDock) {
      // weather dock is already removed from HTML, but show/hide logic for future use
    }

    closeSettingsPanel();
  }

  settingsBtn.addEventListener('click', openSettingsPanel);
  closeSettingsBtn.addEventListener('click', closeSettingsPanel);

  // Start screen settings button
  const startSettingsBtn = $('start-settings-btn');
  if (startSettingsBtn) {
    startSettingsBtn.addEventListener('click', openStartSettingsPanel);
  }
  saveSettingsBtn.addEventListener('click', saveSettingsFromPanel);
  // touch controls toggle
  const touchToggle = $('touch-controls-toggle');
  if (touchToggle) {
    touchToggle.addEventListener('change', (e) => {
      const shouldShow = e.target.checked;
      const touchOverlay = $('touch-controls');
      if (touchOverlay) {
        touchOverlay.classList.toggle('hidden', !shouldShow);
      }
      // if disabling touch on desktop, also reset pointer events
      if (!shouldShow && isMobile) {
        document.body.style.touchAction = '';
      }
    });
  }

  // Allow typing new key bindings directly in the inputs
  // (prevent default form submission on Enter, and capture the key)
  // Pressing a key assigns it; pressing a second key that's already assigned
  // swaps the two bindings so no duplicates exist.
  const assignedKeys = new Set(Object.values(settings));
  document.querySelectorAll('.key-input').forEach(input => {
    const correspondingSetting = input.dataset.setting; // set in openSettingsPanel
    input.addEventListener('keydown', (e) => {
      e.preventDefault();
      // allow any key code except known modifiers that would break gameplay
      const blocked = new Set(['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12']);
      if (blocked.has(e.code)) {
        input.value = '';
        return;
      }
      const newCode = e.code;
      // check for duplicate: if this key is already assigned to a different setting
      if (assignedKeys.has(newCode) && newCode !== input.value) {
        // swap: find the setting that currently has this key, clear it, assign to new input
        const duplicateSetting = Object.entries(settings).find(([_, code]) => code === newCode);
        if (duplicateSetting) {
          const [dupId] = duplicateSetting;
          // clear the duplicate setting (set to empty, user can re-press)
          settings[dupId] = '';
          saveSettings();
        }
      }
      assignedKeys.add(newCode);
      input.value = newCode;
    });
    input.addEventListener('input', (e) => {
      // keep only alphanumeric key code format
      const val = input.value.replace(/[^A-Za-z0-9]/g, '');
      input.value = val.length > 0 ? val : '';
    });
  });

  // --- Touch controls initialization (after boot, when player is started) ---
  function initTouchControls() {
    if (!isMobile) return; // only set up on mobile

    // Prevent page scroll/zoom during gameplay
    document.body.style.touchAction = 'none';

    // Calibrate joystick sensitivity based on settings
    const sensitivity = settings.joystickSensitivity !== undefined 
      ? Math.max(0.5, Math.min(2.0, settings.joystickSensitivity)) 
      : 1.0;

    // --- Left Virtual Joystick ---
    const joystickBase = document.getElementById('joystick-base');
    const joystickThumb = document.getElementById('joystick-thumb');
    let joystickActive = false;
    let lastPointerId = null;

    function getPointerEvent(type, e) {
      return e.changedTouches ? e.changedTouches.find(t => t.pointerId === lastPointerId) : e;
    }

    // Start: joystick touch down
    joystickBase.addEventListener('pointerdown', (e) => {
      if (isMobile && joystickActive && e.pointerId !== lastPointerId) return;
      joystickActive = true;
      lastPointerId = e.pointerId;
      joystickThumb.style.transform = 'translate(0, 0)';
    });

    // Move: pointer move on joystick base
    document.addEventListener('pointermove', (e) => {
      const ptr = getPointerEvent('move', e);
      if (!ptr || ptr.pointerId !== lastPointerId) return;
      if (!joystickActive) return;

      const rect = joystickBase.getBoundingClientRect();
      const x = ptr.clientX - rect.left - rect.width / 2;
      const y = ptr.clientY - rect.top - rect.height / 2;
      const max = rect.width / 2 - 10;
      const dx = Math.max(-max, Math.min(max, x));
      const dy = Math.max(-max, Math.min(max, y));

      joystickThumb.style.transform = `translate(${dx}px, ${dy}px)`;

      // Calculate movement direction — map to WASD-equivalent
      // joystick quadrant determines forward/back/left/right
      const absX = Math.abs(dx);
      const absY = Math.abs(dy);
      if (absY > absX) {
        // Forward/Back (up/down)
        if (dy < 0) emitKey('KeyW'); // forward
        else emitKey('KeyS'); // backward
      } else {
        // Left/Right (left/right)
        if (dx < 0) emitKey('KeyA'); // left
        else emitKey('KeyD'); // right
      }
    });

    // End: pointer up
    document.addEventListener('pointerup', (e) => {
      const ptr = getPointerEvent('up', e);
      if (!ptr || ptr.pointerId !== lastPointerId) return;
      joystickActive = false;
      joystickThumb.style.transform = 'translate(0, 0)';
      // Release all movement keys when finger leaves joystick
      releaseAllMovementKeys();
    });

    // --- Right Button Panel ---
    const buttonPanel = document.getElementById('button-panel');
    const spellButtons = document.querySelectorAll('.touch-spell');
    const jumpBtn = document.getElementById('btn-jump');
    const sprintBtn = document.getElementById('btn-sprint');

    function emitKey(code) {
      // Dispatch a keyboard event that main.js keydown handler will pick up
      const ke = new KeyboardEvent('keydown', { code, bubbles: true });
      document.dispatchEvent(ke);
    }

    function releaseAllMovementKeys() {
      // Dispatch keyup for movement keys
      ['KeyW', 'KeyA', 'KeyS', 'KeyD'].forEach(code => {
        const ke = new KeyboardEvent('keyup', { code, bubbles: true });
        document.dispatchEvent(ke);
      });
    }

    // Jump button
    jumpBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      emitKey('Space');
    });

    // Sprint button
    sprintBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      emitKey('ShiftLeft');
    });

    // Spell buttons
    spellButtons.forEach(btn => {
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const spell = btn.dataset.spell;
        // Map spell name to the settings key code
        const spellKeyMap = {
          fireball: settings.spellFireball,
          icestorm: settings.spellIceStorm,
          heal: settings.spellHeal,
          lightning: settings.spellLightning,
          wind_gust: settings.spellWindGust,
          poison_cloud: settings.spellPoisonCloud,
          earthquake: settings.spellEarthquake,
          holy_light: settings.spellHolyLight,
          dark_shadow: settings.spellDarkShadow,
          supa_nova: settings.spellSupaNova,
          explosion_reference: settings.spellExplosionReference,
          destructive_laser: settings.spellDestructiveLaser,
          spirit_bomb: settings.spellSpiritBomb,
          nova_burst: settings.spellNovaBurst,
        };
        const keyCode = spellKeyMap[spell];
        if (keyCode) {
          emitKey(keyCode);
        }
      });
    });
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight, false);
  });

  // ------------------------------------------------------------------------
  // main loop
  // ------------------------------------------------------------------------
  setLoading(1.0, 'Ready');
  elLoading.classList.add('hidden');
  elStart.classList.remove('hidden');

  let lastFrame = performance.now();
  let time = 0;
  let frames = 0;
  let fpsTime = 0;
  let lastFPSUpdate = 0;

  function applyWeatherVisuals(p) {
    const flash = weather.flash;

    // lighting
    sun.color.copy(p.sunColor);
    sun.intensity = p.sunIntensity + flash * 3.2;
    hemi.color.copy(p.hemiSky);
    hemi.groundColor.copy(p.hemiGround);
    hemi.intensity = p.hemiIntensity + flash * 2.0;
    fill.intensity = 0.22 + p.hemiIntensity * 0.12;

    // sun position follows the player so shadows stay crisp nearby
    sun.position.copy(player.position).addScaledVector(p.sunDir, 78);
    sun.position.y = Math.max(sun.position.y, player.position.y + 18);
    sun.target.position.copy(player.position);
    sun.target.updateMatrixWorld();

    // atmosphere
    renderer.toneMappingExposure = p.exposure + flash * 0.14;
    scene.fog.color.copy(p.fogColor);
    scene.fog.density = p.fogDensity;

    // sky
    sky.update(time, p);
    sky.follow(camera);

    // wind on grass
    windUniforms.uTime.value = time;
    windUniforms.uWind.value = p.wind;

    // wet ground
    terrain.material.roughness = 0.97 - 0.42 * p.wetness;
    terrain.material.color.setScalar(1 - 0.16 * p.wetness);
  }

  const debugMode = params.has('debug');
  let lastFrameError = 'none';
  let lastDebugUpdate = 0;
  let debugPanel = null;
  if (debugMode) {
    debugPanel = document.createElement('pre');
    debugPanel.id = 'aether-debug';
    Object.assign(debugPanel.style, {
      position: 'fixed', left: '12px', bottom: '12px', zIndex: '9999',
      maxWidth: 'min(680px, calc(100vw - 24px))', maxHeight: '40vh',
      overflow: 'auto', margin: '0', padding: '10px 12px',
      color: '#d9f7ff', background: 'rgba(0,0,0,.82)',
      border: '1px solid rgba(143,233,230,.45)', borderRadius: '8px',
      font: '12px/1.45 ui-monospace, SFMono-Regular, Consolas, monospace',
      whiteSpace: 'pre-wrap', pointerEvents: 'none',
    });
    document.body.appendChild(debugPanel);
  }

  function reportFrameError(stage, err) {
    lastFrameError = `${stage}: ${err?.stack || err?.message || String(err)}`;
    console.error('Aetherfall frame error:', stage, err);
  }

  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    reportFrameError('WebGL context lost', new Error(event.statusMessage || 'The graphics context was lost.'));
  });
  canvas.addEventListener('webglcontextrestored', () => {
    lastFrameError = 'WebGL context restored';
  });

  function animate() {
    requestAnimationFrame(animate);
    const now = performance.now();
    const dt = Math.min((now - lastFrame) / 1000, 0.05);
    lastFrame = now;
    time += dt;

    // Keep simulation failures from preventing the renderer from drawing.
    try {
      if (!started) {
        camCtrl.yaw = Math.sin(time * 0.13) * 0.34;
        camCtrl.pitch = 0.17 + Math.sin(time * 0.09) * 0.03;
      }

      player.update(dt, time, camCtrl.yaw);
      camCtrl.update(dt, player, getHeight);

      const p = weather.update(dt, time, camera, player.position);

      if (started && autoEnabled) {
        nextCycle -= dt;
        if (nextCycle <= 0) {
          nextCycle = CYCLE_SECONDS;
          cycleWeather();
        }
      }

      applyWeatherVisuals(p);
      world.update(dt, time, p);
      ring.position.y = getGroundHeight(0, -22) + 0.08;
      ring.material.opacity = 0.05 + (0.03 + Math.sin(time * 0.8) * 0.02);
      dust.update(dt, p.wetness);
      skillManager.update(dt);
      audio.update(p, time);
    } catch (err) {
      reportFrameError('Simulation update failed', err);
    }

    // Render independently so a gameplay-system exception cannot leave a blank canvas.
    try {
      renderer.render(scene, camera);
    } catch (err) {
      reportFrameError('Renderer failed', err);
    }

    frames++;
    fpsTime += dt;
    if (fpsTime > 1) {
      const currentFPS = frames / fpsTime;
      window.__lastFPS = currentFPS;
      if (console && console.info) console.info(`Aetherfall FPS: ${currentFPS.toFixed(1)}`);
      frames = 0;
      fpsTime = 0;
    }

    if (debugPanel && now - lastDebugUpdate > 500) {
      lastDebugUpdate = now;
      const gl = renderer.getContext();
      const size = new THREE.Vector2();
      renderer.getSize(size);
      debugPanel.textContent = [
        `AETHERFALL DEBUG | started=${started} | quality=${quality.toFixed(2)} | low=${low}`,
        `scene children: ${scene.children.length}`,
        `camera: ${camera.position.x.toFixed(2)}, ${camera.position.y.toFixed(2)}, ${camera.position.z.toFixed(2)}`,
        `canvas: ${renderer.domElement.width}x${renderer.domElement.height} | viewport: ${size.x}x${size.y}`,
        `draw calls: ${renderer.info.render.calls} | triangles: ${renderer.info.render.triangles}`,
        `context lost: ${gl.isContextLost()} | GL error: 0x${gl.getError().toString(16)}`,
        `renderer: ${gl.getParameter(gl.RENDERER)}`,
        `last frame error: ${lastFrameError}`,
      ].join(String.fromCharCode(10));
    }
  }

  // expose a tiny debug surface for automated checks / console tinkering
  window.__aether = {
    scene, camera, renderer, player, weather, world, sky, audio, camCtrl, skillManager,
    selectWeather, toggleAuto, start, get started() { return started; },
    setTimeOfDayLike: null,
  };

  animate();
}

boot().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  $('loading-text').textContent = 'Something went wrong while loading the arena. Check the console for details.';
});
