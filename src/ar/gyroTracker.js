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
    this._onMotion = this._onMotion.bind(this);
    this.motionListening = false;
    this.hasLinearAccel = false;
    this.lastMotionMs = 0;
    this._linAccelVec = new THREE.Vector3();
    this._linVelWorld = new THREE.Vector3();
    this._linSpeedMps = 0;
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
      if ('DeviceMotionEvent' in window && !this.motionListening) {
        window.addEventListener('devicemotion', this._onMotion, { passive: true });
        this.motionListening = true;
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

  _onMotion(event) {
    const acc = event?.acceleration;
    if (!acc || acc.x == null || acc.y == null || acc.z == null) return;
    if (!Number.isFinite(acc.x) || !Number.isFinite(acc.y) || !Number.isFinite(acc.z)) return;
    this.feedLinearAcceleration(acc.x, acc.y, acc.z, performance.now());
  }

  /**
   * Short-window high-passed linear speed estimator from gravity-free DeviceMotion acceleration (m/s^2).
   * Rapidly decays toward 0 to prevent double-integration drift while still exposing genuine translation bursts.
   */
  feedLinearAcceleration(ax, ay, az, nowMs = performance.now()) {
    const dtSec = this.lastMotionMs > 0
      ? THREE.MathUtils.clamp((nowMs - this.lastMotionMs) * 0.001, 0.005, 0.06)
      : 0.016;
    this.lastMotionMs = nowMs;
    this.hasLinearAccel = true;

    const mag = Math.hypot(ax, ay, az);
    // Reject accelerometer sensor noise below deadband or violent shaking impacts
    if (mag < 0.22 || mag > 14.0 || this.isShaking()) {
      this._linVelWorld.multiplyScalar(0.78);
    } else {
      const scale = (mag - 0.22) / mag;
      this._linAccelVec.set(ax * scale, ay * scale, az * scale);
      if (this.hasReading) {
        this._linAccelVec.applyQuaternion(this.smoothedQuat);
      }
      this._linVelWorld.multiplyScalar(0.88);
      this._linVelWorld.addScaledVector(this._linAccelVec, dtSec);
      if (this._linVelWorld.length() > 1.4) {
        this._linVelWorld.setLength(1.4);
      }
    }
    this._linSpeedMps = this._linSpeedMps * 0.65 + this._linVelWorld.length() * 0.35;
  }

  getLinearMotionEstimate(nowMs = performance.now()) {
    if (!this.hasLinearAccel || nowMs - this.lastMotionMs > 250) {
      return { valid: false, speedMps: 0 };
    }
    return {
      valid: !this.isShaking() && this._linSpeedMps > 0.04,
      speedMps: this._linSpeedMps,
    };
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
      adaptiveAlpha = THREE.MathUtils.clamp(0.08 + stepAngle * 2.0, 0.07, 0.20);
    } else if (stepAngle < 0.0022 && this._angSpeedRadSec < 0.14) {
      // Lock micro MEMS sensor noise down when holding phone dead still
      adaptiveAlpha = 0.012;
    } else if (stepAngle < 0.0065 && this._angSpeedRadSec < 0.22) {
      // Strong tremor smoothing band when steady in hand
      adaptiveAlpha = 0.032;
    } else {
      adaptiveAlpha = THREE.MathUtils.clamp(
        this.baseSlerpAlpha + stepAngle * 14.5,
        this.baseSlerpAlpha,
        0.92
      );
    }

    // The tuning above assumes 60 Hz. Preserve its time response on devices
    // that deliver orientation events at 30, 90, or 120 Hz.
    const sampleAlpha = 1 - Math.pow(1 - adaptiveAlpha, dtSec * 60);
    this.smoothedQuat.slerp(this.rawQuat, sampleAlpha).normalize();
  }

  getCameraQuaternion(out = new THREE.Quaternion(), nowMs = performance.now()) {
    // Only apply forward lead on smooth fast directional pans (never during still hold or tremor)
    if (!this.hasReading || this._angSpeedRadSec < 0.42 || this._shakeScore > 0.25) {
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
    if (this.motionListening && typeof window !== 'undefined') {
      window.removeEventListener('devicemotion', this._onMotion);
    }
    this.listening = false;
    this.motionListening = false;
    this.hasLinearAccel = false;
    this.enabled = false;
    this.hasReading = false;
  }
}

export { WorldOrientationTracker as GyroDropoutSmoother };
