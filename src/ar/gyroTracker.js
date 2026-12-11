import * as THREE from 'three';

/**
 * Low-latency 3DoF IMU camera orientation tracker for iOS Safari & Android Chrome.
 * Combines speed-adaptive quaternion SLERP (zero lag during mid/fast phone pans,
 * rock-steady damping at rest) with bounded angular-rate render-sync lead prediction.
 */
export class WorldOrientationTracker {
  constructor(baseSlerpAlpha = 0.34) {
    this.enabled = false;
    this.listening = false;
    this.hasReading = false;
    this.baseSlerpAlpha = baseSlerpAlpha;
    this.permissionDenied = false;

    this.rawQuat = new THREE.Quaternion();
    this.prevRawQuat = new THREE.Quaternion();
    this.smoothedQuat = new THREE.Quaternion();
    this.prevQuat = new THREE.Quaternion();

    this.lastOrientMs = 0;
    this._angAxis = new THREE.Vector3(0, 1, 0);
    this._angSpeedRadSec = 0;

    this._euler = new THREE.Euler();
    this._q0 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X
    this._q1 = new THREE.Quaternion();
    this._dq = new THREE.Quaternion();
    this._leadQuat = new THREE.Quaternion();
    this._delta = new THREE.Quaternion();

    this._onOrientation = this._onOrientation.bind(this);
  }

  /**
   * Must be invoked synchronously inside a user tap handler before any await for iOS Safari.
   */
  requestAndStart() {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return Promise.resolve(false);
    }

    const startListening = () => {
      if (!this.listening) {
        window.addEventListener('deviceorientation', this._onOrientation, { passive: true });
        this.listening = true;
      }
      this.enabled = true;
      return true;
    };

    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        return DeviceOrientationEvent.requestPermission()
          .then((res) => {
            if (res === 'granted') {
              return startListening();
            }
            this.permissionDenied = true;
            return false;
          })
          .catch(() => {
            this.permissionDenied = true;
            return false;
          });
      }
      return Promise.resolve(startListening());
    } catch {
      return Promise.resolve(false);
    }
  }

  _onOrientation(event) {
    if (event.alpha == null || event.beta == null || event.gamma == null) return;
    const orientDeg =
      typeof window !== 'undefined'
        ? window.screen?.orientation?.angle || window.orientation || 0
        : 0;
    this.feedOrientation(event.alpha, event.beta, event.gamma, orientDeg, performance.now());
  }

  feedOrientation(alphaDeg, betaDeg, gammaDeg, orientDeg = 0, nowMs = performance.now()) {
    const alpha = THREE.MathUtils.degToRad(alphaDeg);
    const beta = THREE.MathUtils.degToRad(betaDeg);
    const gamma = THREE.MathUtils.degToRad(gammaDeg);
    const orient = THREE.MathUtils.degToRad(orientDeg);

    // Standard W3C DeviceOrientation -> Three.js camera world quaternion
    this._euler.set(beta, alpha, -gamma, 'YXZ');
    this.rawQuat.setFromEuler(this._euler);
    this.rawQuat.multiply(this._q0);
    this._q1.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -orient);
    this.rawQuat.multiply(this._q1).normalize();

    if (!this.hasReading) {
      this.prevRawQuat.copy(this.rawQuat);
      this.smoothedQuat.copy(this.rawQuat);
      this.prevQuat.copy(this.rawQuat);
      this.lastOrientMs = nowMs;
      this._angSpeedRadSec = 0;
      this.hasReading = true;
      return;
    }

    // Enforce shortest-arc hemisphere relative to current smoothed quaternion
    if (this.smoothedQuat.dot(this.rawQuat) < 0) {
      this.rawQuat.set(-this.rawQuat.x, -this.rawQuat.y, -this.rawQuat.z, -this.rawQuat.w);
    }

    // Track instantaneous camera-local angular velocity for inter-frame lead prediction
    const dtSec = THREE.MathUtils.clamp((nowMs - this.lastOrientMs) * 0.001, 0.004, 0.08);
    this._dq.copy(this.prevRawQuat).invert().multiply(this.rawQuat).normalize();
    if (this._dq.w < 0) {
      this._dq.set(-this._dq.x, -this._dq.y, -this._dq.z, -this._dq.w);
    }
    const dqSin = Math.hypot(this._dq.x, this._dq.y, this._dq.z);
    const dqAngle = 2 * Math.atan2(dqSin, this._dq.w);
    const instSpeed = dqAngle / dtSec;

    if (dqSin > 1e-5 && instSpeed < 12.0) {
      this._angAxis.set(this._dq.x / dqSin, this._dq.y / dqSin, this._dq.z / dqSin).normalize();
      this._angSpeedRadSec = this._angSpeedRadSec * 0.45 + instSpeed * 0.55;
    } else if (instSpeed < 0.05) {
      this._angSpeedRadSec *= 0.5;
    }
    this.prevRawQuat.copy(this.rawQuat);
    this.lastOrientMs = nowMs;

    // Speed-adaptive SLERP: rock steady at rest, zero lag on medium & fast phone turns
    const stepDot = Math.min(1, Math.abs(this.smoothedQuat.dot(this.rawQuat)));
    const stepAngle = 2 * Math.acos(stepDot);
    const adaptiveAlpha =
      stepAngle < 0.004
        ? this.baseSlerpAlpha
        : THREE.MathUtils.clamp(this.baseSlerpAlpha + stepAngle * 14.5, this.baseSlerpAlpha, 0.96);

    this.smoothedQuat.slerp(this.rawQuat, adaptiveAlpha).normalize();
  }

  getCameraQuaternion(out = new THREE.Quaternion(), nowMs = performance.now()) {
    if (!this.hasReading || this._angSpeedRadSec < 0.08) {
      return out.copy(this.smoothedQuat);
    }
    // Compensate OS fusion + render pipeline latency (bounded strictly to <= 24ms / 0.045 rad)
    const sinceOrientSec = Math.max(0, (nowMs - this.lastOrientMs) * 0.001);
    const leadSec = THREE.MathUtils.clamp(sinceOrientSec + 0.008, 0, 0.024);
    const predAngle = Math.min(0.045, this._angSpeedRadSec * leadSec);
    this._leadQuat.setFromAxisAngle(this._angAxis, predAngle);
    return out.copy(this.smoothedQuat).multiply(this._leadQuat).normalize();
  }

  syncBaseline() {
    if (this.hasReading) {
      this.prevQuat.copy(this.smoothedQuat);
    }
  }

  consumeDeltaQuaternion() {
    if (!this.enabled || !this.hasReading) return null;
    this._delta.copy(this.prevQuat).invert().multiply(this.smoothedQuat).invert();
    this.prevQuat.copy(this.smoothedQuat);
    const angle = 2 * Math.acos(Math.min(1, Math.abs(this._delta.w)));
    if (angle > 0.35) return null;
    return this._delta;
  }

  dispose() {
    if (this.listening && typeof window !== 'undefined') {
      window.removeEventListener('deviceorientation', this._onOrientation);
    }
    this.listening = false;
    this.enabled = false;
    this.hasReading = false;
  }
}

export { WorldOrientationTracker as GyroDropoutSmoother };
