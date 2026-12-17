import * as THREE from 'three';

const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _desired = new THREE.Vector3();
const _target = new THREE.Vector3();
const _offset = new THREE.Vector3();

function damp(current, target, lambda, dt) {
  return THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));
}

function dampAngle(current, target, lambda, dt) {
  let diff = ((target - current + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * (1 - Math.exp(-lambda * dt));
}

/**
 * Player class — third-person controllable character.
 * Manages movement, jumping, sprinting, and keyboard input.
 */
export class Player {
  constructor(scene, characterScene, opts = {}) {
    this.scene = scene;
    this.characterScene = characterScene;
    this.audio = opts.audio;
    this.colliders = opts.colliders;
    this.getHeight = opts.getHeight;
    this.glowTexture = opts.glowTexture;
    this.onStep = opts.onStep;

    // Control state
    this.keys = new Set();
    this.enabled = false;
    this.jumpQueued = false;
    this.onGround = true;
    this.verticalVel = 0;
    this.velocity = new THREE.Vector3();
    this.animPhase = 0;
    this.stepDist = 0;
    this.speed = 0;
    this.sprinting = false;
    this.heading = Math.PI;

    // World-space position (consumed by camera, weather, sun and spell casts)
    this.position = new THREE.Vector3();
    const initialGround = typeof this.getHeight === 'function' ? (this.getHeight(0, 0) || 0) : 0;
    this.position.set(0, initialGround + 0.5, 0);

    // Attach the loaded GLB scene to the world. The previous implementation
    // stored the model but never added it to the Three.js scene graph.
    this.root = characterScene || new THREE.Group();
    this.root.name = this.root.name || 'PlayerCharacter';
    this.root.position.copy(this.position);
    this.root.rotation.y = this.heading;
    this.root.traverse((object) => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
    });
    this.scene.add(this.root);

    // Event listeners
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code) && this.enabled) {
        e.preventDefault();
      }
      this.keys.add(e.code);
      if (e.code === 'Space' && !e.repeat) this.jumpQueued = true;
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  resetTo(x, z, heading = Math.PI) {
    this.position.set(x, this.getHeight(x, z) || 0, z);
    this.heading = heading;
    if (this.root) this.root.rotation.y = this.heading;
    this.jumpQueued = false;
    this.verticalVel = 0;
    this.speed = 0;
    this.sprinting = false;
  }

  /**
   * Get height at world coordinates (delegated to terrain).
   * @param {number} x - world x
   * @param {number} z - world z
   * @returns {number} terrain height y
   */
  getHeight(x, z) {
    if (this.getHeight && typeof this.getHeight === 'function') {
      return this.getHeight(x, z);
    }
    return 0;
  }

  update(dt, time, camCtrlYaw) {
    if (!this.enabled) return;

    const Moving = this.keys.has('ArrowUp') || this.keys.has('ArrowDown') || this.keys.has('KeyW') || this.keys.has('KeyS');
    const MovingL = this.keys.has('ArrowLeft') || this.keys.has('KeyA');
    const MovingR = this.keys.has('ArrowRight') || this.keys.has('KeyD');
    const moving = Moving || MovingL || MovingR;

    if (moving) {
      const dir = new THREE.Vector3();
      if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) dir.z -= 1;
      if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) dir.z += 1;
      if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) dir.x -= 1;
      if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) dir.x += 1;
      dir.normalize();

      const angle = this.heading;
      const dx = Math.sin(angle) * dir.z + Math.cos(angle) * dir.x;
      const dz = Math.cos(angle) * dir.z - Math.sin(angle) * dir.x;
      dir.set(dx, 0, dz);

      // Time-independent acceleration (3 units/second^2)
      const accel = 3.0;
      this.velocity.x += dir.x * accel * dt;
      this.velocity.z += dir.z * accel * dt;
    }

    // Apply friction / damping (time-independent)
    const FRICTION = 0.9; // per second
    this.velocity.x *= Math.pow(FRICTION, dt * 60);
    this.velocity.z *= Math.pow(FRICTION, dt * 60);

    // Horizontal movement follows the terrain; vertical movement is simulated separately.
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;
    const groundY = this.getHeight(this.position.x, this.position.z) || 0;
    const floorY = groundY + 0.5;

    // Consume a queued jump only while grounded.
    if (this.jumpQueued && this.onGround) {
      this.velocity.y = 7.2;
      this.onGround = false;
    }
    this.jumpQueued = false;

    if (!this.onGround) {
      this.velocity.y -= 18 * dt;
      this.position.y += this.velocity.y * dt;
    } else {
      this.position.y = floorY;
    }

    // Stable landing against the sampled terrain height.
    if (this.position.y <= floorY) {
      this.position.y = floorY;
      this.velocity.y = 0;
      this.onGround = true;
    }

    // Sprint if Shift held and ON GROUND (more predictable)
    this.sprinting = this.enabled && moving && this.onGround && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
    this.speed = Math.hypot(this.velocity.x, this.velocity.z);

    // Notify onStep callback (footsteps, dust)
    if (this.onStep && this.onStep instanceof Function) {
      const surfaceY = this.getHeight(this.position.x, this.position.z) || 0;
      this.onStep(this.position, surfaceY, this.sprinting);
    }

    // Sync root position if set
    if (this.root) {
      this.root.position.copy(this.position);
    }
  }
}

/**
 * ThirdPersonCamera — follow camera behind the player.
 */
export class ThirdPersonCamera {
  constructor(camera, domElement) {
    this.camera = camera;
    this.dom = domElement;
    this.yaw = 0;
    this.pitch = 0.19;
    this.distance = 11.5;
    this.targetDistance = 11.5;
    this.minDist = 4.5;
    this.maxDist = 22;
    this.lookTarget = new THREE.Vector3();
    this.camPos = new THREE.Vector3();
    this.initialized = false;
    this.dragging = false;
    this.lastX = 0;
    this.lastY = 0;
    this._id = null;

    domElement.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.dragging = true;
      this._id = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      try {
        domElement.setPointerCapture(e.pointerId);
      } catch (_) { /* ignore */ }
      domElement.style.cursor = 'grabbing';
    });
    domElement.addEventListener('pointermove', (e) => {
      if (!this.dragging || e.pointerId !== this._id) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.yaw -= dx * 0.005;
      this.pitch -= dy * 0.005;
      this.pitch = Math.max(0.1, Math.min(Math.PI - 0.1, this.pitch));
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });
    domElement.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return;
      this.dragging = false;
    });
  }

  snap(player) {
    if (!player || !player.position) return;
    this.camera.position.set(
      player.position.x,
      player.position.y + 3,
      player.position.z
    );
    this.camera.lookAt(player.position.x, player.position.y, player.position.z);
    this.initialized = true;
  }

  update(dt, player) {
    if (!player || !player.position) return;

    // Follow the player at a distance
    const targetPos = player.position.clone();
    targetPos.y += 3; // height offset

    // Smooth interpolation
    this.distance = THREE.MathUtils.lerp(this.distance, this.targetDistance, 0.05);
    const yaw = this.yaw || 0;
    const pitch = THREE.MathUtils.lerp(this.pitch, this.pitch, 0.1);

    // Calculate camera position behind player
    const x = targetPos.x - Math.sin(yaw) * Math.cos(pitch) * this.distance;
    const y = targetPos.y + Math.sin(pitch) * this.distance;
    const z = targetPos.z - Math.cos(yaw) * Math.cos(pitch) * this.distance;

    this.camera.position.set(x, y, z);
    this.camera.lookAt(targetPos.x, targetPos.y, targetPos.z);

    // Clamp distance
    this.distance = THREE.MathUtils.clamp(this.distance, this.minDist, this.maxDist);
  }
}

/**
 * Personality state machine for the character.
 * Tracks mood, activity, and reactive behaviors.
 * Not exposed in UI - internal behavior only.
 */
export class CharacterPersonality {
  constructor(opts = {}) {
    this.character = opts.character;
    this.mood = 'neutral'; // 'happy', 'neutral', 'playful', 'alert', 'sleepy'
    this.activity = 'idle'; // 'idle', 'running', 'jumping', 'landing', 'emote'
    this.emoteTimer = 0;
    this.emoteState = null; // 'none', 'dance', 'play', 'sleep', 'celebrate'
    this.tailWagAngle = 0;
    this.tailWagDirection = 1;
    this.groundContactCount = 0;
    this.airborneTime = 0;
    this.lastGroundTime = 0;
    this.personalityTimer = 0;
    this.idlePhase = Math.random() * Math.PI * 2;

    // Initialize tail reference
    if (this.character && this.character.parts && this.character.parts.tail) {
      this.tail = this.character.parts.tail;
      this.tailBase = this.tail.position.clone();
    }

    // Personality timers for idle behaviors
    this.personalityTimer = performance.now();
  }

  /**
   * Update personality state each frame
   * @param {number} dt - delta time in seconds
   * @param {number} time - total game time
   */
  update(dt, time) {
    // Update timers
    this.personalityTimer -= dt;
    this.emoteTimer -= dt;

    // Update mood based on activity
    this._updateMood(dt, time);

    // Update tail wagging
    this._updateTailWag(dt);

    // Update idle animations
    this._updateIdleAnimations(dt, time);

    // Periodic personality shifts
    if (this.personalityTimer <= 0) {
      this.personalityTimer = 3 + Math.random() * 4; // 3-7 seconds
      this._shiftMood();
    }
  }

  _updateMood(dt, time) {
    // Mood shifts based on activity
    const speed = this.character.speed;
    const isGrounded = this.character.onGround;

    // Running -> happy/playful
    if (speed > 2 && isGrounded && this.activity === 'running') {
      if (this.mood !== 'happy' && Math.random() < 0.02) {
        this.mood = 'happy';
      }
    }

    // Jumping -> excited
    if (!isGrounded && this.activity === 'jumping') {
      if (this.mood !== 'playful') this.mood = 'playful';
    }

    // Landing
    if (isGrounded && this.activity === 'landing') {
      // Landing can be soft or hard
      if (this.character.verticalVel < -3) {
        this.mood = 'startled';
      } else {
        this.mood = 'satisfied';
      }
    }

    // Default drift to neutral when inactive
    if (speed < 0.1 && isGrounded && this.activity === 'idle') {
      if (this.mood !== 'neutral' && Math.random() < 0.01) {
        this.mood = 'neutral';
      }
    }
  }

  _updateTailWag(dt) {
    if (!this.tail) return;

    const speed = this.character.speed;
    const isGrounded = this.character.onGround;

    // Tail wag based on speed
    if (speed > 0.5 && isGrounded) {
      // Faster movement = more enthusiastic wag
      const targetAngle = THREE.MathUtils.lerp(0.1, 0.4, Math.min(1, speed / 6));
      this.tailWagAngle = THREE.MathUtils.lerp(this.tailWagAngle, targetAngle * this.tailWagDirection, dt * 5);
      this.tail.rotation.x = -this.tailWagAngle;
    } else {
      // When stopping, tail settles slowly
      this.tailWagAngle = THREE.MathUtils.lerp(this.tailWagAngle, 0, dt * 3);
      this.tail.rotation.x = -this.tailWagAngle;
    }

    // Add subtle tail twitch when turning
    if (this.character.keys && (this.character.keys.has('KeyD') || this.character.keys.has('ArrowRight'))) {
      this.tail.rotation.z = THREE.MathUtils.lerp(0, -0.05, dt * 3);
    } else if (this.character.keys && (this.character.keys.has('KeyA') || this.character.keys.has('ArrowLeft'))) {
      this.tail.rotation.z = THREE.MathUtils.lerp(0, 0.05, dt * 3);
    } else {
      // Gentle sway when standing still
      this.idlePhase += dt * 0.3;
      this.tail.rotation.z = Math.sin(this.idlePhase) * 0.02;
    }
  }

  _updateIdleAnimations(dt, time) {
    if (!this.character) return;

    const P = this.character.parts || {};
    const isGrounded = this.character.onGround;
    const speed = this.character.speed;

    // Head/ear subtle movements based on mood
    if (P.head) {
      // Base head turning
      P.head.rotation.y = Math.sin(time * 0.3) * 0.05;

      // Mood-based expressions
      if (this.mood === 'happy') {
        // Ears perky, slight smile
        if (P.earL) P.earL.rotation.z = Math.sin(time * 1.5) * 0.1;
        if (P.earR) P.earR.rotation.z = Math.sin(time * 1.5 + Math.PI) * 0.1;
      } else if (this.mood === 'alert') {
        // Ears forward, focused
        if (P.earL) P.earL.rotation.z = 0.15;
        if (P.earR) P.earR.rotation.z = 0.15;
      } else {
        // Neutral ear position
        if (P.earL) P.earL.rotation.z = Math.sin(time * 2) * 0.05;
        if (P.earR) P.earR.rotation.z = Math.sin(time * 2 + Math.PI) * 0.05;
      }
    }

    // Personality-driven idle animations
    if (isGrounded && speed < 0.1) {
      // Only when standing still
      this.emoteTimer -= dt;

      // Random emote every 8-12 seconds
      if (this.emoteTimer <= 0 && this.emoteState === null) {
        const emotes = ['dance', 'play', 'sleep', 'celebrate'];
        this.emoteState = emotes[Math.floor(Math.random() * emotes.length)];
        this.emoteTimer = 3 + Math.random() * 5; // duration in seconds
      }

      // Execute emote animation
      if (this.emoteState) {
        this._playEmote(this.emoteState, dt, time);
      }
    }
  }

  _playEmote(emoteName, dt, time) {
    const P = this.character.parts;
    const isGrounded = this.character.onGround;

    switch (emoteName) {
      case 'dance': {
        // Full body dance animation
        if (P.torso) {
          P.torso.rotation.x = Math.sin(time * 2) * 0.3;
          P.torso.rotation.z = Math.sin(time * 1.5) * 0.2;
        }
        if (P.armL) {
          P.armL.rotation.x = Math.sin(time * 2 + Math.PI/2) * 0.5;
          P.armL.rotation.z = Math.cos(time * 1.5) * 0.3;
        }
        if (P.armR) {
          P.armR.rotation.x = Math.sin(time * 2 - Math.PI/2) * 0.5;
          P.armR.rotation.z = Math.cos(time * 1.5) * -0.3;
        }
        if (P.legL) {
          P.legL.rotation.x = Math.sin(time * 2.5) * 0.4 - 0.5;
        }
        if (P.legR) {
          P.legR.rotation.x = Math.sin(time * 2.5 + Math.PI) * 0.4 - 0.5;
        }
        // Check if emote should end
        if (time % 3 > 2.5) this.emoteState = null;
        break;
      }

      case 'play': {
        // Playful bouncing
        if (P.torso) {
          P.torso.rotation.x = Math.sin(time * 3) * 0.15;
        }
        if (P.legL) {
          P.legL.rotation.x = Math.sin(time * 4) * 0.3 - 0.4;
        }
        if (P.legR) {
          P.legR.rotation.x = Math.sin(time * 3 + Math.PI) * 0.3 - 0.4;
        }
        if (time % 4 > 3.5) this.emoteState = null;
        break;
      }

      case 'sleep': {
        // Yawning and settling
        if (P.head) {
          P.head.rotation.x = Math.sin(time * 1) * 0.1;
        }
        // Slow tail drop when sleepy
        if (this.tail) {
          this.tailWagDirection = -1;
          this.tail.rotation.x = Math.max(0, this.tail.rotation.x - 0.02);
        }
        if (time % 5 > 4.5) this.emoteState = null;
        break;
      }

      case 'celebrate': {
        // Triumphant pose
        if (P.torso) {
          P.torso.rotation.z = Math.sin(time * 1.5) * 0.4;
        }
        if (P.armL) P.armL.rotation.x = 0.5;
        if (P.armR) P.armR.rotation.x = 0.5;
        if (this.tail) this.tail.rotation.x = 0.3;
        if (time % 4 > 3.5) this.emoteState = null;
        break;
      }
    }
  }

  _shiftMood() {
    // Periodic mood shifts for personality
    const moods = ['neutral', 'happy', 'playful', 'alert', 'sleepy'];
    const currentIndex = moods.indexOf(this.mood);
    const nextIndex = (currentIndex + 1) % moods.length;
    this.mood = moods[nextIndex];
  }

  getMood() {
    return this.mood;
  }
}

/**
 * Enhanced Player class with personality, expressions, and emotes.
 * Extends the basic Player class with Zooba-style Nix characteristics.
 */
export class EnhancedPlayer {
  constructor(scene, characterScene, opts = {}) {
    this.character = new Player(scene, characterScene, opts);
    this.personality = new CharacterPersonality({ character: this.character });

    // Reference to tail for direct access
    this.tail = this.character.parts?.tail;

    // Initialize personality with existing tail
    if (this.tail) {
      this.tail.userData = this.tail.userData || {};
      this.tail.userData.basePos = this.tail.position.clone();
    }
  }

  /**
   * Update the enhanced player each frame
   * @param {number} dt - delta time in seconds
   * @param {number} time - total game time in milliseconds
   */
  update(dt, time) {
    // Update base character movement
    this.character.update(dt, time, this.character.root?.rotation?.y ?? this.character.heading ?? 0);

    // Update personality behaviors (expressions, tail, emotes)
    this.personality.update(dt, time);

    // Sync tail position with personality
    this._syncTail();

    // Sync head expressions
    this._syncExpressions(time);
  }

  _syncTail() {
    if (!this.tail) return;

    const speed = this.character.speed;
    const isGrounded = this.character.onGround;

    // Tail wag based on speed (from personality system)
    if (speed > 0.5 && isGrounded) {
      const targetAngle = THREE.MathUtils.lerp(0.1, 0.4, Math.min(1, speed / 6));
      this.tailWagAngle = THREE.MathUtils.lerp(this.tailWagAngle || 0, targetAngle, 0.1);
      this.tail.rotation.x = -this.tailWagAngle;
    } else {
      // Tail settles when standing still or in air
      if (!isGrounded) {
        // Tail floats in air - gentle sway
        this.tail.rotation.x = Math.sin(performance.now() * 0.001) * 0.1;
      } else {
        this.tailWagAngle = THREE.MathUtils.lerp(this.tailWagAngle || 0, 0, 0.05);
        this.tail.rotation.x = -this.tailWagAngle;
      }
    }

    // Subtle tail twist based on movement direction
    if (this.character.keys) {
      if (this.character.keys.has('KeyD') || this.character.keys.has('ArrowRight')) {
        this.tail.rotation.z = THREE.MathUtils.lerp(this.tail.rotation.z || 0, -0.08, 0.1);
      } else if (this.character.keys.has('KeyA') || this.character.keys.has('ArrowLeft')) {
        this.tail.rotation.z = THREE.MathUtils.lerp(this.tail.rotation.z || 0, 0.08, 0.1);
      }
    }
  }

  _syncExpressions(time = 0) {
    if (!this.character || !this.character.parts?.head) return;

    const P = this.character.parts;
    const mood = this.personality.getMood();
    const speed = this.character.speed;
    const isGrounded = this.character.onGround;

    // Head rotation based on camera/yaw
    P.head.rotation.y = Math.sin(time * 0.3) * 0.05;

    // Mood-based eye/ear expressions
    if (mood === 'happy') {
      // Perky ears, "smiling" mouth
      if (P.earL) P.earL.rotation.z = Math.sin(time * 1.8) * 0.12;
      if (P.earR) P.earR.rotation.z = Math.sin(time * 1.8 + Math.PI) * 0.12;
      if (P.mouth) P.mouth.rotation.y = Math.sin(time * 2) * 0.08;
    } else if (mood === 'alert') {
      // Forward ears, focused eyes
      if (P.earL) P.earL.rotation.z = 0.2;
      if (P.earR) P.earR.rotation.z = 0.2;
      if (P.eyeL) P.eyeL.rotation.y = 0.1;
      if (P.eyeR) P.eyeR.rotation.y = -0.1;
    } else if (mood === 'sleepy') {
      // Half-closed eyes, droopy ears
      if (P.earL) P.earL.rotation.z = -0.1;
      if (P.earR) P.earR.rotation.z = -0.1;
      if (P.eyeL) P.eyeL.rotation.x = -0.15;
      if (P.eyeR) P.eyeR.rotation.x = -0.15;
    } else {
      // Neutral - subtle random movements
      if (P.earL) P.earL.rotation.z = Math.sin(time * 1.2) * 0.05;
      if (P.earR) P.earR.rotation.z = Math.sin(time * 1.2 + Math.PI) * 0.05;
    }

    // Speed-based head bob
    if (speed > 0.1 && isGrounded) {
      P.head.rotation.x = Math.sin(time * 1.2) * 0.03 * (speed / 2);
    }
  }

  /** Reset player to a position */
  resetTo(x, z, heading = Math.PI) {
    this.character.resetTo(x, z, heading);
    this.personality = new CharacterPersonality({ character: this.character });
    if (this.tail) {
      this.tail.rotation.x = 0;
      this.tail.rotation.z = 0;
    }
  }
}

/**
 * Assassin — agile shadow-inspired melee character.
 * Extends Player with stealth, critical hits, mobility dash, dodge, and burst damage.
 * HP: 80-110 (glass cannon), MP: 70-100 (ability fuel).
 * Designed for Zooba-style cartoon aesthetics with Monster Legends influence.
 */
