import * as THREE from 'three';

/**
 * Smooth 3DoF IMU camera orientation tracker for iOS Safari & Android Chrome.
 * Maps DeviceOrientation (alpha, beta, gamma) + screen orientation into Three.js
 * world-space camera quaternions with shortest-arc SLERP smoothing.
 */
export class WorldOrientationTracker {
  constructor(slerpAlpha = 0.35) {
    this.enabled = false;
    this.listening = false;
    this.hasReading = false;
    this.slerpAlpha = slerpAlpha;
    this.permissionDenied = false;

    this.rawQuat = new THREE.Quaternion();
    this.smoothedQuat = new THREE.Quaternion();
    this.prevQuat = new THREE.Quaternion();

    this._euler = new THREE.Euler();
    this._q0 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X
    this._q1 = new THREE.Quaternion();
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
    const alpha = THREE.MathUtils.degToRad(event.alpha);
    const beta = THREE.MathUtils.degToRad(event.beta);
    const gamma = THREE.MathUtils.degToRad(event.gamma);
    const orient = THREE.MathUtils.degToRad(window.screen?.orientation?.angle || window.orientation || 0);

    // Standard W3C DeviceOrientation -> Three.js camera world quaternion
    this._euler.set(beta, alpha, -gamma, 'YXZ');
    this.rawQuat.setFromEuler(this._euler);
    this.rawQuat.multiply(this._q0);
    this._q1.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -orient);
    this.rawQuat.multiply(this._q1).normalize();

    if (!this.hasReading) {
      this.smoothedQuat.copy(this.rawQuat);
      this.prevQuat.copy(this.rawQuat);
      this.hasReading = true;
    } else {
      if (this.smoothedQuat.dot(this.rawQuat) < 0) {
        this.rawQuat.set(-this.rawQuat.x, -this.rawQuat.y, -this.rawQuat.z, -this.rawQuat.w);
      }
      this.smoothedQuat.slerp(this.rawQuat, this.slerpAlpha).normalize();
    }
  }

  getCameraQuaternion(out = new THREE.Quaternion()) {
    return out.copy(this.smoothedQuat);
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
    if (angle > 0.25) return null;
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

// Keep alias export for backwards compatibility
export { WorldOrientationTracker as GyroDropoutSmoother };
