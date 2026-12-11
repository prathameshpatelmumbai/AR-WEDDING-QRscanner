import * as THREE from 'three';

/**
 * Compute median of a numeric array without mutating input.
 */
function medianOf(arr) {
  if (!arr.length) return 0;
  const sorted = arr.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
}

/**
 * 2-Level Coarse-to-Fine Pyramidal Sub-Pixel Optical Tracker & Visual-Inertial Odometry (VIO).
 * - Fine pyramid level (~160px max dim, aspect-locked to camera) + 2x2 coarse level (~80px)
 * - Shi-Tomasi gradient patch selection + Zero-Mean SAD (exposure invariant) + parabolic sub-pixel fit
 * - When IMU gyro is present: de-rotates expected optical flow using exact quaternion projection
 *   to recover real 3DoF camera translation (lateral/vertical/depth shifts) on mid/fast motions
 * - When IMU gyro is unavailable: tracks fast rotations up to ~450 deg/sec with fixed pitch sign
 */
export class VisualMotionTracker {
  constructor() {
    this.w = 90;
    this.h = 160;
    this.cw = 45;
    this.ch = 80;

    this.canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.ctx = this.canvas ? this.canvas.getContext('2d', { willReadFrequently: true }) : null;
    if (this.canvas) {
      this.canvas.width = this.w;
      this.canvas.height = this.h;
    }

    this.prevLuma = null;
    this.currLuma = new Uint8Array(this.w * this.h);
    this.prevCoarse = null;
    this.currCoarse = new Uint8Array(this.cw * this.ch);

    this.prevGyroQuat = null;
    this.yawRad = 0;
    this.pitchRad = 0;
    this.quat = new THREE.Quaternion();
    this.cameraWorldPos = new THREE.Vector3(0, 0, 0);
    this.maxWorkspaceRadius = 0.75;

    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._dq = new THREE.Quaternion();
    this._vec = new THREE.Vector3();
    this._dPosCam = new THREE.Vector3();
    this.lastSampleMs = 0;
  }

  _configureResolution(videoW, videoH) {
    const maxDim = 160;
    const scale = maxDim / Math.max(videoW, videoH);
    const nw = Math.max(64, Math.round((videoW * scale) / 2) * 2);
    const nh = Math.max(64, Math.round((videoH * scale) / 2) * 2);
    if (nw === this.w && nh === this.h && this.currLuma.length === nw * nh) return;

    this.w = nw;
    this.h = nh;
    this.cw = nw >> 1;
    this.ch = nh >> 1;
    if (this.canvas) {
      this.canvas.width = this.w;
      this.canvas.height = this.h;
    }
    this.prevLuma = null;
    this.prevCoarse = null;
    this.currLuma = new Uint8Array(this.w * this.h);
    this.currCoarse = new Uint8Array(this.cw * this.ch);
  }

  _downsample2x2(fine, coarse) {
    const fw = this.w;
    const cw = this.cw;
    const ch = this.ch;
    for (let cy = 0; cy < ch; cy++) {
      const r0 = (cy * 2) * fw;
      const r1 = r0 + fw;
      const crow = cy * cw;
      for (let cx = 0; cx < cw; cx++) {
        const fx = cx * 2;
        coarse[crow + cx] = (fine[r0 + fx] + fine[r0 + fx + 1] + fine[r1 + fx] + fine[r1 + fx + 1]) >> 2;
      }
    }
  }

  _selectGridFeatures(luma, w, h, searchCoarseX, searchCoarseY) {
    const marginX = Math.max(12, searchCoarseX * 2 + 5);
    const marginY = Math.max(14, searchCoarseY * 2 + 5);
    const usableW = w - marginX * 2;
    const usableH = h - marginY * 2;
    if (usableW < 16 || usableH < 16) return [];

    const cols = 4;
    const rows = 4;
    const cellW = usableW / cols;
    const cellH = usableH / rows;
    const features = [];

    for (let gy = 0; gy < rows; gy++) {
      for (let gx = 0; gx < cols; gx++) {
        const xStart = Math.floor(marginX + gx * cellW);
        const yStart = Math.floor(marginY + gy * cellH);
        const xEnd = Math.min(w - marginX, Math.ceil(xStart + cellW));
        const yEnd = Math.min(h - marginY, Math.ceil(yStart + cellH));

        let bestX = Math.floor((xStart + xEnd) * 0.5);
        let bestY = Math.floor((yStart + yEnd) * 0.5);
        let bestScore = 0;

        for (let y = yStart + 1; y < yEnd - 1; y += 2) {
          const row = y * w;
          for (let x = xStart + 1; x < xEnd - 1; x += 2) {
            const dx = Math.abs(luma[row + x + 1] - luma[row + x - 1]);
            const dy = Math.abs(luma[(y + 1) * w + x] - luma[(y - 1) * w + x]);
            // Corner-like score blends total gradient + min axis edge
            const score = dx + dy + Math.min(dx, dy);
            if (score > bestScore) {
              bestScore = score;
              bestX = x;
              bestY = y;
            }
          }
        }

        if (bestScore >= 16) {
          features.push([bestX, bestY]);
        }
      }
    }

    return features;
  }

  _patchMean(img, w, cx, cy, r) {
    let sum = 0;
    let cnt = 0;
    for (let by = -r; by <= r; by++) {
      const row = (cy + by) * w;
      for (let bx = -r; bx <= r; bx++) {
        sum += img[row + cx + bx];
        cnt++;
      }
    }
    return sum / cnt;
  }

  _zsad(prev, curr, w, cx, cy, dx, dy, r, meanP) {
    const mx2 = cx + dx;
    const my2 = cy + dy;
    let sumC = 0;
    const cnt = (2 * r + 1) * (2 * r + 1);
    for (let by = -r; by <= r; by++) {
      const row2 = (my2 + by) * w;
      for (let bx = -r; bx <= r; bx++) {
        sumC += curr[row2 + mx2 + bx];
      }
    }
    const meanC = sumC / cnt;
    const meanDiff = meanP - meanC;

    let sad = 0;
    for (let by = -r; by <= r; by++) {
      const row1 = (cy + by) * w;
      const row2 = (my2 + by) * w;
      for (let bx = -r; bx <= r; bx++) {
        sad += Math.abs(prev[row1 + cx + bx] - curr[row2 + mx2 + bx] - meanDiff);
      }
    }
    return sad;
  }

  _matchFeaturesPyramid() {
    const w = this.w;
    const h = this.h;
    const cw = this.cw;
    const ch = this.ch;

    const scx = Math.min(9, Math.max(4, Math.floor((w - 28) / 4)));
    const scy = Math.min(10, Math.max(4, Math.floor((h - 32) / 4)));

    const features = this._selectGridFeatures(this.prevLuma, w, h, scx, scy);
    if (features.length < 3) return [];

    const matched = [];
    const prevC = this.prevCoarse;
    const currC = this.currCoarse;
    const prevF = this.prevLuma;
    const currF = this.currLuma;

    for (const [fx0, fy0] of features) {
      const cx0 = fx0 >> 1;
      const cy0 = fy0 >> 1;

      // Level 1: Coarse search (-sc..+sc)
      let bestCx = 0;
      let bestCy = 0;
      let bestCSad = Infinity;

      for (let dcy = -scy; dcy <= scy; dcy += 2) {
        for (let dcx = -scx; dcx <= scx; dcx += 2) {
          let sad = 0;
          for (let by = -1; by <= 1; by++) {
            const r1 = (cy0 + by) * cw;
            const r2 = (cy0 + dcy + by) * cw;
            for (let bx = -1; bx <= 1; bx++) {
              sad += Math.abs(prevC[r1 + cx0 + bx] - currC[r2 + cx0 + dcx + bx]);
            }
          }
          if (sad < bestCSad) {
            bestCSad = sad;
            bestCx = dcx;
            bestCy = dcy;
          }
        }
      }

      // Coarse +/-1 refinement
      const baseCx = bestCx;
      const baseCy = bestCy;
      for (let oy = -1; oy <= 1; oy++) {
        for (let ox = -1; ox <= 1; ox++) {
          const dcx = Math.max(-scx, Math.min(scx, baseCx + ox));
          const dcy = Math.max(-scy, Math.min(scy, baseCy + oy));
          let sad = 0;
          for (let by = -1; by <= 1; by++) {
            const r1 = (cy0 + by) * cw;
            const r2 = (cy0 + dcy + by) * cw;
            for (let bx = -1; bx <= 1; bx++) {
              sad += Math.abs(prevC[r1 + cx0 + bx] - currC[r2 + cx0 + dcx + bx]);
            }
          }
          if (sad < bestCSad) {
            bestCSad = sad;
            bestCx = dcx;
            bestCy = dcy;
          }
        }
      }

      // Level 2: Fine ZSAD (7x7 patch around 2*coarseBest)
      const fSeedX = bestCx * 2;
      const fSeedY = bestCy * 2;
      const rFine = 3;
      const meanP = this._patchMean(prevF, w, fx0, fy0, rFine);
      const maxFx = w - rFine - 2 - fx0;
      const minFx = rFine + 1 - fx0;
      const maxFy = h - rFine - 2 - fy0;
      const minFy = rFine + 1 - fy0;

      let bestDx = fSeedX;
      let bestDy = fSeedY;
      let bestCost = Infinity;
      const gridCosts = new Float32Array(25);

      let gi = 0;
      for (let oy = -2; oy <= 2; oy++) {
        for (let ox = -2; ox <= 2; ox++) {
          const dx = Math.max(minFx, Math.min(maxFx, fSeedX + ox));
          const dy = Math.max(minFy, Math.min(maxFy, fSeedY + oy));
          const cost = this._zsad(prevF, currF, w, fx0, fy0, dx, dy, rFine, meanP);
          gridCosts[gi++] = cost;
          if (cost < bestCost) {
            bestCost = cost;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }

      // Distinctness check against surrounding ring costs (accepts stationary 0,0 OR moving)
      const outerRingAvg =
        (gridCosts[0] + gridCosts[4] + gridCosts[20] + gridCosts[24]) * 0.25;
      if (bestCost > outerRingAvg * 0.86 && outerRingAvg - bestCost < 90) {
        continue;
      }

      // Sub-pixel 1D parabolic refinement
      let subX = 0;
      let subY = 0;
      if (bestDx - 1 >= minFx && bestDx + 1 <= maxFx) {
        const sL = this._zsad(prevF, currF, w, fx0, fy0, bestDx - 1, bestDy, rFine, meanP);
        const sR = this._zsad(prevF, currF, w, fx0, fy0, bestDx + 1, bestDy, rFine, meanP);
        const denomX = 2 * (sL - 2 * bestCost + sR);
        if (denomX > 1) subX = THREE.MathUtils.clamp((sL - sR) / denomX, -0.5, 0.5);
      }
      if (bestDy - 1 >= minFy && bestDy + 1 <= maxFy) {
        const sU = this._zsad(prevF, currF, w, fx0, fy0, bestDx, bestDy - 1, rFine, meanP);
        const sD = this._zsad(prevF, currF, w, fx0, fy0, bestDx, bestDy + 1, rFine, meanP);
        const denomY = 2 * (sU - 2 * bestCost + sD);
        if (denomY > 1) subY = THREE.MathUtils.clamp((sU - sD) / denomY, -0.5, 0.5);
      }

      matched.push({
        x: fx0,
        y: fy0,
        dx: bestDx + subX,
        dy: bestDy + subY,
      });
    }

    return matched;
  }

  reset() {
    this.prevLuma = null;
    this.prevCoarse = null;
    this.prevGyroQuat = null;
    this.yawRad = 0;
    this.pitchRad = 0;
    this.quat.identity();
    this.cameraWorldPos.set(0, 0, 0);
    this.lastSampleMs = 0;
  }

  /**
   * Process a pre-extracted fine luma buffer (useful both from live canvas & unit tests).
   */
  trackLumaFrame(
    lumaArr,
    { w, h, fovDeg = 62, cameraWorldQuat = null, hasGyro = false, sceneDepthMeters = 0.38 } = {}
  ) {
    if (w !== this.w || h !== this.h) {
      this._configureResolution(w, h);
    }
    this.currLuma.set(lumaArr);
    this._downsample2x2(this.currLuma, this.currCoarse);

    if (!this.prevLuma || !this.prevCoarse) {
      this.prevLuma = new Uint8Array(this.currLuma);
      this.prevCoarse = new Uint8Array(this.currCoarse);
      if (hasGyro && cameraWorldQuat) {
        this.prevGyroQuat = cameraWorldQuat.clone();
      }
      return { quat: this.quat, cameraWorldPos: this.cameraWorldPos, inliers: 0 };
    }

    const matches = this._matchFeaturesPyramid();
    const focalPx = (this.h * 0.5) / Math.tan(THREE.MathUtils.degToRad(fovDeg * 0.5));
    const cx = this.w * 0.5;
    const cy = this.h * 0.5;

    let inlierCount = 0;

    if (matches.length >= 3) {
      if (hasGyro && cameraWorldQuat) {
        if (!this.prevGyroQuat) {
          this.prevGyroQuat = cameraWorldQuat.clone();
        }
        // dQ_cam maps points from previous camera frame into current camera frame
        this._dq.copy(cameraWorldQuat).invert().multiply(this.prevGyroQuat).normalize();

        const resList = [];
        for (const m of matches) {
          this._vec.set((m.x - cx) / focalPx, -(m.y - cy) / focalPx, -1).applyQuaternion(this._dq);
          const uRot = cx + focalPx * (this._vec.x / -this._vec.z);
          const vRot = cy - focalPx * (this._vec.y / -this._vec.z);
          const rotDx = uRot - m.x;
          const rotDy = vRot - m.y;

          resList.push({
            x: m.x,
            y: m.y,
            rx: m.dx - rotDx,
            ry: m.dy - rotDy,
            rotDx,
            rotDy,
          });
        }

        const medRx = medianOf(resList.map((r) => r.rx));
        const medRy = medianOf(resList.map((r) => r.ry));

        // First estimate coarse radial scale ratio around optical center so real forward/back Z zooms stay inliers
        const coarseScales = [];
        for (const r of resList) {
          const ox0 = r.x - cx;
          const oy0 = r.y - cy;
          const r0Sq = ox0 * ox0 + oy0 * oy0;
          if (r0Sq > 196) {
            const ox1 = ox0 + (r.rx - medRx);
            const oy1 = oy0 + (r.ry - medRy);
            const sc = (ox0 * ox1 + oy0 * oy1) / r0Sq;
            if (sc > 0.8 && sc < 1.25) coarseScales.push(sc);
          }
        }
        const coarseScale = coarseScales.length >= 4 ? medianOf(coarseScales) : 1.0;

        // Filter outliers relative to similarity motion (translation + zoom scale)
        const inliers = resList.filter((r) => {
          const predRx = medRx + (coarseScale - 1.0) * (r.x - cx);
          const predRy = medRy + (coarseScale - 1.0) * (r.y - cy);
          return Math.hypot(r.rx - predRx, r.ry - predRy) < 2.2;
        });
        inlierCount = inliers.length;

        if (inlierCount >= 4) {
          let sumRx = 0;
          let sumRy = 0;
          for (const inl of inliers) {
            sumRx += inl.rx;
            sumRy += inl.ry;
          }
          const meanRx = sumRx / inlierCount;
          const meanRy = sumRy / inlierCount;

          // Refined radial expansion scale ratio across similarity-validated inliers
          const scaleRatios = [];
          for (const inl of inliers) {
            const ox0 = inl.x - cx;
            const oy0 = inl.y - cy;
            const r0Sq = ox0 * ox0 + oy0 * oy0;
            if (r0Sq > 196) {
              const ox1 = ox0 + (inl.rx - meanRx);
              const oy1 = oy0 + (inl.ry - meanRy);
              const ratio = (ox0 * ox1 + oy0 * oy1) / r0Sq;
              if (ratio > 0.85 && ratio < 1.18) scaleRatios.push(ratio);
            }
          }

          let scaleRatio = scaleRatios.length >= 4 ? medianOf(scaleRatios) : 1.0;
          if (Math.abs(scaleRatio - 1.0) < 0.005) scaleRatio = 1.0;
          scaleRatio = THREE.MathUtils.clamp(scaleRatio, 0.90, 1.12);

          const shiftMagPx = Math.hypot(meanRx, meanRy);
          const effectiveRx = shiftMagPx < 0.16 ? 0 : meanRx;
          const effectiveRy = shiftMagPx < 0.16 ? 0 : meanRy;

          if (effectiveRx !== 0 || effectiveRy !== 0 || scaleRatio !== 1.0) {
            const Z = THREE.MathUtils.clamp(sceneDepthMeters, 0.24, 0.9);
            this._dPosCam.set(
              -(effectiveRx * Z) / focalPx,
              +(effectiveRy * Z) / focalPx,
              -Z * (1.0 - 1.0 / scaleRatio)
            );
            const stepLen = this._dPosCam.length();
            if (stepLen > 0.075) {
              this._dPosCam.multiplyScalar(0.075 / stepLen);
            }
            this._dPosCam.applyQuaternion(cameraWorldQuat);
            this.cameraWorldPos.add(this._dPosCam);

            const radius = this.cameraWorldPos.length();
            if (radius > this.maxWorkspaceRadius) {
              this.cameraWorldPos.multiplyScalar(this.maxWorkspaceRadius / radius);
            }
          }
        }

        this.prevGyroQuat.copy(cameraWorldQuat);
      } else {
        // Gyroless orientation + subtle translation-free rotation recovery
        const medDx = medianOf(matches.map((m) => m.dx));
        const medDy = medianOf(matches.map((m) => m.dy));
        const inliers = matches.filter((m) => Math.hypot(m.dx - medDx, m.dy - medDy) < 2.2);
        inlierCount = inliers.length;

        if (inlierCount >= 3) {
          let sumDx = 0;
          let sumDy = 0;
          for (const m of inliers) {
            sumDx += m.dx;
            sumDy += m.dy;
          }
          const avgDx = sumDx / inlierCount;
          const avgDy = sumDy / inlierCount;

          if (Math.hypot(avgDx, avgDy) >= 0.14) {
            const dYaw = Math.atan2(avgDx, focalPx);
            // Fixed sign: tilting camera UP moves background points DOWN (+avgDy) -> +pitch UP
            const dPitch = Math.atan2(avgDy, focalPx);
            if (Math.abs(dYaw) < 0.45 && Math.abs(dPitch) < 0.45) {
              this.yawRad += dYaw;
              this.pitchRad = Math.max(-1.45, Math.min(1.45, this.pitchRad + dPitch));
              this._euler.set(this.pitchRad, this.yawRad, 0, 'YXZ');
              this.quat.setFromEuler(this._euler);
            }
          }
        }
      }
    } else if (hasGyro && cameraWorldQuat) {
      if (!this.prevGyroQuat) this.prevGyroQuat = cameraWorldQuat.clone();
      else this.prevGyroQuat.copy(cameraWorldQuat);
    }

    this.prevLuma.set(this.currLuma);
    this.prevCoarse.set(this.currCoarse);

    return { quat: this.quat, cameraWorldPos: this.cameraWorldPos, inliers: inlierCount };
  }

  trackFrame(
    videoEl,
    { cameraWorldQuat = null, hasGyro = false, sceneDepthMeters = 0.38, fovDeg = 62 } = {},
    nowMs = performance.now()
  ) {
    if (!this.ctx || !videoEl || videoEl.readyState < 2 || videoEl.videoWidth === 0) {
      return { quat: this.quat, cameraWorldPos: this.cameraWorldPos, inliers: 0 };
    }
    if (nowMs - this.lastSampleMs < 24 && this.lastSampleMs > 0) {
      return { quat: this.quat, cameraWorldPos: this.cameraWorldPos, inliers: 0 };
    }
    this.lastSampleMs = nowMs;

    this._configureResolution(videoEl.videoWidth, videoEl.videoHeight);
    this.ctx.drawImage(videoEl, 0, 0, this.w, this.h);
    const rgba = this.ctx.getImageData(0, 0, this.w, this.h).data;

    const buf = new Uint8Array(this.w * this.h);
    for (let i = 0, p = 0; i < buf.length; i++, p += 4) {
      buf[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
    }

    return this.trackLumaFrame(buf, {
      w: this.w,
      h: this.h,
      fovDeg,
      cameraWorldQuat,
      hasGyro,
      sceneDepthMeters,
    });
  }

  updateFromVideo(videoEl, fovDeg = 62, nowMs = performance.now()) {
    const res = this.trackFrame(videoEl, { fovDeg, hasGyro: false }, nowMs);
    return res.quat;
  }
}
