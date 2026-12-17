/**
 * Stone Guardian AI Behavior
 * 
 * A modular AI that can be attached to any stone model in the village.
 * References Minecraft Iron Golem (melee defense, village protection) and Ghast (ranged attacks, hovering) patterns.
 * 
 * Features:
 * - 3 attack patterns with cooldowns
 * - Village protection (detect enemies within radius, attack nearest)
 * - Patrol behavior around village center
 * - Health and death effects (particles, sound)
 * - Integration with existing combat/VFX/audio systems
 */

import * as THREE from 'three';
import { GameAudio } from './audio.js';
import { createVFX } from './vfx.js';

/**
 * Stone Guardian Class
 * @param {Object} opts - Options object
 * @param {THREE.Scene} opts.scene - Three.js scene
 * @param {Function} opts.getHeight - Function to get terrain height at (x, z)
 * @param {THREE.Vector3} opts.villageCenter - Village center position
 * @param {number} opts.patrolRadius - How far the guardian patrols from center
 * @param {number} opts.detectionRadius - How far the guardian detects enemies
 * @param {number} opts.attackRadius - How close the guardian needs to be to attack
 */
export class StoneGuardian {
  constructor(opts = {}) {
    this.scene = opts.scene;
    this.getHeight = opts.getHeight;
    this.villageCenter = opts.villageCenter || new THREE.Vector3(0, 0, 0);
    this.patrolRadius = opts.patrolRadius !== undefined ? opts.patrolRadius : 20;
    this.detectionRadius = opts.detectionRadius !== undefined ? opts.detectionRadius : 30;
    this.attackRadius = opts.attackRadius !== undefined ? opts.attackRadius : 4;
    this.health = opts.maxHealth !== undefined ? opts.maxHealth : 100;
    this.maxHealth = this.health;
    this.speed = opts.speed !== undefined ? opts.speed : 2.0;
    this.alive = true;

    // Use shared audio instance if provided, otherwise create our own
    this.audio = opts.audio || new GameAudio();

    // Attack pattern state
    this.attackCooldowns = {
      // Pattern 1: Stomp - ground slam AoE (Iron Golem style)
      stomp: { cooldown: 5, lastUsed: 0 },
      // Pattern 2: Projectile - throw stone projectile (Ghast style)
      projectile: { cooldown: 3, lastUsed: 0 },
      // Pattern 3: Shockwave - radial shockwave (Earth Golem style)
      shockwave: { cooldown: 8, lastUsed: 0 },
    };

    // AI state
    this.state = 'patrol'; // 'patrol', 'attack', 'return'
    this.patrolAngle = Math.random() * Math.PI * 2;
    this.targetPlayer = null;
    this.lastSearchTime = 0;

    // VFX system
    this.vfx = createVFX({ scene: this.scene, getHeight: this.getHeight });

    // Death effects tracking
    this.isDying = false;

    // Register custom events for integration
    this._initEventListeners();

    // Create the guardian's visual (stone model)
    this._createGuardianModel();
  }

  /**
   * Create the guardian's visual model (stone golem shape)
   */
  _createGuardianModel() {
    // Create a simple stone golem mesh
    const stoneGeo = new THREE.SphereGeometry(2, 32, 32);
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0x999999,
      metalness: 0.3,
      roughness: 0.7,
    });
    this.model = new THREE.Mesh(stoneGeo, stoneMat);
    this.model.castShadow = true;
    this.model.receiveShadow = true;
    this.model.position.copy(this.villageCenter);
    this.scene.add(this.model);

    // Create the "arm" for attack animations (Iron Golem style)
    const armGeo = new THREE.CylinderGeometry(0.3, 0.8, 3, 8);
    const armMat = new THREE.MeshStandardMaterial({
      color: 0x888888,
      metalness: 0.4,
      roughness: 0.6,
    });
    this.leftArm = new THREE.Mesh(armGeo, armMat);
    this.leftArm.position.set(-1, 1, 0);
    this.leftArm.rotation.z = Math.PI / 4;
    this.model.add(this.leftArm);

    const rightArmGeo = new THREE.CylinderGeometry(0.3, 0.8, 3, 8);
    const rightArmMat = new THREE.MeshStandardMaterial({
      color: 0x888888,
      metalness: 0.4,
      roughness: 0.6,
    });
    this.rightArm = new THREE.Mesh(rightArmGeo, rightArmMat);
    this.rightArm.position.set(1, 1, 0);
    this.rightArm.rotation.z = -Math.PI / 4;
    this.model.add(this.rightArm);

    // Create the head
    const headGeo = new THREE.SphereGeometry(1, 24, 24);
    const headMat = new THREE.MeshStandardMaterial({
      color: 0x555555,
      metalness: 0.5,
      roughness: 0.8,
    });
    this.head = new THREE.Mesh(headGeo, headMat);
    this.head.position.set(0, 2.5, 0);
    this.model.add(this.head);

    // Create eyes that glow when attacking
    const eyeGeo = new THREE.SphereGeometry(0.2, 12, 12);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    this.leftEye = new THREE.Mesh(eyeGeo, eyeMat);
    this.leftEye.position.set(-0.5, 2.6, 0.5);
    this.head.add(this.leftEye);
    this.rightEye = new THREE.Mesh(eyeGeo, eyeMat);
    this.rightEye.position.set(0.5, 2.6, 0.5);
    this.head.add(this.rightEye);

    // Add a small particle effect around the guardian when active
    const glowGeo = new THREE.SphereGeometry(2.1, 32, 32);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0x555555,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    this.glowMesh = new THREE.Mesh(glowGeo, glowMat);
    this.glowMesh.position.copy(this.model.position);
    this.glowMesh.rotation.x = -Math.PI / 2;
    this.scene.add(this.glowMesh);
  }

  /**
   * Initialize event listeners for skill integration
   */
  _initEventListeners() {
    // Listen for village enemy detection events
    window.addEventListener('aether:guardianupdate', (e) => {
      const data = e.detail || {};
      if (data.guardianId) {
        // Integration point for external systems
      }
    });
  }

  /**
   * Update the guardian each frame
   * @param {number} dt - Delta time in seconds
   * @param {number} time - Total game time
   */
  update(dt, time) {
    if (this.isDying) {
      this._updateDeath(dt, time);
      return;
    }

    // Search for players periodically
    if (time - this.lastSearchTime > 1.0) {
      this._findNearestPlayer();
      this.lastSearchTime = time;
    }

    // Update state machine
    switch (this.state) {
      case 'patrol':
        this._updatePatrol(dt, time);
        break;
      case 'attack':
        this._updateAttack(dt, time);
        break;
      case 'return':
        this._updateReturn(dt, time);
        break;
    }

    // Update model animation
    this._updateAnimation(dt);

    // Update VFX
    if (this.vfx) {
      this.vfx.update(dt);
    }
  }

  /**
   * Find the nearest player within detection radius
   */
  _findNearestPlayer() {
    // In a full implementation, we'd query the player from the scene
    // For now, we'll check if there's a global player reference
    // This integrates with the existing player system
    const players = (window.__aether && window.__aether.player) ? [window.__aether.player] : [];

    let nearest = null;
    let nearestDist = this.detectionRadius;

    for (const player of players) {
      if (!player || !player.position) continue;
      const dist = this._distanceTo(player.position);
      if (dist < nearestDist) {
        nearestDist = dist;
        nearest = player;
      }
    }

    this.targetPlayer = nearest;
  }

  /**
   * Calculate distance between guardian and target
   * @param {THREE.Vector3} pos - Position to measure to
   * @returns {number} Distance
   */
  _distanceTo(pos) {
    return Math.hypot(
      pos.x - this.model.position.x,
      pos.z - this.model.position.z
    );
  }

  /**
   * Patrol behavior around village center
   */
  _updatePatrol(dt, time) {
    // Move in a circular patrol pattern
    this.patrolAngle += 0.2 * dt;
    
    // Calculate patrol position
    const patrolX = this.villageCenter.x + Math.cos(this.patrolAngle) * this.patrolRadius;
    const patrolZ = this.villageCenter.z + Math.sin(this.patrolAngle) * this.patrolRadius;
    
    // Smoothly move toward patrol position
    const targetY = this.getHeight(patrolX, patrolZ) || 0;
    this.model.position.x += (patrolX - this.model.position.x) * 0.1 * dt;
    this.model.position.z += (patrolZ - this.model.position.z) * 0.1 * dt;
    this.model.position.y = targetY;

    // Check if player has entered detection radius
    if (this.targetPlayer && this._distanceTo(this.targetPlayer.position) < this.detectionRadius) {
      this.state = 'attack';
      this._playAttackSound('detect');
    }
  }

  /**
   * Attack behavior - decide which attack pattern to use
   */
  _updateAttack(dt, time) {
    if (!this.targetPlayer) {
      this.state = 'return';
      return;
    }

    const dist = this._distanceTo(this.targetPlayer.position);

    // If player is very close, use stomp
    if (dist < this.attackRadius) {
      this._executeAttack('stomp');
      return;
    }

    // Choose attack pattern based on cooldowns and distance
    const now = time;

    // Pattern 1: Stomp (closest range)
    if (now - this.attackCooldowns.stomp.lastUsed > this.attackCooldowns.stomp.cooldown && dist < this.detectionRadius * 0.7) {
      this._executeAttack('stomp');
      return;
    }

    // Pattern 2: Projectile (medium range) - references Ghast fireball pattern
    if (now - this.attackCooldowns.projectile.lastUsed > this.attackCooldowns.projectile.cooldown && dist > this.attackRadius * 1.5) {
      this._executeAttack('projectile');
      return;
    }

    // Pattern 3: Shockwave (far range) - radial damage
    if (now - this.attackCooldowns.shockwave.lastUsed > this.attackCooldowns.shockwave.cooldown && dist > this.detectionRadius * 0.5) {
      this._executeAttack('shockwave');
      return;
    }

    // If no pattern is ready, move toward player
    this._moveTowardPlayer(dt);
  }

  /**
   * Execute a specific attack pattern
   * @param {string} pattern - Attack pattern name ('stomp', 'projectile', 'shockwave')
   */
  _executeAttack(pattern) {
    const now = performance.now() / 1000;

    this.attackCooldowns[pattern].lastUsed = now;
    this.state = 'attack'; // Stay in attack state

    switch (pattern) {
      case 'stomp':
        this._attackStomp();
        break;
      case 'projectile':
        this._attackProjectile();
        break;
      case 'shockwave':
        this._attackShockwave();
        break;
    }
  }

  /**
   * Attack Pattern 1: Stomp - Ground slam AoE (Iron Golem style)
   * Creates a ground impact effect damaging nearby players
   */
  _attackStomp() {
    // Play stomp sound
    this._playAttackSound('stomp');

    // Animate the arms downward (Iron Golem swing)
    // Animate left arm
    const stompDuration = 0.5;
    const startTime = performance.now() / 1000;

    // We'll use a simple immediate impact since we're in a game loop
    const groundPos = this.model.position.clone();
    groundPos.y = this.getHeight(groundPos.x, groundPos.z) || 0;

    // Create VFX impact at ground position
    if (this.vfx) {
      this.vfx.spawnImpact({
        id: 'guardian_stomp',
        position: groundPos,
        radius: 4,
        color: 0xffffff,
        accent: 0xffd700,
        ringColor: 0xffa500,
        decalColor: 0x2a1208,
        anticipation: 0.1,
        hold: 0.05,
        dissipation: 0.8,
        persistence: 1.5,
        count: 64,
        lightIntensity: 12,
        lightDistance: 15,
        smoke: true,
      });
    }

    // Deal damage to players within radius
    this._dealDamageToPlayers(groundPos, 12, 'blunt');

    // Add a brief stun/knockback effect
    setTimeout(() => {
      // Reset arm position after stomp
    }, stompDuration * 1000);
  }

  /**
   * Attack Pattern 2: Projectile - Throw stone projectile (Ghast style)
   * Launches a stone projectile at the player
   */
  _attackProjectile() {
    this._playAttackSound('projectile');

    // Get direction to player
    const dir = new THREE.Vector3();
    if (this.targetPlayer && this.targetPlayer.position) {
      dir.subVectors(this.targetPlayer.position, this.model.position).normalize();
    } else {
      // Default direction - forward
      dir.set(0, 0, -1);
    }

    // Create projectile mesh
    const projGeo = new THREE.SphereGeometry(0.5, 12, 12);
    const projMat = new THREE.MeshStandardMaterial({
      color: 0x999999,
      metalness: 0.5,
      roughness: 0.3,
    });
    const projectile = new THREE.Mesh(projGeo, projMat);
    projectile.position.copy(this.model.position);
    projectile.position.y += 1; // Start from chest height
    this.scene.add(projectile);

    // Projectile properties
    const speed = 25;
    const maxAge = 5; // seconds
    const startTime = performance.now() / 1000;

    // Add to scene and track
    this._activeProjectile = {
      mesh: projectile,
      dir: dir.clone(),
      speed,
      startTime,
      maxAge,
      startPos: this.model.position.clone(),
    };

    // We'll handle projectile update in the main update loop
    // For now, immediately trigger impact at a reasonable distance
    // or we could set up a per-frame update

    // Deal damage on impact (simplified - would need proper collision)
    const impactPos = projectile.position.clone();
    this._dealDamageToPlayers(impactPos, 8, 'projectile');

    // Create impact VFX
    if (this.vfx) {
      this.vfx.spawnImpact({
        id: 'guardian_projectile',
        position: impactPos,
        radius: 3,
        color: 0xbfbfbf,
        accent: 0x9e9e9e,
        ringColor: 0x7a7a7a,
        decalColor: 0x252525,
        anticipation: 0.1,
        hold: 0.03,
        dissipation: 0.5,
        persistence: 0.5,
        count: 32,
        lightIntensity: 8,
        lightDistance: 10,
        smoke: false,
      });
    }
  }

  /**
   * Attack Pattern 3: Shockwave - Radial shockwave (Earth Golem style)
   * Creates a radial shockwave that damages players in area
   */
  _attackShockwave() {
    this._playAttackSound('shockwave');

    const groundPos = this.model.position.clone();
    groundPos.y = this.getHeight(groundPos.x, groundPos.z) || 0;

    // Create VFX shockwave
    if (this.vfx) {
      this.vfx.spawnImpact({
        id: 'guardian_shockwave',
        position: groundPos,
        radius: 8,
        color: 0x7a5a3a,
        accent: 0xffd700,
        ringColor: 0xffa500,
        decalColor: 0x2a1208,
        anticipation: 0.15,
        hold: 0.1,
        dissipation: 1.2,
        persistence: 0.8,
        count: 96,
        ringColor: 0xffd700,
        lightIntensity: 15,
        lightDistance: 20,
        smoke: true,
      });
    }

    // Deal damage to players within radius
    this._dealDamageToPlayers(groundPos, 15, 'explosive');

    // Add knockback force to nearby players (simulated via event)
    window.dispatchEvent(new CustomEvent('aether:guardianshockwave', {
      detail: {
        position: groundPos,
        radius: 8,
        damage: 15,
        knockback: 3,
      }
    }));
  }

  /**
   * Deal damage to players within radius
   * @param {THREE.Vector3} center - Center position for damage radius
   * @param {number} radius - Damage radius
   * @param {string} damageType - Type of damage (for combat system integration)
   */
  _dealDamageToPlayers(center, radius, damageType) {
    // Find players in radius and deal damage
    const players = (window.__aether && window.__aether.player) ? [window.__aether.player] : [];

    for (const player of players) {
      if (!player || !player.position) continue;
      
      const dist = this._distanceTo(player.position);
      if (dist <= radius) {
        // Calculate damage falloff
        const falloff = 1 - (dist / radius);
        const damage = Math.max(1, Math.floor(this.health * 0.1 * falloff));

        // Dispatch damage event for the combat system to handle
        window.dispatchEvent(new CustomEvent('aether:damage', {
          detail: {
            target: player,
            amount: damage,
            type: damageType,
            source: this,
          }
        }));

        // Also play impact sound at player location
        this._playImpactSound(player.position, damageType);
      }
    }
  }

  /**
   * Move toward the target player
   */
  _moveTowardPlayer(dt) {
    if (!this.targetPlayer || !this.targetPlayer.position) return;

    const dir = new THREE.Vector3();
    dir.subVectors(this.targetPlayer.position, this.model.position).normalize();

    // Move toward player
    this.model.position.x += dir.x * this.speed * dt;
    this.model.position.z += dir.z * this.speed * dt;

    // Keep y coordinate at ground height
    this.model.position.y = this.getHeight(this.model.position.x, this.model.position.z) || 0;

    // Rotate to face player
    const angle = Math.atan2(dir.x, dir.z);
    this.model.rotation.y = angle;
  }

  /**
   * Return to patrol position after attack
   */
  _updateReturn(dt, time) {
    // Slowly return to patrol pattern
    this.patrolAngle += 0.1 * dt;
    
    const patrolX = this.villageCenter.x + Math.cos(this.patrolAngle) * this.patrolRadius;
    const patrolZ = this.villageCenter.z + Math.sin(this.patrolAngle) * this.patrolRadius;
    
    const targetY = this.getHeight(patrolX, patrolZ) || 0;
    this.model.position.x += (patrolX - this.model.position.x) * 0.05 * dt;
    this.model.position.z += (patrolZ - this.model.position.z) * 0.05 * dt;
    this.model.position.y = targetY;

    // After returning, switch back to patrol state
    if (Math.hypot(
      this.model.position.x - patrolX,
      this.model.position.z - patrolZ
    ) < 1.0) {
      this.state = 'patrol';
      this.targetPlayer = null;
    }
  }

  /**
   * Update animation/arm positions
   */
  _updateAnimation(dt) {
    // Animate arms based on state
    if (this.state === 'attack') {
      // Bob the arms slightly during attack
      const armSwing = Math.sin(performance.now() / 100) * 0.1;
      if (this.leftArm) {
        this.leftArm.rotation.z = Math.PI / 4 + armSwing * 0.5;
      }
      if (this.rightArm) {
        this.rightArm.rotation.z = -Math.PI / 4 - armSwing * 0.5;
      }
    } else {
      // Reset arms to rest position
      if (this.leftArm) {
        this.leftArm.rotation.z = Math.PI / 4;
      }
      if (this.rightArm) {
        this.rightArm.rotation.z = -Math.PI / 4;
      }
    }

    // Make eyes glow when in attack mode
    const eyeColor = this.state === 'attack' ? 0xffa500 : 0x555555;
    if (this.leftEye) {
      this.leftEye.material.color.set(eyeColor);
    }
    if (this.rightEye) {
      this.rightEye.material.color.set(eyeColor);
    }
  }

  /**
   * Play attack sound effect
   * @param {string} type - Sound type ('stomp', 'projectile', 'shockwave')
   */
  _playAttackSound(type) {
    if (!this.audio.ctx || !this.audio.started) return;

    const now = this.audio.ctx.currentTime;

    switch (type) {
      case 'stomp':
        // Deep thud sound for stomp
        const stompOsc = this.audio._tone(now, {
          type: 'sine',
          freq: 65,
          dur: 0.2,
          gain: 0.3,
          attack: 0.001,
        });
        // Add noise component
        this.audio._noise(now, {
          dur: 0.15,
          gain: 0.15,
          attack: 0.001,
          type: 'bandpass',
          freq: 120,
          q: 0.8,
          rate: 1.2,
        });
        break;

      case 'projectile':
        // Higher pitched whoosh for projectile
        const projOsc = this.audio._tone(now, {
          type: 'sine',
          freq: 440,
          dur: 0.3,
          gain: 0.2,
          attack: 0.002,
        });
        break;

      case 'shockwave':
        // Medium thud for shockwave
        this.audio._hitThud(now, 0.4, {
          freq: 85,
          freqEnd: 40,
          dur: 0.3,
          gain: 0.3,
        });
        break;
    }
  }

  /**
   * Play impact sound at a position
   * @param {THREE.Vector3} pos - Position to play sound at
   * @param {string} damageType - Type of damage
   */
  _playImpactSound(pos, damageType) {
    if (!this.audio.ctx || !this.audio.started) return;

    const now = this.audio.ctx.currentTime;

    switch (damageType) {
      case 'blunt':
        this.audio._hitThud(now, 0.3, {
          freq: 90,
          freqEnd: 40,
          dur: 0.25,
          gain: 0.25,
        });
        break;
      case 'projectile':
        this.audio._hitTransient(now, 0.3, {
          freq: 1800,
          q: 0.7,
          dur: 0.05,
          gain: 0.2,
          rate: 1.3,
        });
        break;
      case 'explosive':
        this.audio._hitTransient(now, 0.4, {
          freq: 1200,
          q: 0.5,
          dur: 0.08,
          gain: 0.3,
          rate: 1.5,
        });
        this.audio._hitThud(now, 0.4, {
          freq: 70,
          freqEnd: 30,
          dur: 0.3,
          gain: 0.28,
        });
        break;
    }
  }

  /**
   * Take damage
   * @param {number} amount - Damage amount
   */
  takeDamage(amount) {
    this.health -= amount;
    this.health = Math.max(0, this.health);

    // Flash the model when hit
    if (this.model) {
      const originalMat = this.model.material;
      this.model.material = new THREE.MeshStandardMaterial({
        color: 0xff0000,
        metalness: originalMat.metalness,
        roughness: originalMat.roughness,
      });

      setTimeout(() => {
        if (this.model) {
          // Recreate with original colors but flash red briefly
          this.model.material = originalMat;
        }
      }, 50);
    }

    // Check death
    if (this.health <= 0 && !this.isDying) {
      this._die();
    }
  }

  /**
   * Death behavior - particles, sound, removal
   */
  _die() {
    this.isDying = true;
    this.alive = false;
    this.state = 'dead';

    this._playDeathSound();

    // Create death VFX - large explosion of stone particles
    const deathPos = this.model.position.clone();
    deathPos.y = this.getHeight(deathPos.x, deathPos.z) || 0;

    if (this.vfx) {
      this.vfx.spawnImpact({
        id: 'guardian_death',
        position: deathPos,
        radius: 10,
        color: 0x2a2a2a,
        accent: 0x5a5a5a,
        ringColor: 0x8b7d6b,
        decalColor: 0x1a1a1a,
        anticipation: 0.1,
        hold: 0.05,
        dissipation: 2.0,
        persistence: 3.0,
        count: 128,
        lightIntensity: 20,
        lightDistance: 30,
        smoke: true,
      });
    }

    // Dispatch death event for other systems
    window.dispatchEvent(new CustomEvent('aether:guardiandead', {
      detail: {
        position: deathPos,
        guardian: this,
      }
    }));

    // Remove the model after death animation
    setTimeout(() => {
      if (this.model && this.model.parent) {
        this.model.parent.remove(this.model);
        this.model = null;
      }
      if (this.glowMesh && this.glowMesh.parent) {
        this.glowMesh.parent.remove(this.glowMesh);
        this.glowMesh = null;
      }
    }, 3000);
  }

  /**
   * Play death sound effect
   */
  _playDeathSound() {
    if (!this.audio.ctx || !this.audio.started) return;

    const now = this.audio.ctx.currentTime;

    // Deep rumbling death sound
    this.audio._hitThud(now, 0.6, {
      freq: 50,
      freqEnd: 20,
      dur: 1.2,
      gain: 0.4,
    });

    // Add some resonant low end
    this.audio._noise(now, {
      dur: 2.0,
      gain: 0.2,
      attack: 0.1,
      type: 'lowpass',
      freq: 80,
      freqEnd: 30,
      q: 0.7,
      rate: 0.5,
    });
  }

  /**
   * Reset guardian to active state (for respawning)
   */
  reset() {
    this.health = this.maxHealth;
    this.isDying = false;
    this.alive = true;
    this.state = 'patrol';
    this.targetPlayer = null;

    if (this.model) {
      this.model.position.copy(this.villageCenter);
      this.model.visible = true;
    }
    if (this.glowMesh) {
      this.glowMesh.position.copy(this.model.position);
    }
  }

  /**
   * Full update loop - called from main game loop
   */
  sync() {
    // This method can be called to synchronize guardian state
    // with external systems (e.g., skill casts, village events)
  }
}