import * as THREE from 'three';

/**
 * 1D One-Euro adaptive low-pass filter (Casiez et al., CHI 2012).
 * Minimizes jitter at rest while eliminating lag during rapid movement.
 */
export class OneEuroFilter {
  constructor(minCutoff = 1.4, beta = 18.0, dCutoff = 1.0) {
    this.minCutoff = minCutoff;
    this.beta = beta;
    this.dCutoff = dCutoff;
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  static alpha(cutoff, dt) {
    const tau = 1.0 / (2.0 * Math.PI * Math.max(cutoff, 1e-4));
    return 1.0 / (1.0 + tau / Math.max(dt, 1e-4));
  }

  reset() {
    this.xPrev = null;
    this.dxPrev = 0;
    this.tPrev = null;
  }

  filter(tSec, x) {
    if (this.tPrev === null || this.xPrev === null) {
      this.xPrev = x;
      this.dxPrev = 0;
      this.tPrev = tSec;
      return x;
    }

    const dt = Math.max(tSec - this.tPrev, 1e-4);
    this.tPrev = tSec;

    const dx = (x - this.xPrev) / dt;
    const aD = OneEuroFilter.alpha(this.dCutoff, dt);
    const edx = aD * dx + (1.0 - aD) * this.dxPrev;
    this.dxPrev = edx;

    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    const aX = OneEuroFilter.alpha(cutoff, dt);
    const xHat = aX * x + (1.0 - aX) * this.xPrev;
    this.xPrev = xHat;
    return xHat;
  }
}

/**
 * 3D One-Euro filter for Vector3 positions.
 */
export class OneEuroFilter3D {
  constructor(minCutoff = 1.4, beta = 18.0, dCutoff = 1.0) {
    this.fx = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fy = new OneEuroFilter(minCutoff, beta, dCutoff);
    this.fz = new OneEuroFilter(minCutoff, beta, dCutoff);
  }

  setParams(minCutoff, beta, dCutoff) {
    for (const f of [this.fx, this.fy, this.fz]) {
      f.minCutoff = minCutoff;
      f.beta = beta;
      f.dCutoff = dCutoff;
    }
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }

  filter(tSec, vec, out = new THREE.Vector3()) {
    out.set(
      this.fx.filter(tSec, vec.x),
      this.fy.filter(tSec, vec.y),
      this.fz.filter(tSec, vec.z)
    );
    return out;
  }
}

/**
 * Combines One-Euro 3D position smoothing, shortest-arc adaptive Quaternion SLERP,
 * outlier rejection, and short-dropout velocity/gyro prediction.
 */
export class PoseSmoother {
  constructor(options = {}) {
    const {
      minCutoff = 0.85,
      beta = 14.0,
      dCutoff = 1.0,
      slerpAlpha = 0.16,
      maxJumpMeters = 0.36,
    } = options;

    this.baseMinCutoff = minCutoff;
    this.posFilter = new OneEuroFilter3D(minCutoff, beta, dCutoff);
    this.baseSlerpAlpha = slerpAlpha;
    this.maxJumpMeters = maxJumpMeters;

    this.hasPose = false;
    this.position = new THREE.Vector3();
    this.quaternion = new THREE.Quaternion();
    this.velocity = new THREE.Vector3();
    this.lastDetectMs = 0;
    this.lastUpdateMs = 0;
    this.outlierCount = 0;

    this._tmpPos = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this._prevFilteredPos = new THREE.Vector3();
  }

  reset() {
    this.posFilter.reset();
    this.hasPose = false;
    this.velocity.set(0, 0, 0);
    this.outlierCount = 0;
  }

  /**
   * Update smoother with a newly measured 6DoF pose in Three.js camera coordinates.
   */
  update(nowMs, rawPos, rawQuat) {
    const tSec = nowMs * 0.001;

    if (!this.hasPose) {
      this.posFilter.reset();
      this.posFilter.filter(tSec, rawPos, this.position);
      this.quaternion.copy(rawQuat).normalize();
      this._prevFilteredPos.copy(this.position);
      this.velocity.set(0, 0, 0);
      this.hasPose = true;
      this.lastDetectMs = nowMs;
      this.lastUpdateMs = nowMs;
      this.outlierCount = 0;
      return { position: this.position, quaternion: this.quaternion, accepted: true };
    }

    // Single-frame jump guard: require 2 consecutive large jumps before teleporting
    const jumpDist = rawPos.distanceTo(this.position);
    const dtSinceDetect = Math.max((nowMs - this.lastDetectMs) * 0.001, 0.001);
    if (dtSinceDetect < 0.25 && jumpDist > this.maxJumpMeters && this.outlierCount < 1) {
      this.outlierCount += 1;
      return { position: this.position, quaternion: this.quaternion, accepted: false };
    }
    this.outlierCount = 0;

    // Stationary micro-jitter damping: soften minCutoff when motion < 1.5mm
    const microCutoff = jumpDist < 0.0015 ? this.baseMinCutoff * 0.48 : this.baseMinCutoff;
    this.posFilter.fx.minCutoff = microCutoff;
    this.posFilter.fy.minCutoff = microCutoff;
    this.posFilter.fz.minCutoff = microCutoff;

    this._prevFilteredPos.copy(this.position);
    this.posFilter.filter(tSec, rawPos, this.position);

    // Track damped velocity for smooth short-dropout prediction
    const instVel = this._tmpPos.copy(this.position).sub(this._prevFilteredPos).divideScalar(dtSinceDetect);
    const speed = instVel.length();
    if (speed > 1.4) {
      instVel.multiplyScalar(1.4 / speed);
    }
    this.velocity.lerp(instVel, 0.35);

    // Shortest-path quaternion SLERP with stationary deadband & fast turn boost
    this._tmpQuat.copy(rawQuat).normalize();
    if (this.quaternion.dot(this._tmpQuat) < 0) {
      this._tmpQuat.set(-this._tmpQuat.x, -this._tmpQuat.y, -this._tmpQuat.z, -this._tmpQuat.w);
    }
    const dot = Math.min(1, Math.max(-1, this.quaternion.dot(this._tmpQuat)));
    const angle = 2.0 * Math.acos(Math.abs(dot));
    const adaptiveAlpha =
      angle < 0.012
        ? this.baseSlerpAlpha * 0.45
        : Math.min(0.82, Math.max(this.baseSlerpAlpha, this.baseSlerpAlpha + angle * 0.65));
    this.quaternion.slerp(this._tmpQuat, adaptiveAlpha).normalize();

    this.lastDetectMs = nowMs;
    this.lastUpdateMs = nowMs;
    return { position: this.position, quaternion: this.quaternion, accepted: true };
  }

  /**
   * Predict pose during brief detection dropouts using damped linear velocity
   * and optional incremental gyroscope rotation delta.
   */
  predict(nowMs, gyroDeltaQuat = null) {
    if (!this.hasPose) return null;

    const dt = Math.min(Math.max((nowMs - this.lastUpdateMs) * 0.001, 0), 0.05);
    const dropoutSec = Math.max((nowMs - this.lastDetectMs) * 0.001, 0);
    this.lastUpdateMs = nowMs;

    if (dt > 0) {
      const decay = Math.exp(-5.0 * dropoutSec);
      this.position.addScaledVector(this.velocity, dt * decay);
      this.velocity.multiplyScalar(decay);
    }

    if (gyroDeltaQuat) {
      this.quaternion.premultiply(gyroDeltaQuat).normalize();
    }

    return { position: this.position, quaternion: this.quaternion };
  }
}
