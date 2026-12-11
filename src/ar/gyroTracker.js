import * as THREE from 'three';

/**
 * Shake-stabilized 3DoF IMU camera orientation tracker for iOS Safari & Android Chrome.
 * - Filters hand tremor and high-frequency shake reversals without overshoot
 * - Keeps fast directional pans crisp via speed-adaptive SLERP + bounded forward lead
 */
export class WorldOrientationTracker {
  constructor(baseSlerpAlpha = 0.28) {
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
    this._prevAngAxis = new THREE.Vector3(0, 1, 0);
    this._hasPrevAxis = false;
    this._angSpeedRadSec = 0;
    this._shakeScore = 0; // 0 = calm/directional pan, 1 = rapid back-and-forth shake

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
      this._shakeScore = 0;
      this._hasPrevAxis = false;
      this.hasReading = true;
      return;
    }

    if (this.smoothedQuat.dot(this.rawQuat) < 0) {
      this.rawQuat.set(-this.rawQuat.x, -this.rawQuat.y, -this.rawQuat.z, -this.rawQuat.w);
    }

    const dtSec = THREE.MathUtils.clamp((nowMs - this.lastOrientMs) * 0.001, 0.004, 0.08);
    this._dq.copy(this.prevRawQuat).invert().multiply(this.rawQuat).normalize();
    if (this._dq.w < 0) {
      this._dq.set(-this._dq.x, -this._dq.y, -this._dq.z, -this._dq.w);
    }
    const dqSin = Math.hypot(this._dq.x, this._dq.y, this._dq.z);
    const dqAngle = 2 * Math.atan2(dqSin, this._dq.w);
    const instSpeed = dqAngle / dtSec;

    if (dqSin > 1e-4 && instSpeed < 12.0) {
      const invSin = 1 / dqSin;
      const ax = this._dq.x * invSin;
      const ay = this._dq.y * invSin;
      const az = this._dq.z * invSin;

      if (this._hasPrevAxis && dqAngle > 0.003) {
        const align =
          ax * this._prevAngAxis.x + ay * this._prevAngAxis.y + az * this._prevAngAxis.z;
        if (align < 0.25 && instSpeed > 0.45) {
          // Rapid direction reversal -> phone is shaking back-and-forth; raise damping
          this._shakeScore = Math.min(1, this._shakeScore + 0.48);
        } else {
          this._shakeScore = Math.max(0, this._shakeScore - 0.14);
        }
      }

      this._prevAngAxis.set(ax, ay, az);
      this._hasPrevAxis = true;
      this._angAxis.set(ax, ay, az);
      this._angSpeedRadSec = this._angSpeedRadSec * 0.45 + instSpeed * 0.55;
    } else {
      this._angSpeedRadSec *= 0.45;
      this._shakeScore = Math.max(0, this._shakeScore - 0.1);
    }

    this.prevRawQuat.copy(this.rawQuat);
    this.lastOrientMs = nowMs;

    const stepDot = Math.min(1, Math.abs(this.smoothedQuat.dot(this.rawQuat)));
    const stepAngle = 2 * Math.acos(stepDot);

    let adaptiveAlpha;
    if (this._shakeScore > 0.35) {
      // During oscillatory shaking, absorb jitter strongly instead of vibrating the model
      adaptiveAlpha = THREE.MathUtils.clamp(0.28 + stepAngle * 4.5, 0.26, 0.58);
    } else if (stepAngle < 0.0028) {
      // Micro hand-tremor deadband smoothing when holding steady
      adaptiveAlpha = this.baseSlerpAlpha * 0.72;
    } else {
      adaptiveAlpha = THREE.MathUtils.clamp(
        this.baseSlerpAlpha + stepAngle * 14.5,
        this.baseSlerpAlpha,
        0.95
      );
    }

    this.smoothedQuat.slerp(this.rawQuat, adaptiveAlpha).normalize();
  }

  getCameraQuaternion(out = new THREE.Quaternion(), nowMs = performance.now()) {
    // Only apply forward lead on smooth directional pans (never during oscillatory shakes!)
    if (!this.hasReading || this._angSpeedRadSec < 0.12 || this._shakeScore > 0.25) {
      return out.copy(this.smoothedQuat);
    }
    const sinceOrientSec = Math.max(0, (nowMs - this.lastOrientMs) * 0.001);
    const leadSec = THREE.MathUtils.clamp(sinceOrientSec + 0.008, 0, 0.02);
    const predAngle = Math.min(0.042, this._angSpeedRadSec * leadSec);
    this._leadQuat.setFromAxisAngle(this._angAxis, predAngle);
    return out.copy(this.smoothedQuat).multiply(this._leadQuat).normalize();
  }

  getAngularSpeed() {
    return this._angSpeedRadSec;
  }

  isShaking() {
    return this._shakeScore > 0.35 || this._angSpeedRadSec > 2.2;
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
