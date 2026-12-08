import * as THREE from 'three';

/**
 * Optional DeviceOrientation helper used ONLY to smooth brief QR detection dropouts.
 * Never acts as a primary tracker.
 */
export class GyroDropoutSmoother {
  constructor() {
    this.enabled = false;
    this.listening = false;
    this.currentQuat = new THREE.Quaternion();
    this.prevQuat = new THREE.Quaternion();
    this.hasReading = false;

    this._euler = new THREE.Euler();
    this._q0 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)); // -PI/2 around X
    this._q1 = new THREE.Quaternion();
    this._delta = new THREE.Quaternion();

    this._onOrientation = this._onOrientation.bind(this);
  }

  async requestAndStart() {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return false;
    }
    try {
      if (typeof DeviceOrientationEvent.requestPermission === 'function') {
        const res = await DeviceOrientationEvent.requestPermission();
        if (res !== 'granted') return false;
      }
      if (!this.listening) {
        window.addEventListener('deviceorientation', this._onOrientation, { passive: true });
        this.listening = true;
      }
      this.enabled = true;
      return true;
    } catch {
      return false;
    }
  }

  _onOrientation(event) {
    if (event.alpha == null || event.beta == null || event.gamma == null) return;
    const alpha = THREE.MathUtils.degToRad(event.alpha);
    const beta = THREE.MathUtils.degToRad(event.beta);
    const gamma = THREE.MathUtils.degToRad(event.gamma);
    const orient = THREE.MathUtils.degToRad(window.screen?.orientation?.angle || window.orientation || 0);

    // Standard W3C DeviceOrientation -> Three.js camera quaternion
    this._euler.set(beta, alpha, -gamma, 'YXZ');
    this.currentQuat.setFromEuler(this._euler);
    this.currentQuat.multiply(this._q0);
    this._q1.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -orient);
    this.currentQuat.multiply(this._q1);

    if (!this.hasReading) {
      this.prevQuat.copy(this.currentQuat);
      this.hasReading = true;
    }
  }

  /**
   * Call on every valid QR pose frame to sync baseline without applying gyro delta.
   */
  syncBaseline() {
    if (this.hasReading) {
      this.prevQuat.copy(this.currentQuat);
    }
  }

  /**
   * Returns small camera-space delta rotation since last frame during dropouts.
   */
  consumeDeltaQuaternion() {
    if (!this.enabled || !this.hasReading) return null;
    // Relative camera rotation from prev -> current: delta = current * inv(prev)
    // Because world object rotates opposite to camera rotation: objDelta = inv(delta)
    this._delta.copy(this.prevQuat).invert().multiply(this.currentQuat).invert();
    this.prevQuat.copy(this.currentQuat);

    // Clamp suspicious sensor spikes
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
