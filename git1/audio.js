// Procedural audio: everything is synthesized with the Web Audio API.
// No audio files to download, and the mix reacts live to the weather.

// ---- spell schools (contract: docs/COORDINATION.md §6.1) ------------------
const SCHOOLS = ['fire', 'frost', 'heal', 'lightning', 'wind', 'poison', 'earth', 'holy', 'arcane', 'nova', 'laser', 'shadow', 'divine', 'mana', 'obsidian', 'tempest', 'comet', 'inferno', 'glacier', 'lightning_chain'];
const SCHOOL_BY_ID = {
  fireball: 'fire',
  icestorm: 'frost',
  heal: 'heal',
  lightning: 'lightning',
  wind_gust: 'wind',
  poison_cloud: 'poison',
  earthquake: 'earth',
  holy_light: 'holy',
  dark_shadow: 'arcane',
  supa_nova: 'nova',
  explosion_reference: 'laser',
  destructive_laser: 'laser',
  spirit_bomb: 'holy',
  nova_burst: 'nova',
  meteor: 'shadow',
  blizzard: 'frost',
  thunderstorm: 'lightning',
  arcane_blast: 'arcane',
  shadow_bolt: 'shadow',
  holy_radiance: 'divine',
  poison_nova: 'poison',
  earth_tremor: 'earth',
  wind_cyclone: 'wind',
  frost_nova: 'frost',
  divine_smite: 'divine',
  draconic_breath: 'fire',
  soul_fire: 'fire',
  mana_burst: 'mana',
  obsidian_shield: 'obsidian',
  tempest: 'wind',
  comet: 'fire',
  inferno: 'fire',
  glacier: 'frost',
  lightning_chain: 'lightning',
  nova: 'nova',
};
const DEFAULT_POWER = {
  fire: 0.6, frost: 0.8, heal: 0.35, lightning: 0.9, wind: 0.4,
  poison: 0.4, earth: 1.0, holy: 0.5, arcane: 0.5,
  nova: 0.7, laser: 0.8,
  shadow: 0.6, divine: 0.7, mana: 0.6, obsidian: 0.5,
  tempest: 0.6, comet: 0.7, inferno: 0.7, glacier: 0.5,
  lightning_chain: 0.7,
};
const MAX_VOICES = 24;

function toSchool(value) {
  if (!value) return 'arcane';
  const key = String(value).toLowerCase();
  if (SCHOOL_BY_ID[key]) return SCHOOL_BY_ID[key];
  return SCHOOLS.indexOf(key) >= 0 ? key : 'arcane';
}

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.started = false;
    this.muted = false;
    this.masterVolume = 0.72;
    // quality tier: 'high' (desktop, MAX_VOICES) or 'low' (mobile, 12 voices +
    // fewer layered embellishments). Set via setQualityTier().
    this.qualityTier = 'high';
    this.maxVoices = MAX_VOICES;
    this._lastUpdate = -1;
    this._latest = { wind: 0.2, rain: 0, storm: 0, wetness: 0 };
    // spell SFX state: active voice count (capped at maxVoices) + dedupe stamps
    // so main.js's direct playSpellCast() call and the bus event for the same
    // cast merge into one layered sound instead of playing twice.
    this.sfxBus = null;
    this._activeVoices = 0;
    this._lastImpact = {};
    this._lastCast = {};
    this._eventsAttached = false;
    this._unlockBound = false;
    this._onFirstGesture = null;
    this._onVisibility = null;
    this._onSkillCast = (e) => {
      const d = (e && e.detail) || {};
      this.playSpellCast(d.id || d.school);
    };
    this._onSkillImpact = (e) => {
      const d = (e && e.detail) || {};
      this.playImpact(d.school || d.id, d.power);
    };
    this.attachSkillEvents();
    // Mobile: an AudioContext only starts from a user gesture. Listen for the
    // first touch/pointer/click/key so audio unlocks even if main.js's own
    // start handler is missed (touchend often fires before click on iOS).
    this.attachUnlockHandlers();
  }

  // ---- audio unlock (mobile-safe, idempotent) ------------------------------
  attachUnlockHandlers() {
    if (this._unlockBound || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    this._unlockBound = true;
    this._onFirstGesture = () => { this._tryUnlock(); };
    const opts = { passive: true };
    try {
      window.addEventListener('pointerdown', this._onFirstGesture, opts);
      window.addEventListener('touchstart', this._onFirstGesture, opts);
      window.addEventListener('touchend', this._onFirstGesture, opts);
      window.addEventListener('click', this._onFirstGesture, opts);
      window.addEventListener('keydown', this._onFirstGesture, opts);
      if (typeof document !== 'undefined' && document.addEventListener) {
        this._onVisibility = () => {
          if (document.visibilityState === 'visible') this._tryUnlock();
        };
        document.addEventListener('visibilitychange', this._onVisibility);
      }
    } catch (e) { /* best effort on locked-down browsers */ }
  }

  detachUnlockHandlers() {
    if (!this._unlockBound) return;
    this._unlockBound = false;
    const h = this._onFirstGesture;
    try {
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('pointerdown', h);
        window.removeEventListener('touchstart', h);
        window.removeEventListener('touchend', h);
        window.removeEventListener('click', h);
        window.removeEventListener('keydown', h);
      }
      if (this._onVisibility && typeof document !== 'undefined' && document.removeEventListener) {
        document.removeEventListener('visibilitychange', this._onVisibility);
      }
    } catch (e) { /* ignore */ }
    this._onFirstGesture = null;
    this._onVisibility = null;
  }

  _tryUnlock() {
    try {
      if (!this.started) this.init();
      if (!this.ctx) return; // AudioContext unavailable: stay silent, never throw
      if (this.ctx.state !== 'running') this.resume();
      if (this.ctx.state === 'running') this.detachUnlockHandlers();
    } catch (e) { /* a gesture must never throw */ }
  }

  // Public alias so main.js/QA can force an unlock attempt (returns availability).
  unlock() {
    this._tryUnlock();
    return !!this.ctx;
  }

  // Low tier trims the voice budget and the most expensive decorative layers.
  // Existing public API and the ±5 % pitch layering are unchanged.
  setQualityTier(tier) {
    const low = String(tier).toLowerCase() === 'low';
    this.qualityTier = low ? 'low' : 'high';
    this.maxVoices = low ? 12 : MAX_VOICES;
    return this.qualityTier;
  }

  _low() {
    return this.qualityTier === 'low';
  }

  // Idempotent: audio.js owns the skill-event subscription so skills.js needs
  // no audio edits. Also safe to call again from main.js after init().
  attachSkillEvents() {
    if (this._eventsAttached || typeof window === 'undefined') return;
    window.addEventListener('aether:skillcast', this._onSkillCast);
    window.addEventListener('aether:skillimpact', this._onSkillImpact);
    this._eventsAttached = true;
  }

  dispose() {
    if (this._eventsAttached && typeof window !== 'undefined') {
      window.removeEventListener('aether:skillcast', this._onSkillCast);
      window.removeEventListener('aether:skillimpact', this._onSkillImpact);
    }
    this._eventsAttached = false;
    this.detachUnlockHandlers();
    this._activeVoices = 0;
    if (this.ctx && this.ctx.close) {
      try { this.ctx.close(); } catch (e) { /* already closed */ }
    }
    this.ctx = null;
    this.started = false;
    this.sfxBus = null;
  }

  init() {
    // Idempotent and exception-safe: safe to call from click, keydown,
    // touchstart/touchend, or a visibility change on mobile.
    try {
      if (this.started && this.ctx) {
        this.resume();
        return;
      }
      const AC = typeof window !== 'undefined'
        ? (window.AudioContext || window.webkitAudioContext)
        : null;
      if (!AC) return;
      const ctx = new AC();
      this.ctx = ctx;
      this.started = true;

      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.masterVolume;
      this.master.connect(ctx.destination);

      // shared noise buffer (3s)
      const sr = ctx.sampleRate;
      const len = Math.floor(sr * 3.0);
      const buf = ctx.createBuffer(1, len, sr);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      this.noiseBuffer = buf;

      // spell SFX bus: gentle compressor keeps layered impacts punchy without clipping
      this._activeVoices = 0;
      this.sfxBus = ctx.createGain();
      this.sfxBus.gain.value = 0.92;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 14;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.16;
      this.sfxBus.connect(comp).connect(this.master);

      this._buildAmbience();
      this._applyMix(this._latest, 0);

      if (ctx.state === 'running') this.detachUnlockHandlers();
      else this.resume();
    } catch (e) {
      // Construction can throw on locked-down/mobile browsers: stay silent and
      // let the next gesture retry instead of breaking the game loop.
      try { if (this.ctx && this.ctx.close) this.ctx.close(); } catch (err) { /* ignore */ }
      this.ctx = null;
      this.started = false;
      this.sfxBus = null;
    }
  }

  _loopNoise(playbackRate = 1) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    src.playbackRate.value = playbackRate;
    src.start();
    return src;
  }

  _buildAmbience() {
    const ctx = this.ctx;

    // ---- wind: two resonant layers of filtered noise ----
    this.windLow = ctx.createGain();
    this.windLow.gain.value = 0;
    this.windLow.connect(this.master);
    const windFilterLow = ctx.createBiquadFilter();
    windFilterLow.type = 'bandpass';
    windFilterLow.frequency.value = 360;
    windFilterLow.Q.value = 0.65;
    windFilterLow.connect(this.windLow);
    const windSrcLow = this._loopNoise(0.8);
    windSrcLow.connect(windFilterLow);

    this.windHigh = ctx.createGain();
    this.windHigh.gain.value = 0;
    this.windHigh.connect(this.master);
    this.windHighFilter = ctx.createBiquadFilter();
    this.windHighFilter.type = 'bandpass';
    this.windHighFilter.frequency.value = 880;
    this.windHighFilter.Q.value = 1.6;
    this.windHighFilter.connect(this.windHigh);
    const windSrcHigh = this._loopNoise(1.17);
    windSrcHigh.connect(this.windHighFilter);

    // slow filter LFOs so the wind "breathes"
    const lfo1 = ctx.createOscillator();
    lfo1.frequency.value = 0.07;
    const lfo1Gain = ctx.createGain();
    lfo1Gain.gain.value = 95;
    lfo1.connect(lfo1Gain).connect(windFilterLow.frequency);
    lfo1.start();

    const lfo2 = ctx.createOscillator();
    lfo2.frequency.value = 0.13;
    const lfo2Gain = ctx.createGain();
    lfo2Gain.gain.value = 260;
    lfo2.connect(lfo2Gain).connect(this.windHighFilter.frequency);
    lfo2.start();

    // ---- rain hiss ----
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    this.rainGain.connect(this.master);
    const rainHP = ctx.createBiquadFilter();
    rainHP.type = 'highpass';
    rainHP.frequency.value = 520;
    const rainLP = ctx.createBiquadFilter();
    rainLP.type = 'lowpass';
    rainLP.frequency.value = 4800;
    const rainSrc = this._loopNoise(1.0);
    rainSrc.connect(rainHP).connect(rainLP).connect(this.rainGain);

    // ---- low storm rumble ----
    this.rumbleGain = ctx.createGain();
    this.rumbleGain.gain.value = 0;
    this.rumbleGain.connect(this.master);
    const rumbleLP = ctx.createBiquadFilter();
    rumbleLP.type = 'lowpass';
    rumbleLP.frequency.value = 120;
    rumbleLP.Q.value = 0.6;
    const rumbleSrc = this._loopNoise(0.55);
    rumbleSrc.connect(rumbleLP).connect(this.rumbleGain);
  }

  _applyMix(params, time) {
    if (!this.ctx) return;
    this._latest = params;
    const now = this.ctx.currentTime;
    const gust = 0.62 + 0.25 * Math.sin(time * 0.55) + 0.16 * Math.sin(time * 1.37 + 1.1);
    const wind = params.wind;
    const rain = params.rain;
    const storm = params.storm;

    this.windLow.gain.setTargetAtTime(wind * 0.34 * (0.45 + gust * 0.75), now, 0.45);
    this.windHigh.gain.setTargetAtTime(wind * 0.085 * (0.35 + gust), now, 0.45);
    this.rainGain.gain.setTargetAtTime(rain * 0.2 + storm * 0.05, now, 0.6);
    this.rumbleGain.gain.setTargetAtTime(storm * 0.42 + rain * 0.06, now, 0.8);
  }

  update(params, time) {
    if (!this.ctx) return;
    if (time - this._lastUpdate < 0.12) return;
    this._lastUpdate = time;
    this._applyMix(params, time);
  }

  resume() {
    if (!this.ctx) return;
    try {
      if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        const p = this.ctx.resume();
        if (p && typeof p.catch === 'function') p.catch(() => { /* still locked */ });
      }
    } catch (e) { /* suspended/unavailable: ignore */ }
  }

  setMuted(muted) {
    this.muted = !!muted;
    try {
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(this.muted ? 0 : this.masterVolume, this.ctx.currentTime, 0.08);
      }
    } catch (e) { /* no context yet */ }
  }

  // -------------------------------------------------------------------------
  // spell / skill sound effects (layered, pooled, per-school)
  // -------------------------------------------------------------------------
  _out() {
    return this.sfxBus || this.master;
  }

  _jitter(amount = 0.05) {
    return 1 + (Math.random() * 2 - 1) * amount;
  }

  _track(source) {
    this._activeVoices++;
    source.onended = () => {
      this._activeVoices = Math.max(0, this._activeVoices - 1);
    };
  }

  // One filtered-noise voice. opts: dur, gain, attack, type, freq, freqEnd, q,
  // rate, delay, dest, curve ('exp' | 'lin'). Pitch is randomized +/-5%.
  _noise(t, opts) {
    if (this._activeVoices >= this.maxVoices) return null;
    const ctx = this.ctx;
    const t0 = t + (opts.delay || 0);
    const dur = opts.dur;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const rate = (opts.rate || 1) * this._jitter(0.05);
    src.playbackRate.value = rate;
    let node = src;
    if (opts.type) {
      const f = ctx.createBiquadFilter();
      f.type = opts.type;
      f.Q.value = opts.q !== undefined ? opts.q : 0.8;
      const f0 = Math.max(20, (opts.freq || 1000) * this._jitter(0.05));
      f.frequency.setValueAtTime(f0, t0);
      if (opts.freqEnd) {
        f.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd * this._jitter(0.05)), t0 + dur);
      }
      node.connect(f);
      node = f;
    }
    const g = ctx.createGain();
    const peak = Math.max(0.0002, opts.gain);
    const attack = Math.min(opts.attack !== undefined ? opts.attack : 0.004, dur * 0.6);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + attack);
    if (opts.curve === 'lin') g.gain.linearRampToValueAtTime(0.0001, t0 + dur);
    else g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    node.connect(g).connect(opts.dest || this._out());
    const maxOffset = Math.max(0, 3.0 - dur * rate - 0.05);
    src.start(t0, Math.random() * maxOffset);
    src.stop(t0 + dur + 0.03);
    this._track(src);
    return src;
  }

  // One oscillator voice. opts: type, freq, freqEnd, glide, dur, gain, attack,
  // delay, detune, lp, lpEnd, q, dest. Pitch is randomized +/-5%.
  _tone(t, opts) {
    if (this._activeVoices >= this.maxVoices) return null;
    const ctx = this.ctx;
    const t0 = t + (opts.delay || 0);
    const dur = opts.dur;
    const osc = ctx.createOscillator();
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(Math.max(20, (opts.freq || 440) * this._jitter(0.05)), t0);
    if (opts.freqEnd) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, opts.freqEnd * this._jitter(0.05)),
        t0 + dur * (opts.glide || 1),
      );
    }
    if (opts.detune) osc.detune.value = opts.detune;
    let node = osc;
    if (opts.lp) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(opts.lp, t0);
      if (opts.lpEnd) f.frequency.exponentialRampToValueAtTime(Math.max(30, opts.lpEnd), t0 + dur);
      f.Q.value = opts.q !== undefined ? opts.q : 0.8;
      node.connect(f);
      node = f;
    }
    const g = ctx.createGain();
    const peak = Math.max(0.0002, opts.gain);
    const attack = Math.min(opts.attack !== undefined ? opts.attack : 0.003, dur * 0.6);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    node.connect(g).connect(opts.dest || this._out());
    osc.start(t0);
    osc.stop(t0 + dur + 0.03);
    this._track(osc);
    return osc;
  }

  // Shared impact building blocks -------------------------------------------------
  _hitTransient(t, amp, opts = {}) {
    this._noise(t, {
      dur: opts.dur || 0.06,
      gain: (opts.gain || 0.24) * amp,
      attack: opts.attack !== undefined ? opts.attack : 0.0015,
      type: opts.type || 'bandpass',
      freq: opts.freq || 2400,
      freqEnd: opts.freqEnd,
      q: opts.q || 0.9,
      rate: opts.rate || 1.25,
      delay: opts.delay || 0,
    });
  }

  _hitThud(t, amp, opts = {}) {
    const dur = opts.dur || 0.26;
    this._tone(t, {
      type: opts.type || 'sine',
      freq: opts.freq || 95,
      freqEnd: opts.freqEnd || 42,
      dur,
      gain: (opts.gain || 0.3) * amp,
      attack: 0.004,
      glide: 0.9,
    });
    this._noise(t, {
      dur: dur * 0.9,
      gain: (opts.noiseGain !== undefined ? opts.noiseGain : 0.13) * amp,
      attack: 0.004,
      type: 'lowpass',
      freq: opts.noiseFreq || 420,
      freqEnd: 110,
      q: 0.8,
      rate: 0.7,
    });
  }

  // Per-school impact: transient (crack) + body (thud/ring) + school character.
  // Low tier keeps the transient + body + core school layer and drops the most
  // expensive decorative layers (extra crackles, shimmer noise, debris hiss).
  _impactSchool(school, power, t) {
    const amp = 0.62 + 0.42 * power;
    const low = this._low();
    switch (school) {
      case 'fire': {
        // crack + thud + roaring flame body + random crackles
        this._hitTransient(t, amp, { freq: 2100, freqEnd: 900, q: 0.7, dur: 0.075, gain: 0.24, rate: 1.3 });
        this._hitThud(t, amp, { freq: 96, freqEnd: 44, dur: 0.3, gain: 0.26 });
        if (!low) this._noise(t, { dur: 0.55, gain: 0.2 * amp, attack: 0.02, type: 'bandpass', freq: 620, freqEnd: 180, q: 0.6, rate: 0.85 });
        const crackles = low ? 1 : 4;
        for (let i = 0; i < crackles; i++) {
          this._noise(t, {
            delay: 0.05 + Math.random() * 0.34,
            dur: 0.03 + Math.random() * 0.03,
            gain: (0.045 + Math.random() * 0.04) * amp,
            attack: 0.001,
            type: 'highpass',
            freq: 2600 + Math.random() * 1800,
            q: 0.8,
            rate: 1.5,
          });
        }
        break;
      }
      case 'frost': {
        // bright tink + crystalline partials + icy shimmer
        this._hitTransient(t, amp, { freq: 4200, freqEnd: 2600, q: 5, dur: 0.07, gain: 0.2, rate: 1.5 });
        this._hitThud(t, amp, { freq: 110, freqEnd: 62, dur: 0.2, gain: 0.16, noiseGain: 0.08, noiseFreq: 700 });
        const partials = [[1480, 0.34, 0.075], [2220, 0.3, 0.055], [3140, 0.26, 0.045], [4180, 0.22, 0.03]];
        const np = low ? 2 : partials.length;
        for (let i = 0; i < np; i++) {
          const [f, dur, g] = partials[i];
          this._tone(t, { delay: Math.random() * 0.03, type: i % 2 ? 'sine' : 'triangle', freq: f, freqEnd: f * 0.97, dur, gain: g * amp, attack: 0.004 });
        }
        if (!low) this._noise(t, { dur: 0.45, gain: 0.07 * amp, attack: 0.02, type: 'highpass', freq: 5200, q: 0.7, rate: 1.6 });
        break;
      }
      case 'heal': {
        // gentle warm chime chord + soft sparkle (no harsh crack)
        this._tone(t, { type: 'sine', freq: 2400, freqEnd: 2900, dur: 0.22, gain: 0.085 * amp, attack: 0.006 });
        this._hitThud(t, amp, { freq: 140, freqEnd: 92, dur: 0.18, gain: 0.12, noiseGain: 0.05, noiseFreq: 900 });
        const notes = [[523.25, 0.75, 0.135], [659.25, 0.68, 0.1], [783.99, 0.62, 0.085], [1046.5, 0.85, 0.055]];
        const nn = low ? 2 : notes.length;
        for (let i = 0; i < nn; i++) {
          const [f, dur, g] = notes[i];
          this._tone(t, { delay: 0.02 + i * 0.045, type: i === 3 ? 'sine' : 'triangle', freq: f, dur, gain: g * amp, attack: 0.012, detune: (i - 1.5) * 4 });
        }
        if (!low) this._noise(t, { dur: 0.5, gain: 0.035 * amp, attack: 0.08, type: 'bandpass', freq: 2400, freqEnd: 4200, q: 1.0, rate: 1.3 });
        break;
      }
      case 'lightning': {
        // double zap crack + electric saw body + sub thud + after-crackle
        this._hitTransient(t, amp, { type: 'highpass', freq: 1400, q: 0.5, dur: 0.045, gain: 0.32, rate: 1.7 });
        if (!low) this._hitTransient(t, amp, { freq: 3400, freqEnd: 1200, q: 2.4, dur: 0.09, gain: 0.22, rate: 1.4, delay: 0.018 });
        this._tone(t, { type: 'sawtooth', freq: 165, freqEnd: 52, dur: 0.2, gain: 0.16 * amp, attack: 0.002, lp: 1400, lpEnd: 300, q: 1.6 });
        this._hitThud(t, amp, { freq: 78, freqEnd: 36, dur: 0.34, gain: 0.26, noiseGain: 0.16, noiseFreq: 260 });
        if (!low) {
          for (let i = 0; i < 2; i++) {
            this._noise(t, { delay: 0.09 + i * 0.07 + Math.random() * 0.03, dur: 0.04, gain: 0.07 * amp, attack: 0.001, type: 'bandpass', freq: 2600 + Math.random() * 1600, q: 3, rate: 1.6 });
          }
        }
        break;
      }
      case 'wind': {
        // airy fwip transient + soft thud + layered whoosh body
        this._noise(t, { dur: 0.26, gain: 0.24 * amp, attack: 0.015, type: 'bandpass', freq: 2200, freqEnd: 480, q: 1.1, rate: 1.2 });
        this._hitThud(t, amp, { freq: 84, freqEnd: 48, dur: 0.2, gain: 0.2, noiseGain: 0.14, noiseFreq: 620 });
        if (!low) {
          this._noise(t, { dur: 0.38, gain: 0.12 * amp, attack: 0.04, type: 'bandpass', freq: 900, freqEnd: 320, q: 2.0, rate: 1.05 });
          this._noise(t, { delay: 0.05, dur: 0.3, gain: 0.06 * amp, attack: 0.03, type: 'bandpass', freq: 420, freqEnd: 150, q: 1.4, rate: 0.85 });
        }
        break;
      }
      case 'poison': {
        // wet squelch transient + fizz + upward bubbling blips
        this._noise(t, { dur: 0.09, gain: 0.2 * amp, attack: 0.002, type: 'bandpass', freq: 520, freqEnd: 190, q: 2.6, rate: 0.9 });
        this._hitThud(t, amp, { freq: 88, freqEnd: 52, dur: 0.26, gain: 0.2, noiseGain: 0.12, noiseFreq: 380 });
        if (!low) this._noise(t, { dur: 0.5, gain: 0.09 * amp, attack: 0.03, type: 'bandpass', freq: 1400, freqEnd: 640, q: 1.4, rate: 0.95 });
        const bubbles = low ? 2 : 4;
        for (let i = 0; i < bubbles; i++) {
          const f = 160 + Math.random() * 200;
          this._tone(t, { delay: 0.03 + i * 0.07 + Math.random() * 0.04, type: 'sine', freq: f, freqEnd: f * 1.9, dur: 0.075 + Math.random() * 0.04, gain: (0.055 + Math.random() * 0.035) * amp, attack: 0.004 });
        }
        break;
      }
      case 'earth': {
        // ground crack + heavy rumble + sub drop + debris scatter + dust hiss
        this._noise(t, { dur: 0.07, gain: 0.26 * amp, attack: 0.0015, type: 'bandpass', freq: 950, freqEnd: 420, q: 0.8, rate: 1.0 });
        this._noise(t, { dur: 0.75, gain: 0.28 * amp, attack: 0.02, type: 'lowpass', freq: 180, freqEnd: 70, q: 0.9, rate: 0.55 });
        this._tone(t, { type: 'sine', freq: 62, freqEnd: 30, dur: 0.62, gain: 0.34 * amp, attack: 0.006, glide: 0.85 });
        this._tone(t, { type: 'triangle', freq: 46, freqEnd: 26, dur: 0.5, gain: 0.18 * amp, attack: 0.01 });
        if (!low) {
          for (let i = 0; i < 3; i++) {
            this._noise(t, { delay: 0.06 + i * 0.055 + Math.random() * 0.03, dur: 0.06, gain: (0.06 - i * 0.012) * amp, attack: 0.002, type: 'bandpass', freq: 620 - i * 110, q: 1.2, rate: 0.95 });
          }
          this._noise(t, { delay: 0.02, dur: 0.5, gain: 0.05 * amp, attack: 0.05, type: 'highpass', freq: 2400, q: 0.6, rate: 1.0 });
        }
        break;
      }
      case 'holy': {
        // bright ping transient + warm bell partials + airy shimmer
        this._tone(t, { type: 'triangle', freq: 1568, dur: 0.18, gain: 0.11 * amp, attack: 0.002 });
        this._hitThud(t, amp, { freq: 105, freqEnd: 70, dur: 0.22, gain: 0.14, noiseGain: 0.06, noiseFreq: 800 });
        const bell = [[659.25, 0.05, 0.9, 0.15], [987.77, 0.03, 0.75, 0.1], [1318.5, 0.08, 0.7, 0.075], [1975.5, 0.02, 0.5, 0.04]];
        const nb = low ? 2 : bell.length;
        for (let i = 0; i < nb; i++) {
          const [f, dly, dur, g] = bell[i];
          this._tone(t, { delay: dly, type: 'sine', freq: f, dur, gain: g * amp, attack: 0.005, detune: (Math.random() * 2 - 1) * 5 });
        }
        if (!low) this._noise(t, { dur: 0.55, gain: 0.05 * amp, attack: 0.03, type: 'highpass', freq: 4200, q: 0.7, rate: 1.35 });
        break;
      }
      default: {
        // arcane: dark thoom + detuned hum body + eerie shimmer
        this._noise(t, { dur: 0.11, gain: 0.2 * amp, attack: 0.003, type: 'bandpass', freq: 320, freqEnd: 140, q: 1.6, rate: 0.7 });
        this._hitThud(t, amp, { freq: 70, freqEnd: 34, dur: 0.36, gain: 0.26, noiseGain: 0.14, noiseFreq: 300 });
        this._tone(t, { type: 'sawtooth', freq: 82.4, freqEnd: 61.7, dur: 0.7, gain: 0.12 * amp, attack: 0.02, lp: 520, lpEnd: 180, q: 2.0, detune: -7 });
        this._tone(t, { type: 'triangle', freq: 123.5, freqEnd: 92.5, dur: 0.62, gain: 0.075 * amp, attack: 0.025, detune: 8 });
        if (!low) {
          this._tone(t, { delay: 0.03, type: 'sine', freq: 1318.5, freqEnd: 1244.5, dur: 0.6, gain: 0.028 * amp, attack: 0.12 });
          this._noise(t, { dur: 0.55, gain: 0.06 * amp, attack: 0.05, type: 'bandpass', freq: 1400, freqEnd: 500, q: 2.8, rate: 0.8 });
        }
        break;
      }
    }
  }

  // Per-school cast/anticipation swell (rising whoosh + tonal core).
  // Low tier keeps the primary whoosh/core voice and drops the tail layers.
  _castSchool(school, t) {
    const low = this._low();
    switch (school) {
      case 'fire':
        this._noise(t, { dur: 0.26, gain: 0.11, attack: 0.08, type: 'bandpass', freq: 260, freqEnd: 1100, q: 1.1, rate: 1.15 });
        if (!low) {
          this._noise(t + 0.02, { dur: 0.22, gain: 0.035, attack: 0.04, type: 'highpass', freq: 3000, q: 0.6 });
          this._tone(t, { type: 'sawtooth', freq: 70, freqEnd: 150, dur: 0.24, gain: 0.035, attack: 0.1, lp: 420 });
        }
        break;
      case 'frost':
        this._noise(t, { dur: 0.28, gain: 0.085, attack: 0.09, type: 'bandpass', freq: 900, freqEnd: 3400, q: 1.8, rate: 1.2 });
        this._tone(t + 0.04, { type: 'sine', freq: 1320, freqEnd: 1760, dur: 0.24, gain: 0.035, attack: 0.08 });
        if (!low) this._tone(t + 0.08, { type: 'triangle', freq: 1980, freqEnd: 2640, dur: 0.2, gain: 0.02, attack: 0.06 });
        break;
      case 'heal':
        this._tone(t, { type: 'sine', freq: 392, freqEnd: 523, dur: 0.34, gain: 0.045, attack: 0.12 });
        this._tone(t + 0.05, { type: 'sine', freq: 587, freqEnd: 784, dur: 0.3, gain: 0.032, attack: 0.1 });
        if (!low) {
          this._tone(t + 0.1, { type: 'triangle', freq: 784, freqEnd: 1046, dur: 0.26, gain: 0.02, attack: 0.08 });
          this._noise(t, { dur: 0.3, gain: 0.03, attack: 0.12, type: 'bandpass', freq: 1800, freqEnd: 3200, q: 1.2 });
        }
        break;
      case 'lightning':
        this._tone(t, { type: 'sawtooth', freq: 92, freqEnd: 180, dur: 0.22, gain: 0.03, attack: 0.06, lp: 900 });
        {
          const n = low ? 1 : 4;
          for (let i = 0; i < n; i++) {
            this._noise(t, { delay: 0.03 + i * 0.045, dur: 0.035, gain: 0.035 + i * 0.008, attack: 0.002, type: 'bandpass', freq: 2200 + i * 350, freqEnd: 4200, q: 3, rate: 1.4 });
          }
        }
        break;
      case 'wind':
        this._noise(t, { dur: 0.3, gain: 0.1, attack: 0.1, type: 'bandpass', freq: 420, freqEnd: 1900, q: 1.3, rate: 1.0 });
        if (!low) this._noise(t + 0.04, { dur: 0.24, gain: 0.05, attack: 0.07, type: 'bandpass', freq: 700, freqEnd: 2600, q: 2.2, rate: 1.35 });
        break;
      case 'poison':
        this._noise(t, { dur: 0.3, gain: 0.075, attack: 0.08, type: 'lowpass', freq: 520, freqEnd: 240, q: 2.4, rate: 0.75 });
        this._tone(t, { type: 'sine', freq: 170, freqEnd: 105, dur: 0.28, gain: 0.04, attack: 0.08 });
        if (!low) this._tone(t, { delay: 0.12, type: 'sine', freq: 240, freqEnd: 300, dur: 0.16, gain: 0.025, attack: 0.04 });
        break;
      case 'earth':
        this._noise(t, { dur: 0.36, gain: 0.12, attack: 0.14, type: 'lowpass', freq: 170, freqEnd: 90, q: 0.9, rate: 0.6 });
        this._tone(t, { type: 'sine', freq: 58, freqEnd: 36, dur: 0.36, gain: 0.075, attack: 0.12 });
        if (!low) this._noise(t, { delay: 0.08, dur: 0.2, gain: 0.025, attack: 0.05, type: 'bandpass', freq: 420, freqEnd: 260, q: 1.2, rate: 0.8 });
        break;
      case 'holy':
        this._tone(t, { type: 'triangle', freq: 523, freqEnd: 659, dur: 0.34, gain: 0.04, attack: 0.12 });
        this._tone(t + 0.03, { type: 'sine', freq: 784, freqEnd: 988, dur: 0.32, gain: 0.03, attack: 0.12, detune: 6 });
        if (!low) {
          this._tone(t + 0.06, { type: 'sine', freq: 1318, freqEnd: 1568, dur: 0.26, gain: 0.018, attack: 0.1 });
          this._noise(t, { dur: 0.32, gain: 0.04, attack: 0.14, type: 'highpass', freq: 2800, q: 0.7, rate: 1.25 });
        }
        break;
      default:
        this._tone(t, { type: 'sawtooth', freq: 55, freqEnd: 82, dur: 0.34, gain: 0.05, attack: 0.14, lp: 340, q: 2.0 });
        this._tone(t + 0.02, { type: 'triangle', freq: 164.8, freqEnd: 246.9, dur: 0.32, gain: 0.028, attack: 0.12, detune: -9 });
        if (!low) {
          this._tone(t + 0.04, { type: 'sine', freq: 329.6, freqEnd: 493.9, dur: 0.3, gain: 0.02, attack: 0.12 });
          this._noise(t, { dur: 0.32, gain: 0.05, attack: 0.12, type: 'bandpass', freq: 240, freqEnd: 720, q: 2.6, rate: 0.9 });
        }
        break;
    }
  }

  // Cast / anticipation whoosh. Accepts a skill id ('fireball') or school.
  playSpellCast(skillId) {
    const ctx = this.ctx;
    if (!ctx || !this.started) return;
    const school = toSchool(skillId);
    const now = ctx.currentTime;
    const key = SCHOOL_BY_ID[String(skillId).toLowerCase()] ? String(skillId).toLowerCase() : school;
    if (now - (this._lastCast[key] !== undefined ? this._lastCast[key] : -1) < 0.09) return;
    this._lastCast[key] = now;
    this._castSchool(school, now + 0.005);
  }

  // Layered impact: transient + body, pitch +/-5%, scaled by power (0..1).
  // Accepts a school ('fire') or skill id ('fireball'). Also driven by the
  // 'aether:skillimpact' window event via attachSkillEvents().
  playImpact(school, power) {
    const ctx = this.ctx;
    if (!ctx || !this.started) return;
    const s = toSchool(school);
    const p = Number.isFinite(power) ? Math.max(0.15, Math.min(1.2, power)) : (DEFAULT_POWER[s] || 0.6);
    const now = ctx.currentTime;
    // Direct call (skills.js legacy) + event can both fire for one hit: merge.
    if (now - (this._lastImpact[s] !== undefined ? this._lastImpact[s] : -1) < 0.06) return;
    this._lastImpact[s] = now;
    this._impactSchool(s, p, now + 0.005);
  }

  // Legacy entry point kept for skills.js (maps skill id -> school impact).
  playSpellImpact(skillId) {
    const school = toSchool(skillId);
    this.playImpact(school, DEFAULT_POWER[school]);
  }

  // Sustained charge/channel bed for a spell (0.7 s swell, school-specific).
  // Returns { stop } so a longer cast can cut it short.
  playSpellChannel(skillId) {
    const ctx = this.ctx;
    if (!ctx || !this.started) return null;
    const school = toSchool(skillId);
    const dur = 0.7;
    const t = ctx.currentTime + 0.01;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(0.0001, t);
    bus.gain.linearRampToValueAtTime(1, t + 0.16);
    bus.gain.setValueAtTime(1, t + dur * 0.62);
    bus.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    bus.connect(this._out());
    const parts = {
      fire: [
        { noise: true, type: 'bandpass', freq: 240, freqEnd: 720, q: 1.2, dur: dur - 0.02, gain: 0.09, attack: 0.2 },
        { type: 'sawtooth', freq: 58, freqEnd: 98, dur: dur - 0.02, gain: 0.045, attack: 0.22, lp: 300 },
        { noise: true, type: 'highpass', freq: 3200, q: 0.7, dur: dur - 0.04, gain: 0.03, attack: 0.25, rate: 1.3 },
      ],
      frost: [
        { type: 'sine', freq: 1320, freqEnd: 1980, dur: dur - 0.02, gain: 0.04, attack: 0.22 },
        { type: 'triangle', freq: 1980, freqEnd: 2640, dur: dur - 0.02, gain: 0.022, attack: 0.25, detune: 5 },
        { noise: true, type: 'bandpass', freq: 1200, freqEnd: 3600, q: 2.0, dur: dur - 0.02, gain: 0.06, attack: 0.25, rate: 1.25 },
      ],
      heal: [
        { type: 'sine', freq: 392, freqEnd: 523, dur: dur - 0.02, gain: 0.05, attack: 0.2 },
        { type: 'sine', freq: 587, freqEnd: 659, dur: dur - 0.02, gain: 0.035, attack: 0.2, detune: 4 },
        { type: 'triangle', freq: 784, freqEnd: 1046, dur: dur - 0.02, gain: 0.022, attack: 0.22 },
        { noise: true, type: 'bandpass', freq: 1600, freqEnd: 3000, q: 1.2, dur: dur - 0.04, gain: 0.03, attack: 0.22 },
      ],
      lightning: [
        { type: 'sawtooth', freq: 80, freqEnd: 140, dur: dur - 0.02, gain: 0.04, attack: 0.2, lp: 1000 },
        { noise: true, type: 'bandpass', freq: 2400, freqEnd: 3800, q: 4.0, dur: dur - 0.02, gain: 0.05, attack: 0.1, rate: 1.5 },
        { type: 'sawtooth', freq: 160, freqEnd: 240, dur: dur - 0.02, gain: 0.02, attack: 0.18, detune: 12, lp: 1600 },
      ],
      wind: [
        { noise: true, type: 'bandpass', freq: 380, freqEnd: 1400, q: 1.4, dur: dur - 0.02, gain: 0.1, attack: 0.24 },
        { noise: true, type: 'bandpass', freq: 900, freqEnd: 2400, q: 2.4, dur: dur - 0.04, gain: 0.05, attack: 0.2, rate: 1.3 },
        { type: 'sine', freq: 220, freqEnd: 330, dur: dur - 0.02, gain: 0.02, attack: 0.22 },
      ],
      poison: [
        { noise: true, type: 'lowpass', freq: 300, freqEnd: 180, q: 3.0, dur: dur - 0.02, gain: 0.075, attack: 0.2, rate: 0.8 },
        { type: 'sine', freq: 150, freqEnd: 110, dur: dur - 0.02, gain: 0.045, attack: 0.2 },
        { type: 'sine', freq: 260, freqEnd: 320, dur: dur - 0.04, gain: 0.025, attack: 0.2, delay: 0.1 },
      ],
      earth: [
        { noise: true, type: 'lowpass', freq: 150, freqEnd: 80, q: 0.9, dur: dur - 0.02, gain: 0.12, attack: 0.25, rate: 0.55 },
        { type: 'sine', freq: 52, freqEnd: 34, dur: dur - 0.02, gain: 0.085, attack: 0.2 },
        { noise: true, type: 'bandpass', freq: 400, freqEnd: 220, q: 1.1, dur: dur - 0.04, gain: 0.03, attack: 0.15, rate: 0.9 },
      ],
      holy: [
        { type: 'triangle', freq: 523, freqEnd: 659, dur: dur - 0.02, gain: 0.045, attack: 0.2 },
        { type: 'sine', freq: 784, freqEnd: 988, dur: dur - 0.02, gain: 0.035, attack: 0.2, detune: 6 },
        { type: 'sine', freq: 1318, freqEnd: 1568, dur: dur - 0.02, gain: 0.02, attack: 0.22 },
        { noise: true, type: 'highpass', freq: 2600, q: 0.7, dur: dur - 0.04, gain: 0.04, attack: 0.22, rate: 1.25 },
      ],
      arcane: [
        { type: 'sawtooth', freq: 55, freqEnd: 82, dur: dur - 0.02, gain: 0.05, attack: 0.22, lp: 320, q: 2.0 },
        { type: 'triangle', freq: 164.8, freqEnd: 246.9, dur: dur - 0.02, gain: 0.03, attack: 0.2, detune: -8 },
        { type: 'sine', freq: 659.3, freqEnd: 880, dur: dur - 0.02, gain: 0.022, attack: 0.22 },
        { noise: true, type: 'bandpass', freq: 220, freqEnd: 640, q: 2.4, dur: dur - 0.04, gain: 0.05, attack: 0.22, rate: 0.9 },
      ],
    }[school] || [];
    const sources = [];
    // Low tier keeps the first two (core) channel layers and drops embellishments.
    const partCount = this._low() ? Math.min(2, parts.length) : parts.length;
    for (let i = 0; i < partCount; i++) {
      const part = parts[i];
      const opts = Object.assign({}, part, { dest: bus });
      const src = part.noise ? this._noise(t, opts) : this._tone(t, opts);
      if (src) sources.push(src);
    }
    const handle = { stop: null };
    let stopped = false;
    handle.stop = () => {
      if (stopped) return;
      stopped = true;
      const s = ctx.currentTime;
      try {
        bus.gain.cancelScheduledValues(s);
        bus.gain.setTargetAtTime(0.0001, s, 0.03);
      } catch (e) { /* context closed */ }
      for (let i = 0; i < sources.length; i++) {
        try { sources[i].stop(s + 0.14); } catch (e) { /* already stopped */ }
      }
    };
    setTimeout(() => { try { bus.disconnect(); } catch (e) { /* context closed */ } }, (dur + 0.25) * 1000);
    return handle;
  }

  // -------------------------------------------------------------------------
  // one-shot effects
  // -------------------------------------------------------------------------
  playStep(surface = 'grass', intensity = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const stone = surface === 'stone';
    const vol = (stone ? 0.42 : 0.36) * intensity;

    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.85 + Math.random() * 0.35;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = stone ? 1.5 : 0.8;
    bp.frequency.value = stone ? 760 + Math.random() * 420 : 230 + Math.random() * 130;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.007);
    g.gain.exponentialRampToValueAtTime(0.0001, t + (stone ? 0.11 : 0.15));
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random() * 2.2, 0.25);

    // soft boot thump
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(stone ? 105 : 82, t);
    osc.frequency.exponentialRampToValueAtTime(46, t + 0.09);
    const og = ctx.createGain();
    og.gain.setValueAtTime(vol * 0.9, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.14);
  }

  playJump() {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.1;
    bp.frequency.setValueAtTime(320, t);
    bp.frequency.exponentialRampToValueAtTime(1100, t + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.22, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
    src.connect(bp).connect(g).connect(this.master);
    src.start(t, Math.random() * 2, 0.35);
  }

  playLand(surface = 'grass', intensity = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const stone = surface === 'stone';
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = stone ? 620 : 360;
    const g = ctx.createGain();
    const vol = 0.42 * intensity;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    src.connect(lp).connect(g).connect(this.master);
    src.start(t, Math.random() * 2, 0.3);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(78, t);
    osc.frequency.exponentialRampToValueAtTime(38, t + 0.16);
    const og = ctx.createGain();
    og.gain.setValueAtTime(vol * 1.1, t);
    og.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(og).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.2);
  }

  playThunder(delay = 0, volume = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime + Math.max(0, delay);
    const vol = Math.max(0.05, Math.min(1, volume));

    // sharp crack
    const crack = ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    crack.playbackRate.value = 0.7 + Math.random() * 0.3;
    const chp = ctx.createBiquadFilter();
    chp.type = 'highpass';
    chp.frequency.value = 240;
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.0001, t);
    cg.gain.linearRampToValueAtTime(vol * 0.55, t + 0.012);
    cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    crack.connect(chp).connect(cg).connect(this.master);
    crack.start(t, Math.random() * 2, 0.45);

    // rolling rumble
    const rumble = ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    rumble.loop = true;
    rumble.playbackRate.value = 0.45 + Math.random() * 0.2;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700 + vol * 600, t);
    lp.frequency.exponentialRampToValueAtTime(60, t + 2.6);
    lp.Q.value = 0.8;
    const rg = ctx.createGain();
    rg.gain.setValueAtTime(0.0001, t);
    rg.gain.linearRampToValueAtTime(vol * 0.85, t + 0.07);
    rg.gain.exponentialRampToValueAtTime(0.0001, t + 3.4);
    rumble.connect(lp).connect(rg).connect(this.master);
    rumble.start(t, Math.random() * 1.5);
    rumble.stop(t + 3.6);

    // deep sub-bass oscillation
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(48, t);
    sub.frequency.exponentialRampToValueAtTime(32, t + 2.2);
    const sg = ctx.createGain();
    sg.gain.setValueAtTime(0.0001, t);
    sg.gain.linearRampToValueAtTime(vol * 0.4, t + 0.1);
    sg.gain.exponentialRampToValueAtTime(0.0001, t + 2.4);
    sub.connect(sg).connect(this.master);
    sub.start(t);
    sub.stop(t + 2.5);
  }
}
