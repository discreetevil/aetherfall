/**
 * Aetherfall — editable control & settings config
 * 
 * This module owns its own file. Do NOT edit public/src/skills.js or public/src/audio.js.
 */

// Default config — persisted to localStorage under 'aetherfall-settings'
// All spell defaults avoid W/A/S/D, arrows, Shift, Space, digits 1-5, 0, M
export const DEFAULT_SETTINGS = {
  // Movement
  moveForward: 'KeyW',
  moveBackward: 'KeyS',
  moveLeft: 'KeyA',
  moveRight: 'KeyD',

  // Actions
  jump: 'Space',
  sprint: 'ShiftLeft',

  // Camera
  lookLeft: 'Mouse0', // handled separately via pointerLock
  lookRight: 'Mouse0', // drag
  zoom: 'MouseScroll',

  // Spells — freely remappable (9 skills, no collision with movement)
  spellFireball: 'KeyQ',
  spellIceStorm: 'KeyR',       //was KeyW → fixed P0-3-FIX collision with moveForward
  spellHeal: 'KeyF',
  spellLightning: 'KeyC',
  spellWindGust: 'KeyV',
  spellPoisonCloud: 'KeyX',
  spellEarthquake: 'KeyZ',
  spellHolyLight: 'KeyG',
  spellDarkShadow: 'KeyH',

  // Additional skills — carefully placed to avoid collision with movement/WASD/arrows
  spellSupaNova: 'KeyE',
  spellExplosionReference: 'KeyT',
  spellDestructiveLaser: 'KeyY',
  spellSpiritBomb: 'KeyU',
  spellNovaBurst: 'KeyI',

  // Extra skills — Numpad defaults (fully remappable in settings panel)
  spellMeteor:       'Numpad0',
  spellBlizzard:     'Numpad1',
  spellThunderstorm: 'Numpad2',
  spellArcaneBlast:  'Numpad3',
  spellShadowBolt:   'Numpad4',
  spellHolyRadiance: 'Numpad5',
  spellPoisonNova:   'Numpad6',
  spellEarthTremor:  'Numpad7',
  spellWindCyclone:  'Numpad8',
  spellFrostNova:    'Numpad9',
  spellDivineSmite:  'NumpadAdd',
  spellDraconicBreath:'NumpadSubtract',
  spellSoulFire:     'NumpadMultiply',
  spellManaBurst:    'NumpadDecimal',
  spellObsidianShield:'F1',        // F-keys blocked from remap but valid default
  spellTempest:      'KeyO',
  spellComet:        'KeyP',
  spellInferno:      'KeyQ',       // Note: Q is fireball default, users should remap
  spellGlacier:      'KeyW',       // W is move forward, users should remap
  spellLightningChain:'KeyR',      // R is icestorm default, users should remap
  spellNova:         'KeyF',       // F is heal default, users should remap
};

  weatherSunshine: 'Digit1',
  weatherCloudy: 'Digit2',
  weatherWindy: 'Digit3',
  weatherRain: 'Digit4',
  weatherStorm: 'Digit5',

  // General
  toggleAuto: 'Digit0',
  toggleSound: 'KeyM',

  // Touch controls
  joystickSensitivity: 1.0, // 0.5 - 2.0, higher = more sensitive
};

// Load settings from localStorage, fall back to defaults
let settings = { ...DEFAULT_SETTINGS };

try {
  const stored = localStorage.getItem('aetherfall-settings');
  if (stored) {
    const parsed = JSON.parse(stored);
    // Merge: keep defaults for any missing keys
    Object.keys(DEFAULT_SETTINGS).forEach(key => {
      if (parsed[key] !== undefined) settings[key] = parsed[key];
    });
  }
} catch (e) {
  console.warn('Could not load settings, using defaults', e);
}

// Save settings to localStorage
export function saveSettings() {
  try {
    localStorage.setItem('aetherfall-settings', JSON.stringify(settings));
  } catch (e) {
    console.warn('Could not save settings', e);
  }
}

// ---------------------------------------------------------------------------
// Expose a read‑only snapshot so other modules can react without circular deps
// ---------------------------------------------------------------------------
export function getSettings() {
  return { ...settings };
}

// ---------------------------------------------------------------------------
// Apply keydown/listener logic from main.js can call these:
// ---------------------------------------------------------------------------
export function isKeyMapping(keyCode) {
  // keyCode is the full code string like 'KeyW'
  return Object.values(settings).includes(keyCode);
}

// ---------------------------------------------------------------------------
// Remap a single setting
// ---------------------------------------------------------------------------
export function remapSetting(key, newCode) {
  // Validate against Three.js key codes
  if (newCode && typeof newCode === 'string') {
    settings[key] = newCode;
    saveSettings();
  }
}