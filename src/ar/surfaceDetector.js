import * as THREE from 'three';

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const _camFwd = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _awayXZ = new THREE.Vector3();
const _localX = new THREE.Vector3();
const _localY = new THREE.Vector3();
const _basisMat = new THREE.Matrix4();

/**
 * Compute world-space flat horizontal plane pose directly ahead of the phone camera.
 * Produces an upright orientation (+Z = sky/world UP, +Y = away from bottom of phone,
 * +X = viewer right) free of gimbal singularity even when holding the phone straight top-down.
 */
export function computeHorizontalSurfacePose(
  cameraWorldQuat,
  distanceMeters = 0.36,
  hasGyro = true,
  fallbackTiltRad = -0.78
) {
  _camFwd.set(0, 0, -1).applyQuaternion(cameraWorldQuat).normalize();
  _camUp.set(0, 1, 0).applyQuaternion(cameraWorldQuat).normalize();

  const dist = THREE.MathUtils.clamp(distanceMeters, 0.25, 0.72);
  // Always project along the real camera optical ray so the reticle centers cleanly in view
  const position = _camFwd.clone().multiplyScalar(dist);

  if (!hasGyro) {
    // Gyroless / synthetic fallback: tilt local tabletop plane relative to visual camera frame
    const tiltQuat = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(fallbackTiltRad, 0, 0, 'YXZ')
    );
    const quaternion = cameraWorldQuat.clone().multiply(tiltQuat).normalize();
    return { position, quaternion, downDot: Math.abs(Math.sin(fallbackTiltRad)) };
  }

  const downDot = -_camFwd.y;

  // Singularity-free horizontal away vector across [0 deg horizon -> -90 deg top-down]
  _awayXZ.set(_camFwd.x + _camUp.x, 0, _camFwd.z + _camUp.z);
  if (_awayXZ.lengthSq() < 1e-5) {
    _awayXZ.set(0, 0, -1);
  } else {
    _awayXZ.normalize();
  }

  _localX.crossVectors(_awayXZ, WORLD_UP);
  if (_localX.lengthSq() < 1e-5) {
    _localX.set(1, 0, 0);
  } else {
    _localX.normalize();
  }
  _localY.crossVectors(WORLD_UP, _localX).normalize();

  _basisMat.makeBasis(_localX, _localY, WORLD_UP);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(_basisMat).normalize();

  return { position, quaternion, downDot };
}

/**
 * Lightweight automatic flat-surface detector (tables, beds, glass, books, cards).
 * Combines live camera patch luminance/steadiness/planarity with IMU gravity tilt
 * without rejecting low-texture surfaces such as glass or solid monochrome tables.
 */
export class SurfaceDetector {
  constructor() {
    this.patchSize = 48;
    this.canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    if (this.canvas) {
      this.canvas.width = this.patchSize;
      this.canvas.height = this.patchSize;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    } else {
      this.ctx = null;
    }

    this.prevLuma = null;
    this.currLuma = new Uint8Array(this.patchSize * this.patchSize);
    this.confidence = 0;
    this.isLocked = false;
    this.lastSampleMs = 0;
    this.prevGyroQuat = new THREE.Quaternion();
    this.hasPrevGyro = false;
    this.lastResult = {
      ready: false,
      confidence: 0,
      reason: 'scanning',
      downDot: 0.7,
      meanLuma: 120,
      motionDelta: 0,
    };
  }

  reset() {
    this.prevLuma = null;
    this.confidence = 0;
    this.isLocked = false;
    this.lastSampleMs = 0;
    this.hasPrevGyro = false;
    this.lastResult = {
      ready: false,
      confidence: 0,
      reason: 'scanning',
      downDot: 0.7,
      meanLuma: 120,
      motionDelta: 0,
    };
  }

  analyze(videoEl, { cameraWorldQuat, hasGyro = false, downDot = 0.7 } = {}, nowMs = performance.now()) {
    const dtMs = this.lastSampleMs > 0 ? Math.min(200, nowMs - this.lastSampleMs) : 65;
    if (nowMs - this.lastSampleMs < 62 && this.lastSampleMs > 0) {
      return this.lastResult;
    }
    this.lastSampleMs = nowMs;

    let meanLuma = 128;
    let stdLuma = 18;
    let motionDelta = 2;

    if (this.ctx && videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
      const vw = videoEl.videoWidth;
      const vh = videoEl.videoHeight;
      const roiSpan = Math.round(Math.min(vw, vh) * 0.42);
      const sx = Math.max(0, Math.floor((vw - roiSpan) * 0.5));
      const sy = Math.max(0, Math.floor((vh - roiSpan) * 0.5));

      this.ctx.drawImage(videoEl, sx, sy, roiSpan, roiSpan, 0, 0, this.patchSize, this.patchSize);
      const rgba = this.ctx.getImageData(0, 0, this.patchSize, this.patchSize).data;

      let sum = 0;
      let sumSq = 0;
      let diffSum = 0;
      const n = this.currLuma.length;

      for (let i = 0, p = 0; i < n; i++, p += 4) {
        const y = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
        this.currLuma[i] = y;
        sum += y;
        sumSq += y * y;
        if (this.prevLuma) {
          diffSum += Math.abs(y - this.prevLuma[i]);
        }
      }

      meanLuma = sum / n;
      stdLuma = Math.sqrt(Math.max(0, sumSq / n - meanLuma * meanLuma));
      motionDelta = this.prevLuma ? diffSum / n : 4;

      if (!this.prevLuma) {
        this.prevLuma = new Uint8Array(n);
      }
      this.prevLuma.set(this.currLuma);
    }

    // Gyro angular velocity check (prevents false lock while whipping phone around)
    let gyroSpeedRadSec = 0;
    if (hasGyro && cameraWorldQuat) {
      if (this.hasPrevGyro && dtMs > 0) {
        const ang = cameraWorldQuat.angleTo(this.prevGyroQuat);
        gyroSpeedRadSec = ang / (dtMs * 0.001);
      }
      this.prevGyroQuat.copy(cameraWorldQuat);
      this.hasPrevGyro = true;
    }

    // Lighting gate rejects pitch-black or covered lenses while allowing smooth glass & matte tables
    const lightingOk = meanLuma >= 14 && !(stdLuma < 1.2 && meanLuma < 24);
    const tiltOk = !hasGyro || downDot >= 0.14;
    const steadyOk = motionDelta < 16.5 && gyroSpeedRadSec < 1.35;

    const dtSec = dtMs * 0.001;
    let reason = 'scanning';

    if (!lightingOk) {
      this.confidence = Math.max(0, this.confidence - dtSec * 1.4);
      reason = 'dark';
    } else if (!tiltOk) {
      this.confidence = Math.max(0, this.confidence - dtSec * 1.8);
      reason = 'tilt';
    } else if (!steadyOk) {
      // Slow gentle bleed rather than instant drop once already locked on a surface
      const bleed = this.isLocked ? 0.55 : 0.9;
      this.confidence = Math.max(0, this.confidence - dtSec * bleed);
      reason = 'moving';
    } else {
      // Steady surface in view -> ramps cleanly 0 -> 1 in ~0.55s
      this.confidence = Math.min(1, this.confidence + dtSec * 1.85);
    }

    if (!this.isLocked && this.confidence >= 0.98) {
      this.isLocked = true;
    } else if (this.isLocked && (!lightingOk || (hasGyro && downDot < 0.06) || this.confidence < 0.25)) {
      this.isLocked = false;
    }

    if (this.isLocked) {
      reason = 'ready';
    }

    this.lastResult = {
      ready: this.isLocked,
      confidence: this.confidence,
      reason,
      downDot,
      meanLuma,
      motionDelta,
    };
    return this.lastResult;
  }
}
