import * as THREE from 'three';

/**
 * Lightweight 64x48 block-matching visual camera rotation tracker.
 * Used automatically ONLY as a fallback when IMU DeviceOrientation readings are
 * unavailable (e.g. gyroless budget Android phones or denied iOS motion permission).
 */
export class VisualMotionTracker {
  constructor() {
    this.w = 64;
    this.h = 48;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });

    this.prevLuma = null;
    this.currLuma = new Uint8Array(this.w * this.h);
    this.yawRad = 0;
    this.pitchRad = 0;
    this.quat = new THREE.Quaternion();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this.lastSampleMs = 0;
  }

  reset() {
    this.prevLuma = null;
    this.yawRad = 0;
    this.pitchRad = 0;
    this.quat.identity();
    this.lastSampleMs = 0;
  }

  updateFromVideo(videoEl, fovDeg = 62, nowMs = performance.now()) {
    if (!videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) return this.quat;
    if (nowMs - this.lastSampleMs < 32) return this.quat; // ~30Hz cap (<0.3ms CPU)
    this.lastSampleMs = nowMs;

    this.ctx.drawImage(videoEl, 0, 0, this.w, this.h);
    const rgba = this.ctx.getImageData(0, 0, this.w, this.h).data;

    for (let i = 0, p = 0; i < this.currLuma.length; i++, p += 4) {
      this.currLuma[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }

    if (!this.prevLuma) {
      this.prevLuma = new Uint8Array(this.currLuma);
      return this.quat;
    }

    // Coarse global shift via 3x3 sparse SAD blocks
    const blockRadius = 4;
    const search = 6;
    const centers = [
      [18, 14], [32, 14], [46, 14],
      [18, 24], [32, 24], [46, 24],
      [18, 34], [32, 34], [46, 34],
    ];

    let sumDx = 0;
    let sumDy = 0;
    let validBlocks = 0;

    for (const [cx, cy] of centers) {
      let bestDx = 0;
      let bestDy = 0;
      let bestSad = Infinity;
      let zeroSad = 0;

      for (let dy = -search; dy <= search; dy += 2) {
        for (let dx = -search; dx <= search; dx += 2) {
          let sad = 0;
          for (let by = -blockRadius; by <= blockRadius; by += 2) {
            const y1 = cy + by;
            const y2 = y1 + dy;
            const row1 = y1 * this.w;
            const row2 = y2 * this.w;
            for (let bx = -blockRadius; bx <= blockRadius; bx += 2) {
              const x1 = cx + bx;
              const x2 = x1 + dx;
              sad += Math.abs(this.prevLuma[row1 + x1] - this.currLuma[row2 + x2]);
            }
          }
          if (dx === 0 && dy === 0) zeroSad = sad;
          if (sad < bestSad) {
            bestSad = sad;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }

      // Accept block only if texture contrast exists
      if (zeroSad - bestSad > 45 || bestSad < zeroSad * 0.92) {
        sumDx += bestDx;
        sumDy += bestDy;
        validBlocks += 1;
      }
    }

    this.prevLuma.set(this.currLuma);

    if (validBlocks >= 3) {
      const avgDx = sumDx / validBlocks;
      const avgDy = sumDy / validBlocks;
      const focalPx = (this.h * 0.5) / Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
      // Image shifts right (+dx) when camera turns left (+yaw)
      const dYaw = Math.atan2(avgDx, focalPx);
      const dPitch = Math.atan2(-avgDy, focalPx);
      if (Math.abs(dYaw) < 0.25 && Math.abs(dPitch) < 0.25) {
        this.yawRad += dYaw;
        this.pitchRad = Math.max(-1.45, Math.min(1.45, this.pitchRad + dPitch));
        this._euler.set(this.pitchRad, this.yawRad, 0, 'YXZ');
        this.quat.setFromEuler(this._euler);
      }
    }

    return this.quat;
  }
}
