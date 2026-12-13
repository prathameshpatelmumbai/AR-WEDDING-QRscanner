import * as THREE from 'three';

function createRadialGlowTexture(innerHex = '#FFFFFF', midHex = '#38BDF8', outerHex = 'rgba(56,189,248,0)') {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0.0, innerHex);
  g.addColorStop(0.28, midHex);
  g.addColorStop(0.65, 'rgba(56, 189, 248, 0.24)');
  g.addColorStop(1.0, outerHex);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSparkTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, 1, c, c, c * 0.45);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(0.35, 'rgba(125, 211, 252, 0.9)');
  g.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  // 4-point star flare
  ctx.save();
  ctx.translate(c, c);
  ctx.fillStyle = 'rgba(224, 242, 254, 0.95)';
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.ellipse(0, 0, c * 0.82, 3.2, i * Math.PI * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Manages 3D party poppers, instanced confetti + curling streamers physics,
 * additive blue glow light pops during celebration, and persistent soft blue aura.
 */
export class CelebrationEffects {
  constructor(config) {
    this.config = config;
    this.group = new THREE.Group();
    this.group.name = 'CelebrationEffects';

    this.popperGroup = new THREE.Group();
    this.group.add(this.popperGroup);

    this.confettiCount = 92;
    this.streamerCount = 24;
    this.bluePopCount = 18;
    this.auraOrbCount = 10;

    this.isBursting = false;
    this.burstTime = 0;
    this.burstDuration = config.animations?.popperBurstDurationSec ?? 4.6;
    this.auraIntensity = 0;

    this._initConfetti();
    this._initStreamers();
    this._initBlueGlowPops();
    this._initSoftBlueAura();

    this._dummy = new THREE.Object3D();
    this._popperBaseScale = 0.035; // ~3.5 cm festive popper cones flanking compact card
  }

  attachPopperModel(popperAsset) {
    if (!popperAsset) return;
    while (this.popperGroup.children.length > 0) {
      this.popperGroup.remove(this.popperGroup.children[0]);
    }

    // 4 perimeter popper cones positioned around the book pointing outward & upward in every direction
    const hw = (this.config.qr?.cardWidthMeters ?? 0.148) * 0.5 + 0.004;
    const hh = (this.config.qr?.cardHeightMeters ?? 0.113) * 0.5 - 0.002;
    const placements = [
      { pos: [-hw, -hh, 0.010], rot: [-0.55, -0.35, -2.35] }, // bottom-left -> outward SW
      { pos: [hw, -hh, 0.010], rot: [-0.55, 0.35, 2.35] },   // bottom-right -> outward SE
      { pos: [-hw, hh, 0.010], rot: [0.55, -0.35, -0.78] },  // top-left -> outward NW
      { pos: [hw, hh, 0.010], rot: [0.55, 0.35, 0.78] },     // top-right -> outward NE
    ];

    this.popperCones = placements.map((cfg) => {
      const cone = popperAsset.scene.clone(true);
      cone.position.set(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
      cone.rotation.set(cfg.rot[0], cfg.rot[1], cfg.rot[2]);
      cone.scale.setScalar(this._popperBaseScale);
      cone.userData.basePos = new THREE.Vector3(cfg.pos[0], cfg.pos[1], cfg.pos[2]);
      this.popperGroup.add(cone);
      return cone;
    });

    this.leftPopper = this.popperCones[0];
    this.rightPopper = this.popperCones[1];
    this.popperGroup.visible = false;
  }

  _initConfetti() {
    const geo = new THREE.PlaneGeometry(0.0062, 0.0038);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.3,
      metalness: 0.55,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 1,
    });

    this.confettiMesh = new THREE.InstancedMesh(geo, mat, this.confettiCount);
    this.confettiMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.confettiMesh.frustumCulled = false;
    this.confettiMesh.visible = false;

    const palette = [
      new THREE.Color(this.config.colors?.gold || '#E5B84B'),
      new THREE.Color(this.config.colors?.maroon || '#6E0E24'),
      new THREE.Color(this.config.colors?.saffron || '#F48C06'),
      new THREE.Color(this.config.colors?.turquoise || '#14B8A6'),
      new THREE.Color(this.config.colors?.brightGold || '#FFD97D'),
      new THREE.Color('#EC4899'),
    ];

    this.confettiParticles = [];
    for (let i = 0; i < this.confettiCount; i++) {
      this.confettiMesh.setColorAt(i, palette[i % palette.length]);
      this.confettiParticles.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        scale: 1,
      });
    }
    if (this.confettiMesh.instanceColor) {
      this.confettiMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.confettiMesh);
  }

  _initStreamers() {
    const geo = new THREE.BoxGeometry(0.0026, 0.020, 0.0010);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.35,
      metalness: 0.45,
      transparent: true,
      opacity: 1,
    });

    this.streamerMesh = new THREE.InstancedMesh(geo, mat, this.streamerCount);
    this.streamerMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.streamerMesh.frustumCulled = false;
    this.streamerMesh.visible = false;

    const palette = [
      new THREE.Color(this.config.colors?.brightGold || '#FFD97D'),
      new THREE.Color(this.config.colors?.saffron || '#F48C06'),
      new THREE.Color(this.config.colors?.turquoise || '#14B8A6'),
      new THREE.Color('#FB7185'),
    ];

    this.streamerParticles = [];
    for (let i = 0; i < this.streamerCount; i++) {
      this.streamerMesh.setColorAt(i, palette[i % palette.length]);
      this.streamerParticles.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
      });
    }
    if (this.streamerMesh.instanceColor) {
      this.streamerMesh.instanceColor.needsUpdate = true;
    }
    this.group.add(this.streamerMesh);
  }

  _initBlueGlowPops() {
    this.glowTex = createRadialGlowTexture('#FFFFFF', '#38BDF8', 'rgba(56, 189, 248, 0)');
    this.sparkTex = createSparkTexture();

    this.bluePopGroup = new THREE.Group();
    this.bluePopOrbs = [];

    for (let i = 0; i < this.bluePopCount; i++) {
      const mat = new THREE.SpriteMaterial({
        map: i % 2 === 0 ? this.sparkTex : this.glowTex,
        color: i % 3 === 0 ? 0xe0f2fe : 0x38bdf8,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.bluePopGroup.add(sprite);
      this.bluePopOrbs.push({
        sprite,
        mat,
        origin: new THREE.Vector3(),
        dir: new THREE.Vector3(),
        delay: 0,
        life: 0.7,
        maxScale: 0.04,
      });
    }

    this.group.add(this.bluePopGroup);
  }

  _initSoftBlueAura() {
    this.auraGroup = new THREE.Group();

    // Base soft luminous halo under the couple
    this.baseHaloMat = new THREE.SpriteMaterial({
      map: this.glowTex,
      color: new THREE.Color(this.config.colors?.blueGlow || '#38BDF8'),
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.baseHalo = new THREE.Sprite(this.baseHaloMat);
    this.baseHalo.position.set(-0.008, 0.004, 0.032);
    this.baseHalo.scale.set(0.125, 0.125, 1);
    this.auraGroup.add(this.baseHalo);

    // Floating firefly-like blue aura orbs orbiting softly around the couple
    this.auraOrbs = [];
    for (let i = 0; i < this.auraOrbCount; i++) {
      const mat = new THREE.SpriteMaterial({
        map: i % 3 === 0 ? this.sparkTex : this.glowTex,
        color: i % 2 === 0 ? 0x7dd3fc : 0x38bdf8,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      this.auraGroup.add(sprite);
      this.auraOrbs.push({
        sprite,
        mat,
        angle: (i / this.auraOrbCount) * Math.PI * 2,
        radius: 0.030 + (i % 4) * 0.008,
        height: 0.016 + (i % 5) * 0.012,
        speed: 0.45 + (i % 3) * 0.18,
        phase: i * 0.85,
        size: 0.010 + (i % 3) * 0.004,
      });
    }

    this.auraGroup.visible = false;
    this.group.add(this.auraGroup);
  }

  triggerBurst() {
    this.isBursting = true;
    this.burstTime = 0;

    this.confettiMesh.visible = true;
    this.streamerMesh.visible = true;
    this.popperGroup.visible = true;
    this.auraGroup.visible = true;

    const hw = (this.config.qr?.cardWidthMeters ?? 0.148) * 0.48;
    const hh = (this.config.qr?.cardHeightMeters ?? 0.113) * 0.44;
    const origins = [
      new THREE.Vector3(-hw, -hh, 0.016),
      new THREE.Vector3(hw, -hh, 0.016),
      new THREE.Vector3(-hw, hh, 0.016),
      new THREE.Vector3(hw, hh, 0.016),
      new THREE.Vector3(0.0, 0.0, 0.022),
    ];

    for (let i = 0; i < this.confettiCount; i++) {
      const p = this.confettiParticles[i];
      const origin = origins[i % origins.length];
      p.pos.copy(origin);

      // Full 360-degree omnidirectional radial blast out in every direction around the book
      const azimuth = (i / this.confettiCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const radialSpeed = 0.14 + Math.random() * 0.22;
      p.vel.set(
        Math.cos(azimuth) * radialSpeed,
        Math.sin(azimuth) * radialSpeed,
        0.24 + Math.random() * 0.25
      );
      p.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      p.angVel.set(
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14,
        (Math.random() - 0.5) * 14
      );
      p.scale = 0.78 + Math.random() * 0.65;
    }

    for (let i = 0; i < this.streamerCount; i++) {
      const s = this.streamerParticles[i];
      const origin = origins[i % origins.length];
      s.pos.copy(origin);
      const azimuth = (i / this.streamerCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const radialSpeed = 0.16 + Math.random() * 0.22;
      s.vel.set(
        Math.cos(azimuth) * radialSpeed,
        Math.sin(azimuth) * radialSpeed,
        0.28 + Math.random() * 0.22
      );
      s.rot.set(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28);
      s.angVel.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
    }

    for (let i = 0; i < this.bluePopCount; i++) {
      const orb = this.bluePopOrbs[i];
      const ang = (i / this.bluePopCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.4;
      const rad = 0.022 + Math.random() * 0.045;
      orb.origin.set(Math.cos(ang) * rad, Math.sin(ang) * rad * 1.15, 0.015 + Math.random() * 0.042);
      orb.dir.set(Math.cos(ang) * 0.04, Math.sin(ang) * 0.04, 0.03 + Math.random() * 0.042);
      orb.delay = Math.random() * 1.4;
      orb.life = 0.55 + Math.random() * 0.65;
      orb.maxScale = 0.018 + Math.random() * 0.026;
      orb.sprite.visible = true;
    }
  }

  reset() {
    this.isBursting = false;
    this.burstTime = 0;
    this.auraIntensity = 0;
    this.confettiMesh.visible = false;
    this.streamerMesh.visible = false;
    this.popperGroup.visible = false;
    this.auraGroup.visible = false;
    for (const orb of this.bluePopOrbs) {
      orb.sprite.visible = false;
    }
  }

  update(dtSec, timeSec, showAura, globalOpacity = 1.0) {
    const dt = Math.min(Math.max(dtSec, 0), 0.05);

    // Update persistent soft blue aura once couple rises / celebrates / loops
    const targetAura = showAura ? 1.0 : 0.0;
    this.auraIntensity += (targetAura - this.auraIntensity) * Math.min(1, dt * 3.0);

    if (this.auraIntensity > 0.01) {
      this.auraGroup.visible = true;
      const pulse = 0.86 + 0.14 * Math.sin(timeSec * 2.4);
      this.baseHaloMat.opacity = 0.42 * this.auraIntensity * pulse * globalOpacity;
      this.baseHalo.scale.setScalar(0.125 + 0.012 * Math.sin(timeSec * 1.8));

      for (const orb of this.auraOrbs) {
        const a = orb.angle + timeSec * orb.speed;
        const zBob = 0.008 * Math.sin(timeSec * 2.2 + orb.phase);
        orb.sprite.position.set(
          Math.cos(a) * orb.radius,
          Math.sin(a) * orb.radius * 0.85,
          orb.height + zBob
        );
        const twinkle = 0.45 + 0.55 * Math.sin(timeSec * 3.5 + orb.phase);
        orb.mat.opacity = 0.65 * this.auraIntensity * twinkle * globalOpacity;
        orb.sprite.scale.setScalar(orb.size * (0.85 + 0.25 * twinkle));
      }
    } else {
      this.auraGroup.visible = false;
    }

    if (!this.isBursting) return;

    this.burstTime += dt;
    const progress = this.burstTime / this.burstDuration;

    if (progress >= 1.0) {
      this.isBursting = false;
      this.confettiMesh.visible = false;
      this.streamerMesh.visible = false;
      this.popperGroup.visible = false;
      for (const orb of this.bluePopOrbs) orb.sprite.visible = false;
      return;
    }

    // Fade confetti out smoothly in the final 25% of celebration
    const fadeOut = progress > 0.72 ? Math.max(0, 1 - (progress - 0.72) / 0.28) : 1.0;
    this.confettiMesh.material.opacity = fadeOut * globalOpacity;
    this.streamerMesh.material.opacity = fadeOut * globalOpacity;

    // Popper cones recoil kick in first 0.35s, shrink away smoothly at end
    if (this.popperCones && this.popperCones.length > 0) {
      const popIn = Math.min(1, this.burstTime / 0.16);
      const popOut = progress > 0.72 ? Math.max(0, 1 - (progress - 0.72) / 0.28) : 1.0;
      const recoil = Math.exp(-this.burstTime * 10) * Math.sin(this.burstTime * 28) * 0.010;
      const s = this._popperBaseScale * popIn * popOut;
      for (const cone of this.popperCones) {
        cone.scale.setScalar(s);
        const bp = cone.userData.basePos;
        if (bp) cone.position.z = bp.z + 0.004 - recoil;
      }
    }

    // Confetti physics (gravity along -Z card normal)
    const gravityZ = -0.52;
    const drag = Math.exp(-1.7 * dt);

    for (let i = 0; i < this.confettiCount; i++) {
      const p = this.confettiParticles[i];
      p.vel.z += gravityZ * dt;
      p.vel.multiplyScalar(drag);
      // Flutter sway
      p.pos.x += (p.vel.x + Math.sin(timeSec * 9 + i) * 0.025) * dt;
      p.pos.y += (p.vel.y + Math.cos(timeSec * 8 + i) * 0.025) * dt;
      p.pos.z += p.vel.z * dt;

      if (p.pos.z < 0.003) {
        p.pos.z = 0.003;
        p.vel.z = Math.abs(p.vel.z) * 0.18;
        p.vel.x *= 0.7;
        p.vel.y *= 0.7;
      }

      p.rot.x += p.angVel.x * dt;
      p.rot.y += p.angVel.y * dt;
      p.rot.z += p.angVel.z * dt;

      this._dummy.position.copy(p.pos);
      this._dummy.rotation.copy(p.rot);
      this._dummy.scale.setScalar(p.scale);
      this._dummy.updateMatrix();
      this.confettiMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.confettiMesh.instanceMatrix.needsUpdate = true;

    // Streamer physics
    const streamerDrag = Math.exp(-1.35 * dt);
    for (let i = 0; i < this.streamerCount; i++) {
      const s = this.streamerParticles[i];
      s.vel.z += gravityZ * 0.85 * dt;
      s.vel.multiplyScalar(streamerDrag);
      s.pos.addScaledVector(s.vel, dt);

      if (s.pos.z < 0.004) {
        s.pos.z = 0.004;
        s.vel.multiplyScalar(0.45);
      }

      s.rot.x += s.angVel.x * dt;
      s.rot.y += s.angVel.y * dt;
      s.rot.z += s.angVel.z * dt;

      this._dummy.position.copy(s.pos);
      this._dummy.rotation.copy(s.rot);
      this._dummy.scale.set(1, 1, 1);
      this._dummy.updateMatrix();
      this.streamerMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.streamerMesh.instanceMatrix.needsUpdate = true;

    // Blue light pop bursts (additive orbs popping & fading)
    for (const orb of this.bluePopOrbs) {
      const localT = this.burstTime - orb.delay;
      if (localT < 0 || localT > orb.life) {
        orb.sprite.visible = false;
        continue;
      }
      orb.sprite.visible = true;
      const u = localT / orb.life;
      const popScale = Math.sin(u * Math.PI);
      orb.sprite.position.copy(orb.origin).addScaledVector(orb.dir, u);
      orb.sprite.scale.setScalar(orb.maxScale * (0.3 + 0.9 * popScale));
      orb.mat.opacity = 0.95 * Math.sin(u * Math.PI) * globalOpacity;
    }
  }

  dispose() {
    this.confettiMesh.geometry.dispose();
    this.confettiMesh.material.dispose();
    this.streamerMesh.geometry.dispose();
    this.streamerMesh.material.dispose();
    this.glowTex.dispose();
    this.sparkTex.dispose();
    this.baseHaloMat.dispose();
    for (const o of this.bluePopOrbs) o.mat.dispose();
    for (const o of this.auraOrbs) o.mat.dispose();
  }
}
